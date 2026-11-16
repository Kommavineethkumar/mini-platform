// Design § 8, specs 14-19: personal/team isolation (I1-I5), the personal overlay, forks.
import { describe, expect, it } from "vitest";
import { createCollabRoom } from "../src/collab";
import { CollabPermissionError } from "../src/errors";
import { fakeCollabDriver, fakeCollabHost, fakeKv, fakePortal, personalScope, teamScope, tick } from "./harness";

type Card = { title: string };
const TEAM_KEY = "j:acc_1/org_1/ws_1/prj_1";

describe("isolation", () => {
  it("#14 I1: a personal room makes no host request and posts nothing under a team key", async () => {
    const h = fakeCollabHost(personalScope());
    const room = await createCollabRoom<Card, string[]>(h.host, "board");
    expect(room.scope).toMatchObject({ kind: "personal", role: "owner" });
    expect(room.capabilities).toEqual({ canRead: true, canWrite: true, canArrange: true, isPersonal: true });
    await room.update("c1", { title: "mine" });
    await room.arrange({ order: ["c1"] });
    await room.remove("c1");
    room.setPresence({ editing: "c1" });
    room.close();
    expect(h.requests).toEqual([]);
    const relayed = h.postsOf("collab.local");
    expect(relayed.length).toBeGreaterThan(0);
    for (const p of relayed) expect(p.payload.scopeKey).toBe("p:local:ws_1");

    // The same holds for a room forced to personal inside a team context.
    const t = fakeCollabHost(teamScope("guest"));
    const own = await createCollabRoom<Card, string[]>(t.host, "board", { scope: "personal" });
    expect(own.readOnly).toBe(false);
    await own.update("c1", { title: "my copy" });
    own.close();
    expect(t.requests).toEqual([]);
    for (const p of t.postsOf("collab.local")) expect(p.payload.scopeKey).toBe("p:ws_1");
    expect(JSON.stringify(t.posts)).not.toContain(TEAM_KEY);
  });

  it("#15 I2: key prefixes differ; the same id in a personal and a team room stays apart", async () => {
    const kv = fakeKv("ws_1");
    const portal = fakePortal();
    const team = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const mine = fakeCollabHost(personalScope("ws_1"), { kv });
    const shared = await createCollabRoom<Card, string[]>(team.host, "board", { presenceMs: 0 });
    const own = await createCollabRoom<Card, string[]>(mine.host, "board");
    await shared.update("c1", { title: "team" });
    await own.update("c1", { title: "personal" });
    await tick();
    expect(shared.get("c1")!.value).toEqual({ title: "team" });
    expect(own.get("c1")!.value).toEqual({ title: "personal" });
    expect(portal.entries.c1.value).toEqual({ title: "team" });
    expect(kv.keys("collab/v1/p/")).toEqual(["collab/v1/p/board/e/c1", "collab/v1/p/board/meta"]);
    expect(kv.keys("collab/v1/t/")).toEqual(expect.arrayContaining([`collab/v1/t/${TEAM_KEY}/board/e/c1`, `collab/v1/t/${TEAM_KEY}/board/meta`]));
    for (const k of kv.keys()) expect(k.startsWith("collab/v1/p/") || k.startsWith(`collab/v1/t/${TEAM_KEY}/`)).toBe(true);
    expect((kv.store.get("collab/v1/p/board/e/c1") as any).value).toEqual({ title: "personal" });
    expect((kv.store.get(`collab/v1/t/${TEAM_KEY}/board/e/c1`) as any).value).toEqual({ title: "team" });
    await own.remove("c1");
    expect(shared.get("c1")!.value).toEqual({ title: "team" });
    expect(portal.opsPosted()).toHaveLength(1);
    shared.close(); own.close();
  });

  it("#16 I3: an event for another scope key or another room does not change state", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const changes: unknown[] = [];
    room.subscribe("change", (e) => changes.push(e));
    const ops = [{ op: "set", id: "x", value: { title: "leak" }, seq: 50 }];
    const data = { head: 50, session: "s_other", ops };
    h.hostEmit("portal.collab.ops", { scopeKey: "j:acc_1/org_1/ws_1/prj_2", room: "board", data });
    h.hostEmit("portal.collab.ops", { scopeKey: TEAM_KEY, room: "notes", data });
    h.hostEmit("portal.collab.ops", { orgId: "org_1", scope: { kind: "project", projectId: "prj_2", workspaceId: "ws_1" }, target: { kind: "collab", id: "dev.test.app/board" }, data });
    h.hostEmit("portal.collab.ops", { orgId: "org_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: "dev.test.app/board" }, data });
    h.hostEmit("portal.collab.ops", { orgId: "org_1", scope: { kind: "project", projectId: "prj_1", workspaceId: "ws_1" }, target: { kind: "collab", id: "other.app/board" }, data });
    h.hostEmit("portal.collab.ops", { orgId: "org_2", scope: { kind: "project", projectId: "prj_1", workspaceId: "ws_1" }, target: { kind: "collab", id: "dev.test.app/board" }, data });
    h.hostEmit("portal.collab.presence", { scopeKey: "w:acc_1/org_1/ws_1", room: "board", data: { peer: { session: "s9", id: "u9", name: "Eve", role: "member", at: 1 } } });
    h.local("board", "p:ws_1", { k: "ops", head: 50, session: "s_other", ops });
    h.local("notes", TEAM_KEY, { k: "ops", head: 50, session: "s_other", ops });
    h.local("board", TEAM_KEY, { k: "ops", head: 50, session: "s_other", ops: [{ op: "set" }] }); // malformed
    expect(room.entries()).toEqual([]);
    expect(room.presence()).toEqual([]);
    expect(changes).toEqual([]);

    // The same payload addressed to this room arrives (portal shape, then the relay).
    h.hostEmit("portal.collab.ops", { orgId: "org_1", actorId: "usr_2", scope: { kind: "project", projectId: "prj_1", workspaceId: "ws_1" }, target: { kind: "collab", id: "dev.test.app/board" }, data });
    expect(room.get("x")).toMatchObject({ value: { title: "leak" }, seq: 50, by: "usr_2" });
    h.local("board", TEAM_KEY, { k: "ops", head: 51, session: "s_other", ops: [{ op: "set", id: "y", value: { title: "window" }, seq: 51 }] });
    expect(room.get("y")!.value).toEqual({ title: "window" });
    expect(changes).toMatchObject([{ origin: "remote" }, { origin: "window" }]);
    room.close();
  });

  it("#17 I5: personal reads and writes pass expectedWorkspace; a guarded failure is an error, not a silent write", async () => {
    const h = fakeCollabHost(personalScope());
    const room = await createCollabRoom<Card, string[]>(h.host, "board");
    await room.update("c1", { title: "a" });
    await room.arrange({ order: ["c1"] });
    await room.personal.set("c1", { title: "overlay" });
    expect(h.kv.calls.length).toBeGreaterThan(4);
    for (const c of h.kv.calls) expect(c.expectedWorkspace, `${c.op} ${c.key}`).toBe("local:ws_1");

    h.kv.current = "local:ws_2"; // the person switched workspace under a write in flight
    const before = h.kv.keys();
    await expect(room.update("c2", { title: "wrong place" })).rejects.toMatchObject({ code: "conflict" });
    await expect(room.remove("c1")).rejects.toMatchObject({ code: "conflict" });
    await expect(room.personal.set("c3", { title: "x" })).rejects.toMatchObject({ code: "conflict" });
    expect(h.kv.keys()).toEqual(before);
    expect(room.get("c2")).toBeUndefined();
    expect(room.get("c1")!.value).toEqual({ title: "a" });
    expect(room.personal.has("c3")).toBe(false);
    const r = await room.tryUpdate("c2", { title: "x" });
    expect(r.ok).toBe(false);
    room.close();
  });
});

describe("personal overlay", () => {
  it("#18 personal.set changes view() but not entries(), sends nothing, and works when read-only", async () => {
    const h = fakeCollabHost(teamScope("viewer"));
    const d = fakeCollabDriver({ c1: { title: "shared" }, c2: { title: "other" } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0 });
    d.push({ k: "ops", head: 3, session: "s_other", ops: [{ op: "arr", key: "order", value: ["c1", "c2"], seq: 3 }], origin: "remote" });
    expect(room.readOnly).toBe(true);
    await room.personal.set("c1", { title: "my draft" });
    await room.personal.set("note", { title: "only mine" });
    await room.personal.arrange({ order: ["c2", "c1"], collapsed: ["c2"] });
    expect(room.personal.has("c1")).toBe(true);
    expect(room.personal.has("c2")).toBe(false);
    const titles = (es: { id: string; value: Card }[]) => Object.fromEntries(es.map((e) => [e.id, e.value.title]));
    expect(titles(room.entries())).toEqual({ c1: "shared", c2: "other" });
    expect(room.arrangement()).toEqual({ order: ["c1", "c2"] });
    expect(titles(room.view().entries)).toEqual({ c1: "my draft", c2: "other", note: "only mine" });
    expect(room.view().arrangement).toEqual({ order: ["c2", "c1"], collapsed: ["c2"] });
    expect(d.sends).toEqual([]);
    expect(h.requests).toEqual([]);
    expect(h.postsOf("collab.local")).toEqual([]);
    expect(h.kv.keys("collab/v1/o/")).toEqual(["a/collapsed", "a/order", "e/c1", "e/note"].map((k) => `collab/v1/o/${TEAM_KEY}/board/${k}`));
    await expect(room.arrange({ order: ["c2", "c1"] })).rejects.toBeInstanceOf(CollabPermissionError);

    // The overlay is stored: a reopened room shows it again.
    room.close();
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { driver: fakeCollabDriver({ c1: { title: "shared" } }).factory, presenceMs: 0 });
    expect(again.view().entries.find((e) => e.id === "c1")!.value).toEqual({ title: "my draft" });
    await again.personal.arrange({ order: null });
    expect(again.view().arrangement).toEqual({ collapsed: ["c2"] });
    await again.personal.clear("c1");
    expect(again.view().entries.find((e) => e.id === "c1")!.value).toEqual({ title: "shared" });
    await again.personal.clear();
    expect(h.kv.keys("collab/v1/o/")).toEqual([]);
    expect(again.view()).toEqual({ entries: again.entries(), arrangement: again.arrangement() });
    again.close();
  });
});

describe("fork and adopt", () => {
  it("#19 fork() is a personal room with equal entries and an origin; it does not touch the source; adopt needs write access", async () => {
    const h = fakeCollabHost(teamScope("guest"));
    const d = fakeCollabDriver({ c1: { title: "one" }, c2: { title: "two" } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0 });
    d.push({ k: "ops", head: 3, session: "s_other", ops: [{ op: "arr", key: "order", value: ["c2", "c1"], seq: 3 }], origin: "remote" });

    const fork = await room.fork();
    const plain = (r: typeof room) => Object.fromEntries(r.entries().map((e) => [e.id, e.value]));
    expect(fork.name).toBe("board.fork");
    expect(fork.scope).toMatchObject({ kind: "personal", key: "p:ws_1", role: "owner" });
    expect(fork.readOnly).toBe(false);
    expect(plain(fork)).toEqual(plain(room));
    expect(fork.arrangement()).toEqual({ order: ["c2", "c1"] });
    expect(fork.origin).toMatchObject({ scopeKey: TEAM_KEY, room: "board", head: 3 });
    expect(room.origin).toBeUndefined();
    expect(fork.diffFromOrigin()).toEqual([]);
    expect(h.kv.keys("collab/v1/p/board.fork/")).toContain("collab/v1/p/board.fork/meta");
    expect((h.kv.store.get("collab/v1/p/board.fork/meta") as any).origin.room).toBe("board");

    await fork.update("c1", { title: "one, edited" });
    await fork.update("c3", { title: "three" });
    await fork.remove("c2");
    expect(plain(room)).toEqual({ c1: { title: "one" }, c2: { title: "two" } });
    expect(d.sends).toEqual([]);
    expect(h.requests).toEqual([]);
    expect(fork.diffFromOrigin()).toEqual(expect.arrayContaining([{ id: "c1", value: { title: "one, edited" } }, { id: "c3", value: { title: "three" } }]));
    expect(fork.diffFromOrigin()).toHaveLength(2);

    // Read-only: adopt is refused before anything is sent.
    await expect(room.adopt(fork.diffFromOrigin())).rejects.toMatchObject({ action: "write", role: "guest", collabCode: "collab_forbidden" });
    expect(d.sends).toEqual([]);

    // With write access it is an ordinary guarded update.
    h.setScope(teamScope("member"));
    await room.adopt(fork.diffFromOrigin());
    expect(d.sends).toHaveLength(1);
    expect(plain(room)).toEqual({ c1: { title: "one, edited" }, c2: { title: "two" }, c3: { title: "three" } });

    // A reopened fork remembers where it came from.
    fork.close();
    const reopened = await createCollabRoom<Card, string[]>(h.host, "board.fork", { scope: "personal" });
    expect(reopened.origin).toMatchObject({ room: "board", scopeKey: TEAM_KEY });
    expect(reopened.diffFromOrigin()).toHaveLength(2);
    reopened.close(); room.close();
  });
});
