// Design § 8, specs 4-13: guards, merge, conflicts, optimistic writes, scope changes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { COLLAB_LIMITS, personalCollabScope } from "@mini/types";
import { createCollabRoom } from "../src/collab";
import { bindReadOnly } from "../src/collabUi";
import { CollabClosedError, CollabConflictError, CollabError, CollabPermissionError, isCollabPermissionError, isMiniError, MiniApiError } from "../src/errors";
import { createMini } from "../src/mini";
import { fakeCollabDriver, fakeCollabHost, makeFetch, makeShell, teamScope, tick } from "./harness";

type Card = { title: string };
const open = async (role: Parameters<typeof teamScope>[0] = "member", opts: Record<string, unknown> = {}, seed: Record<string, unknown> = {}) => {
  const h = fakeCollabHost(teamScope(role));
  const d = fakeCollabDriver(seed);
  const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0, ...opts });
  return { h, d, room };
};
const caught = async (p: Promise<unknown>) => p.then(() => { throw new Error("expected a rejection"); }, (e) => e);

describe("write guards", () => {
  it("#4 update in a read-only room rejects with CollabPermissionError and never sends", async () => {
    for (const role of ["guest", "viewer"] as const) {
      const { d, room } = await open(role);
      expect(room.readOnly).toBe(true);
      const e = await caught(room.update("c1", { title: "x" }));
      expect(e).toBeInstanceOf(CollabPermissionError);
      expect(isCollabPermissionError(e) && isMiniError(e)).toBe(true);
      expect(e).toMatchObject({ action: "write", code: "forbidden", status: 403, collabCode: "collab_forbidden", role, scope: "project" });
      expect(e.message).toBe(`You have view-only access to Design review (${role}). Ask a project manager for edit access.`);
      await expect(room.remove("c1")).rejects.toBeInstanceOf(CollabPermissionError);
      expect(d.sends).toHaveLength(0);
      expect(room.entries()).toEqual([]);
    }
  });

  it("whoever is taken out of the workspace while a change is on its way hears that, and no id", async () => {
    const { project: _, ...label } = teamScope("member").label, scope = { ...teamScope("member"), kind: "workspace" as const, key: "w:acct_1/org_1/ws_1", label };
    const h = fakeCollabHost(scope), d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: (ctx) => ({ ...d.factory(ctx), send: async () => {
      // As the shell sends it then: the account lists the workspace no more, so its name is not known.
      h.setScope({ ...scope, label: { workspace: `acct_1/${scope.workspaceId}` }, capabilities: { ...scope.capabilities, canRead: false } });
      throw new MiniApiError("forbidden", "Not a member.", 403);
    } }), presenceMs: 0 });
    expect((await caught(room.update("c1", { title: "x" }))).message).toBe("You no longer have access to this workspace. Ask a workspace admin to add you again.");
  });

  it("#5 arrange rejects with action 'arrange' while update still works under a split policy", async () => {
    const { d, room } = await open("member", { policy: { arrange: ["manager"] } });
    expect(room.capabilities).toMatchObject({ canWrite: true, canArrange: false });
    expect(room.readOnly).toBe(false);
    const e = await caught(room.arrange({ order: ["c1"] }));
    expect(e).toBeInstanceOf(CollabPermissionError);
    expect(e).toMatchObject({ action: "arrange", role: "member", code: "forbidden" });
    expect(d.sends).toHaveLength(0);
    const saved = await room.update("c1", { title: "ok" });
    expect(saved).toMatchObject({ id: "c1", value: { title: "ok" }, seq: 1 });
    expect(d.sends).toHaveLength(1);
  });

  it("leaves out half a character where a text was cut in the middle of an emoji, and keeps what somebody typed", async () => {
    const { d, room } = await open();
    const title = String.raw`\ud83d is an escape, ` + "Launch \u{1F680}\u{1F680}".slice(0, -1);
    await room.update("c1", { title });
    expect(room.get("c1")?.value.title).toBe(title.slice(0, -1));
    expect(JSON.stringify(d.sends)).toContain(JSON.stringify(title.slice(0, -1)));
  });

  it("#6 tryUpdate and tryArrange return {ok: false, error} and do not throw", async () => {
    const { d, room } = await open("guest");
    const r = await room.tryUpdate("c1", { title: "x" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeInstanceOf(CollabPermissionError);
    const a = await room.tryArrange({ order: [] });
    expect(a.ok === false && a.error.collabCode).toBe("collab_forbidden");
    expect(d.sends).toHaveLength(0);
    const ok = await (await open()).room.tryUpdate("c1", { title: "y" });
    expect(ok).toMatchObject({ ok: true, value: { id: "c1", seq: 1 } });
  });

  it("#7 batch with one forbidden op applies none", async () => {
    const { d, room } = await open("member", { policy: { arrange: ["manager"] } });
    const changes: unknown[] = [];
    room.subscribe("change", (e) => changes.push(e));
    const e = await caught(room.batch([{ op: "set", id: "c1", value: { title: "a" } }, { op: "arr", key: "order", value: ["c1"] }, { op: "set", id: "c2", value: { title: "b" } }]));
    expect(e).toMatchObject({ action: "arrange" });
    expect(d.sends).toHaveLength(0);
    expect(room.entries()).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("#7b an allowed batch goes out as one request, in order", async () => {
    const { d, room } = await open();
    await room.batch([{ op: "set", id: "c1", value: { title: "a" } }, { op: "arr", key: "order", value: ["c1"] }, { op: "del", id: "c1" }]);
    expect(d.sends).toHaveLength(1);
    expect(d.sends[0]!.map((o) => o.op)).toEqual(["set", "arr", "del"]);
    expect(room.entries()).toEqual([]);
    expect(room.arrangement()).toEqual({ order: ["c1"] });
  });

  it("#8 guard order: closed beats permission; permission beats validation and size", async () => {
    const validate = vi.fn(() => "never valid");
    const { d, room } = await open("guest", { validate, maxEntryBytes: 4 });
    const e = await caught(room.update("c1", { title: "far too long for four bytes" }));
    expect(e).toBeInstanceOf(CollabPermissionError);
    expect(validate).not.toHaveBeenCalled();
    room.close();
    for (const p of [room.update("c1", { title: "x" }), room.remove("c1"), room.arrange({}), room.batch([]), room.adopt([]), room.personal.set("c1", { title: "x" })]) {
      await expect(p).rejects.toBeInstanceOf(CollabClosedError);
    }
    expect(d.sends).toHaveLength(0);

    // With write access: validation beats size.
    const w = await open("member", { validate: () => "no", maxEntryBytes: 4 });
    expect(await caught(w.room.update("c1", { title: "long enough to be too large" }))).toMatchObject({ collabCode: "collab_invalid" });
    expect(w.d.sends).toHaveLength(0);
  });

  it("#13 an oversized entry is collab_too_large before I/O; an invalid room name is rejected", async () => {
    const { d, room } = await open("member", { maxEntryBytes: 64 });
    const e = await caught(room.update("c1", { title: "x".repeat(100) }));
    expect(e).toBeInstanceOf(CollabError);
    expect(e).toMatchObject({ collabCode: "collab_too_large", status: 413 });
    expect(d.sends).toHaveLength(0);
    expect(room.get("c1")).toBeUndefined();
    // The hard cap is 64 KB whatever the option says.
    const big = await open("member", { maxEntryBytes: 10_000_000 });
    expect(await caught(big.room.update("c1", { title: "x".repeat(70_000) }))).toMatchObject({ collabCode: "collab_too_large" });

    const h = fakeCollabHost(teamScope());
    for (const name of ["", "Board", "-board", "a b", "x".repeat(65), "bo/ard", 5 as unknown as string]) {
      expect(await caught(createCollabRoom(h.host, name, { driver: fakeCollabDriver().factory }))).toMatchObject({ collabCode: "collab_invalid" });
    }
    await expect(createCollabRoom(h.host, "a.b_c-1", { driver: fakeCollabDriver().factory, presenceMs: 0 })).resolves.toBeTruthy();
  });
});

describe("merge", () => {
  it("#9 higher seq wins; a lower-seq remote op is ignored; a tombstone blocks an older set", async () => {
    const { d, room } = await open();
    const seen: string[] = [];
    room.subscribe("change", (e) => seen.push(`${e.origin}:${e.entries.map((x) => x.id).join()}|${e.removed.join()}`));
    d.push({ k: "ops", head: 5, session: "s_other", ops: [{ op: "set", id: "c1", value: { title: "five" }, seq: 5, by: "u2", at: 1 }], origin: "remote" });
    expect(room.get("c1")).toMatchObject({ value: { title: "five" }, seq: 5, by: "u2" });
    d.push({ k: "ops", head: 5, session: "s_other", ops: [{ op: "set", id: "c1", value: { title: "three" }, seq: 3, by: "u3", at: 2 }], origin: "remote" });
    expect(room.get("c1")!.value).toEqual({ title: "five" });
    d.push({ k: "ops", head: 6, session: "s_other", ops: [{ op: "del", id: "c1", seq: 6, by: "u2", at: 3 }], origin: "window" });
    expect(room.get("c1")).toBeUndefined();
    d.push({ k: "ops", head: 6, session: "s_other", ops: [{ op: "set", id: "c1", value: { title: "zombie" }, seq: 4, by: "u3", at: 9 }], origin: "remote" });
    expect(room.get("c1")).toBeUndefined();
    expect(room.entries()).toEqual([]);
    // Arrangement keys merge the same way.
    d.push({ k: "ops", head: 8, session: "s_other", ops: [{ op: "arr", key: "order", value: ["a"], seq: 8 }, { op: "arr", key: "order", value: ["b"], seq: 7 }], origin: "remote" });
    expect(room.arrangement()).toEqual({ order: ["a"] });
    expect(seen).toEqual(["remote:c1|", "window:|c1"]);
  });

  it("#9b a remote value the room's validate refuses is dropped", async () => {
    const { d, room } = await open("member", { validate: (_id: string, v: any) => (typeof v?.title === "string" ? null : "title required") });
    d.push({ k: "ops", head: 2, session: "s_other", ops: [{ op: "set", id: "bad", value: { nope: 1 }, seq: 1 }, { op: "set", id: "good", value: { title: "t" }, seq: 2 }], origin: "remote" });
    expect(room.entries().map((e) => e.id)).toEqual(["good"]);
  });

  it("#10 an ifSeq mismatch is a CollabConflictError and a conflict event with mine and theirs", async () => {
    const { d, room } = await open("member", {}, { c1: { title: "theirs" } });
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    const e = await caught(room.update("c1", { title: "mine" }, { ifSeq: 7 }));
    expect(e).toBeInstanceOf(CollabConflictError);
    expect(e).toMatchObject({ collabCode: "collab_conflict", code: "conflict", status: 409, current: { id: "c1", value: { title: "theirs" }, seq: 1 } });
    expect(conflicts).toEqual([{ id: "c1", mine: { title: "mine" }, theirs: expect.objectContaining({ id: "c1", value: { title: "theirs" }, seq: 1 }) }]);
    expect(d.sends).toHaveLength(0);

    // The server sees a newer value than we do: its 409-style rejection maps to the same error.
    d.state.reject = (op) => (op.op === "set" && op.ifSeq === 1 ? { code: "conflict", current: { value: { title: "newer" }, seq: 9, by: "u2", at: 5 } } : null);
    const e2 = await caught(room.update("c1", { title: "mine 2" }, { ifSeq: 1 }));
    expect(e2).toBeInstanceOf(CollabConflictError);
    expect(e2.current).toMatchObject({ value: { title: "newer" }, seq: 9 });
    expect(conflicts[1]).toMatchObject({ id: "c1", mine: { title: "mine 2" }, theirs: { value: { title: "newer" }, seq: 9 } });
    expect(room.get("c1")).toMatchObject({ value: { title: "newer" }, seq: 9 });

    // A matching ifSeq goes through.
    d.state.reject = null;
    await expect(room.update("c1", { title: "won" }, { ifSeq: 9 })).resolves.toMatchObject({ value: { title: "won" } });
  });

  it("#10 what won a conflict is checked like every other value, and one the app can not read is not handed to it", async () => {
    const { d, room } = await open("member", { validate: (_id: string, v: any) => (typeof v?.title === "string" ? null : "no title") }, { c1: { title: "theirs" } });
    const conflicts: any[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    d.state.reject = (op) => (op.op === "set" ? { code: "conflict", current: { value: { title: 7 }, seq: 9, by: "u2", at: 5 } } : null);
    expect(await caught(room.update("c1", { title: "mine" }, { ifSeq: 1 }))).toBeInstanceOf(CollabConflictError);
    expect(room.get("c1")).toBeUndefined();
    expect(room.entries()).toEqual([]);
    expect(conflicts).toMatchObject([{ id: "c1", mine: { title: "mine" } }]);
    expect(conflicts[0].theirs.value).toBeUndefined();
  });

  it("#11 the optimistic entry is replaced by the server echo; an own-session echo emits no second change", async () => {
    const { d, room } = await open();
    const changes: unknown[] = [];
    room.subscribe("change", (e) => changes.push(e));
    let release!: () => void;
    d.state.gate = new Promise<void>((r) => { release = r; });
    const p = room.update("c1", { title: "draft" });
    expect(room.get("c1")).toMatchObject({ value: { title: "draft" }, pending: true, seq: 0.5 });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ origin: "local", entries: [{ id: "c1", pending: true }] });
    release();
    const saved = await p;
    expect(saved).toMatchObject({ id: "c1", seq: 1 });
    expect(saved.pending).toBeUndefined();
    expect(room.get("c1")).toEqual(expect.objectContaining({ value: { title: "draft" }, seq: 1 }));
    expect(room.get("c1")!.pending).toBeUndefined();
    // The echo of our own write, from the feed and from the relay.
    d.push({ k: "ops", head: 1, session: d.session, ops: [{ op: "set", id: "c1", value: { title: "draft" }, seq: 1 }], origin: "remote" });
    d.push({ k: "ops", head: 1, session: "", ops: [{ op: "set", id: "c1", value: { title: "draft" }, seq: 1, at: 0 }], origin: "remote" });
    expect(changes).toHaveLength(1);
  });

  it("can signal confirmation of an exact set without treating its server echo as a new edit", async () => {
    const { d, room } = await open("member", { notifySetConfirmation: true });
    const changes: any[] = [];
    room.subscribe("change", (e) => changes.push(e));
    let release!: () => void;
    d.state.gate = new Promise<void>(resolve => { release = resolve; });
    const saving = room.update("c1", { title: "exact" }, { ifSeq: 0 });
    expect(changes).toMatchObject([{ entries: [{ id: "c1", pending: true }] }]);
    release();
    await saving;
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({ entries: [{ id: "c1", seq: 1 }] });
    expect(changes[1].entries[0].pending).toBeUndefined();
    d.push({ k: "ops", head: 1, session: d.session, ops: [{ op: "set", id: "c1", value: { title: "exact" }, seq: 1 }], origin: "remote" });
    expect(changes).toHaveLength(2);
  });

  it("#11b a failed send takes the optimistic value back", async () => {
    const { d, room } = await open();
    d.state.fail = new Error("disk full");
    await expect(room.update("c1", { title: "lost" })).rejects.toThrow("disk full");
    expect(room.get("c1")).toBeUndefined();
    const r = await room.tryUpdate("c1", { title: "lost" });
    expect(r.ok === false && r.error).toBeInstanceOf(CollabError);
  });
});

describe("scope changes", () => {
  it("#12 new capabilities emit access and flip readOnly; another scope key closes the room (I4)", async () => {
    const { h, d, room } = await open("member");
    const access: unknown[] = [], status: string[] = [];
    room.subscribe("access", (e) => access.push(e));
    room.subscribe("status", (e) => status.push(e.status));
    h.setScope(teamScope("guest"));
    expect(access).toEqual([{ role: "guest", readOnly: true, capabilities: { canRead: true, canWrite: false, canArrange: false, isPersonal: false } }]);
    expect(room.readOnly).toBe(true);
    await expect(room.update("c1", { title: "x" })).rejects.toBeInstanceOf(CollabPermissionError);
    h.setScope(teamScope("guest"));
    expect(access).toHaveLength(1); // nothing changed: no event
    h.setScope(teamScope("manager"));
    expect(room.readOnly).toBe(false);
    await room.update("c1", { title: "x" });

    h.setScope(teamScope("manager", { projectId: "prj_2" }));
    expect(room.status).toBe("closed");
    expect(status).toEqual(["closed"]);
    expect(d.state.closed).toBe(true);
    await expect(room.update("c2", { title: "late" })).rejects.toBeInstanceOf(CollabClosedError);
    expect(await caught(room.arrange({ a: [] }))).toMatchObject({ collabCode: "collab_closed" });
    d.push({ k: "ops", head: 9, session: "s_other", ops: [{ op: "set", id: "late", value: { title: "late" }, seq: 9 }], origin: "remote" });
    expect(room.get("late")).toBeUndefined();
    h.setScope(teamScope("guest")); // a closed room ignores later scopes too
    expect(access).toHaveLength(2);
    expect(d.sends).toHaveLength(1);
  });
});

describe("bindReadOnly", () => {
  const el = () => { const attrs = new Map<string, string>(); return { attrs, setAttribute: (n: string, v: string) => { attrs.set(n, v); }, removeAttribute: (n: string) => { attrs.delete(n); } }; };
  it("marks the subtree while read-only, follows access changes, and undoes on dispose", async () => {
    const { h, room } = await open("guest");
    const editable = el(), control = el();
    const root = { ...el(), querySelectorAll: (s: string) => (s === "[data-collab-editable]" ? [editable] : s === "[data-collab-write-only]" ? [control] : []) };
    const off = bindReadOnly(room, root);
    expect(root.attrs.has("data-collab-readonly")).toBe(true);
    expect(editable.attrs.get("aria-readonly")).toBe("true");
    expect(control.attrs.has("inert")).toBe(true);
    h.setScope(teamScope("member"));
    expect([root.attrs.size, editable.attrs.size, control.attrs.size]).toEqual([0, 0, 0]);
    h.setScope(teamScope("viewer"));
    expect(control.attrs.has("inert")).toBe(true);
    off();
    expect([root.attrs.size, editable.attrs.size, control.attrs.size]).toEqual([0, 0, 0]);
    h.setScope(teamScope("guest"));
    expect(root.attrs.size).toBe(0);
  });
});

describe("mini.collab", () => {
  const shells: ReturnType<typeof makeShell>[] = [];
  afterEach(() => { shells.splice(0).forEach((s) => s.close()); });
  it("throws not_ready before ready(), then serves the init scope and follows collab.scope pushes", async () => {
    const shell = makeShell({ init: { collab: teamScope("member") } });
    shells.push(shell);
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: null });
    expect(() => mini.collab.scope()).toThrow(expect.objectContaining({ code: "not_ready" }));
    await expect(mini.collab.room("board")).rejects.toMatchObject({ code: "not_ready" });
    await mini.ready();
    expect(mini.collab.scope()).toMatchObject({ kind: "project", role: "member", key: "j:acc_1/org_1/ws_1/prj_1" });
    const seen: string[] = [];
    const off = mini.collab.onScope((s) => seen.push(s.role));
    shell.send({ type: "collab.scope", scope: teamScope("guest") });
    shell.send({ type: "collab.scope", scope: { kind: "project", role: "owner" } }); // malformed: ignored
    await tick();
    expect(seen).toEqual(["guest"]);
    expect(mini.collab.scope().capabilities.canWrite).toBe(false);
    off();
    mini.collab.setMode("personal");
    await tick();
    expect(shell.fromApp.find((m) => m.type === "collab.mode")).toMatchObject({ mini: 1, mode: "personal" });
    mini.collab.who?.();
    mini.collab.who?.({ item: "Price list", ask: true });
    await tick();
    const asked = shell.fromApp.filter((m) => m.type === "collab.who");
    expect(asked[0]).not.toHaveProperty("ask");
    expect(asked[1]).toMatchObject({ mini: 1, item: "Price list", ask: true });
    mini.collab.away?.({ from: "2026-12-28", to: "2026-12-30", words: "", cover: { id: "u_ben", name: "Ben" } });
    await tick();
    expect(shell.fromApp.find((m) => m.type === "collab.away")).toEqual(expect.objectContaining({ mini: 1, from: "2026-12-28", to: "2026-12-30", cover: { id: "u_ben", name: "Ben" } }));
  });

  it("keeps explicit team rooms separate from personal mode and closes them when the actor changes", async () => {
    const team = teamScope("member");
    const personal = personalCollabScope(team.workspaceId);
    const shell = makeShell({ init: { context: { account: team.account, org: team.orgId, workspace: team.workspaceId, project: team.projectId }, collab: personal } });
    shells.push(shell);
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: null });
    await mini.ready();
    const d = fakeCollabDriver();
    const opts = { scope: "team" as const, driver: d.factory, presenceMs: 0 };
    await expect(mini.collab.room("board", opts)).rejects.toMatchObject({ collabCode: "collab_offline" });
    shell.send({ type: "collab.scope", scope: personal, teamScope: { ...team, projectId: "other" } });
    await tick();
    expect(mini.collab.teamScope?.()).toBeUndefined();
    shell.send({ type: "collab.scope", scope: personal, teamScope: team });
    await tick();
    const room = await mini.collab.room<Card>("board", opts);
    const copy = await mini.collab.room("personal-copy", { scope: "personal", driver: fakeCollabDriver().factory, presenceMs: 0 });
    try {
      expect(room.scope).toEqual(team);
      expect(mini.collab.scope().kind).toBe("personal");
      expect(copy.scope.kind).toBe("personal");
      shell.send({ type: "collab.scope", scope: personal, teamScope: { ...teamScope("viewer"), self: team.self } });
      await tick();
      expect(room.readOnly).toBe(true);
      shell.send({ type: "collab.scope", scope: personal, teamScope: { ...team, self: { id: "other-user", name: "Other" } } });
      await tick();
      expect(room.status).toBe("closed");
      expect(copy.status).not.toBe("closed");
    } finally { room.close(); copy.close(); }
  });

  it("without init.collab: a local workspace is personal; a team context is read-only until the shell answers", async () => {
    const local = makeShell();
    shells.push(local);
    const a = createMini({ bridge: local.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: null });
    await a.ready();
    expect(a.collab.scope()).toMatchObject({ kind: "personal", key: "p:local:ws_1", role: "owner", capabilities: { canWrite: true, isPersonal: true } });

    const team = makeShell({ init: { context: { account: "acc_1", org: "org_1", workspace: "ws_1", project: "prj_1" } } });
    shells.push(team);
    const b = createMini({ bridge: team.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: null });
    await b.ready();
    expect(b.collab.scope()).toMatchObject({ kind: "project", key: "j:acc_1/org_1/ws_1/prj_1", role: "viewer", capabilities: { canWrite: false, canArrange: false } });
  });
});

describe("fresh presence snapshot", () => {
  it("honors the locally observed deadline while hidden, without clearing peers or starting a timer", async () => {
    vi.useFakeTimers();
    const { h, d, room } = await open("member", { presenceMs: 20_000 });
    const seen = vi.fn();
    try {
      room.subscribe("presence", seen);
      h.setVisible(false);
      const bob = { id: "bob", session: "bob-s", role: "member" as const, name: "Bob", at: 1 };
      const ben = { ...bob, id: "ben", name: "Ben", session: "ben-s" };
      d.push({ k: "presence", peer: bob });
      d.push({ k: "presence", peer: ben });
      vi.advanceTimersByTime(COLLAB_LIMITS.peerSilenceMs - 1);
      expect(room.freshPresence?.().map(p => p.id)).toEqual(["bob", "ben"]);
      // A fresh heartbeat uses our receive time despite the unchanged sender clock.
      d.push({ k: "presence", peer: ben });
      vi.advanceTimersByTime(1);
      const timers = vi.getTimerCount();
      expect(room.freshPresence?.().map(p => p.id)).toEqual(["ben"]);
      expect(room.presence().map(p => p.id)).toEqual(["bob", "ben"]);
      expect(seen).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(timers);
      h.setVisible(true);
      vi.advanceTimersByTime(1);
      expect(room.presence().map(p => p.id)).toEqual(["ben"]);
      expect(seen.mock.lastCall?.[0].left.map((p: { id: string }) => p.id)).toEqual(["bob"]);
    } finally { room.close(); vi.useRealTimers(); }
  });

  it("tells somebody who just came that we are here at once, one time, and not in a crowd", async () => {
    vi.useFakeTimers();
    const { d, room } = await open("member", { presenceMs: 20_000 });
    try {
      const peer = (n: number) => ({ id: `p${n}`, session: `s${n}`, role: "member" as const, name: `P${n}`, at: 1 });
      vi.advanceTimersByTime(5_000);
      const before = d.presences.length;
      d.push({ k: "presence", peer: peer(1) });
      d.push({ k: "presence", peer: peer(2) });
      vi.advanceTimersByTime(1_000);
      expect(d.presences).toHaveLength(before + 1);
      // Their next beat is no arrival.
      d.push({ k: "presence", peer: peer(1) });
      vi.advanceTimersByTime(1_000);
      expect(d.presences).toHaveLength(before + 1);
      for (let n = 3; n <= 20; n += 1) d.push({ k: "presence", peer: peer(n) });
      vi.advanceTimersByTime(1_500);
      expect(d.presences).toHaveLength(before + 2);
      d.push({ k: "presence", peer: peer(21) });
      vi.advanceTimersByTime(1_500);
      expect(d.presences).toHaveLength(before + 2);
    } finally { room.close(); vi.useRealTimers(); }
  });
});
