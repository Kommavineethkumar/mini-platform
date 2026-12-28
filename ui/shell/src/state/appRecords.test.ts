// @vitest-environment happy-dom
// The records of the team's own apps for a view of Mini that shows them together: only for a listed app, only in a workspace, with the
// person's own access, kept in step with teammates, and never writing over what a teammate wrote first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree, InstalledApp, MiniEvent } from "@mini/types";
import type { FrameCtx } from "../frame/bridge";
import { made } from "./appRecordsFixture";
import { freshRecord } from "./madeRecords";

const h = vi.hoisted(() => ({
  rooms: new Map<string, { head: number; entries: Record<string, { value?: unknown; seq: number; by: string; at: number; tomb?: boolean }>; can?: string }>(),
  notYours: false, calls: [] as string[], fail: null as null | ((method: string, path: string) => void), kv: {} as Record<string, unknown>,
  posts: [] as [unknown, { type: string; [k: string]: unknown }][], frames: [] as unknown[], central: new Map<string, (ctx: unknown, msg: unknown) => void>(), installed: [] as unknown[], actions: [] as unknown[],
}));
const roomOf = (path: string) => { const u = new URL(path, "http://x"), [, , , , , , room = "", ops] = u.pathname.split("/"); return { id: `${u.searchParams.get("app_id")}/${room}`, ops: ops === "ops", since: Number(u.searchParams.get("since") ?? 0) }; };
vi.mock("../api/client", async (o) => {
  const real = await o<typeof import("../api/client")>();
  return {
    ...real,
    req: async (method: string, path: string, body?: { ops: { op?: string; id: string; value: unknown; ifSeq?: number }[] }) => {
      h.calls.push(`${method} ${path.split("?")[0]}`);
      h.fail?.(method, path);
      const { id, ops, since } = roomOf(path), r = h.rooms.get(id);
      if (!r) throw new real.HostError(404, { code: "not_found", message: "No." } as never);
      const made = r.can ? { made: { can: r.can } } : {};
      if (!ops) return since ? { head: r.head, ...made, ops: Object.entries(r.entries).filter(([, e]) => e.seq > since).map(([k, e]) => ({ op: e.tomb ? "del" : "set", id: k, ...e })) } : { head: r.head, ...made, entries: structuredClone(r.entries) };
      const applied: unknown[] = [], rejected: unknown[] = [];
      body?.ops.forEach((op, i) => { if (h.notYours) { rejected.push({ i, code: "not_yours" }); return; } if (op.ifSeq !== undefined && (r.entries[op.id]?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict" }); return; } r.entries[op.id] = { value: op.value, seq: ++r.head, by: "u", at: 2, ...(op.op === "del" ? { tomb: true } : {}) }; applied.push({ i, seq: r.head }); });
      return { applied, rejected };
    },
    api: { ...real.api, actions: async () => h.actions, portal: async () => ({ members: [{ userId: "u", name: "Me" }, { userId: "v", name: "Asha" }] }), appToken: async (id: string) => { h.calls.push(`token ${id}`); return { token: id }; }, capAs: async (_t: string, _c: string, op: string) => (op === "get" ? { value: h.kv["team/v1/in-use"] } : { keys: Object.keys(h.kv) }) },
  };
});
vi.mock("../frame/bridge", async (o) => ({ ...(await o<object>()), allFrames: () => h.frames, handleCentrally: (t: string, fn: (ctx: unknown, msg: unknown) => void) => { h.central.set(t, fn); }, post: (ctx: unknown, m: { type: string }) => { h.posts.push([ctx, m]); } }));
vi.mock("./takeStore", () => ({ appsIn: async () => h.installed }));
const { HostError } = await import("../api/client");
const { changeRecord, onRecordsEvent, placeFor, readRecords, resetAppRecordsForTests, sharedHere, sharedToAdd, wireAppRecords } = await import("./appRecords");
const { contexts, eventTaps } = await import("./store");

const TABLES = "dev.mini.tables", SPACE: Context = { account: "acc", org: "acme", workspace: "acc/w" };
const tree = (role: "member" | "viewer" | "guest" = "member"): ContextsTree => ({
  local: [{ id: "local:home", name: "Home" }],
  accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role, workspaces: [{ id: "acc/w", name: "Design", role, projects: [{ id: "p", name: "Launch", role }] }] }] }],
  active: SPACE,
});
const frame = (context: Context | undefined = SPACE, appId = TABLES) => ({ appId, itemId: "i1", context }) as unknown as FrameCtx;
const app = (id: string, name: string, actions: unknown = made(), over: Record<string, unknown> = {}) => ({ id, enabled: true, manifest: { id, name, version: "1.0.0", actions }, ...over }) as unknown as InstalledApp;
const OF = { app: "local.repairs", table: "repairs" }, ROOM = "local.repairs/k3y1.t-repairs";
const share = (id: string, on = true) => h.rooms.set(`${id}/k3y1.sharing`, { head: 1, entries: { sharing: { value: { on }, seq: 1, by: "v", at: 1 }, "p-v": { value: { name: "Asha" }, seq: 1, by: "v", at: 1 } } });
const no = (status: number) => { throw new HostError(status, { code: "x", message: "No." } as never); };
const event = (ops: unknown[] | undefined, head: number, over: Partial<MiniEvent> = {}): MiniEvent => ({ type: "portal.collab.ops", account: "acc", orgId: "acme", scope: { kind: "workspace", workspaceId: "w" }, target: { id: ROOM }, data: { head, ...(ops ? { ops } : {}) }, ...over }) as unknown as MiniEvent;

beforeEach(() => {
  h.notYours = false; h.calls = []; h.posts = []; h.fail = null; h.kv = {}; h.actions = []; h.rooms.clear();
  h.installed = [app("local.repairs", "Repair desk"), app("dev.mini.board", "Board")];
  share("local.repairs");
  h.rooms.set(ROOM, { head: 2, entries: { r1: { value: { name: "Printer", status: "New", note: "kept" }, seq: 1, by: "v", at: 1 }, r2: { value: { name: "Lamp", status: "Done", demo: true }, seq: 2, by: "v", at: 1 } } });
  contexts.value = tree();
  h.frames = [];
});
afterEach(() => { vi.useRealTimers(); resetAppRecordsForTests(); for (const tap of eventTaps) tap({ type: "apps.changed" } as never); });
const kinds = async (ctx = frame()) => { const place = placeFor(ctx); return place ? (await sharedHere(place))?.map((s) => s.kind.appName) ?? null : "nowhere"; };

describe("who is answered", () => {
  it("only an app of Mini that shows them together, never one somebody made, nor another of Mini's", async () => {
    for (const appId of ["local.repairs", "com.acme.spy", "dev.mini.canvas", "dev.mini.tables.x"]) {
      const ctx = frame(SPACE, appId);
      expect(placeFor(ctx)).toBeNull();
      expect(await readRecords(ctx, OF)).toMatchObject({ state: "none", records: [] });
      expect(await changeRecord(ctx, { ...OF, record: "r1", fields: { status: "Done" } })).toMatchObject({ ok: false });
    }
    expect(h.calls).toEqual([]);
    expect(h.rooms.get(ROOM)?.head).toBe(2);
  });
  it("only in a team's workspace", async () => {
    expect(await kinds(frame({ workspace: "local:home" }))).toBe("nowhere");
    expect(placeFor(frame(undefined as never) && ({ appId: TABLES, itemId: "i" } as unknown as FrameCtx))).toBeNull();
    // Made apps share with the whole workspace, also when a project is in front.
    expect(placeFor(frame({ ...SPACE, project: "p" }))?.scope.kind).toBe("workspace");
  });
});

describe("which apps share what", () => {
  it("are those that are on, shared here, and made by somebody", async () => {
    h.installed = [app("local.repairs", "Repair desk"), app("local.tools", "Tool shed"), app("local.off", "Off", made(), { enabled: false }), app("local.alone", "Alone"), app("dev.mini.board", "Board"), app("com.acme.x", "No records", [])];
    share("local.tools"); share("local.off"); share("local.alone", false); share("dev.mini.board");
    expect(await kinds()).toEqual(["Repair desk", "Tool shed"]);
  });
  it("finds the rooms of an app built before it said its key, by what its page remembers here", async () => {
    h.installed = [app("local.repairs", "Repair desk", made({}, null))];
    expect(await kinds()).toEqual([]);
    resetAppRecordsForTests();
    h.kv = { "team/v1/in-use": { at: "collab/v1/t/workspace:w/k3y1.t-" } };
    expect(await kinds()).toEqual(["Repair desk"]);
  });
  it("is not known, rather than none, when the workspace can't be reached", async () => {
    h.fail = () => no(502);
    expect(await kinds()).toBeNull();
    h.fail = null;
    expect(await kinds()).toEqual(["Repair desk"]);
  });
  it("leaves out an app this person has no access to", async () => {
    h.fail = () => no(403);
    expect(await kinds()).toEqual([]);
  });
});

describe("reading", () => {
  it("answers the records without the app's examples, who can be named, and whether they may be changed", async () => {
    expect(await readRecords(frame(), OF)).toEqual({ state: "ready", mayWrite: true, people: ["Me", "Asha"], records: [{ id: "r1", fields: { name: "Printer", status: "New" } }] });
    for (const role of ["viewer", "guest"] as const) { contexts.value = tree(role); expect(await readRecords(frame(), OF)).toMatchObject({ state: "ready", mayWrite: false }); }
  });
  it("says when they are not shared with this person, and forgets what it held", async () => {
    await readRecords(frame(), OF);
    h.fail = (_m, path) => { if (path.includes(".t-")) no(403); };
    onRecordsEvent(event(undefined, 9));
    await vi.waitFor(async () => expect(await readRecords(frame(), OF)).toEqual({ state: "unshared", mayWrite: false, people: [], records: [] }));
    expect(await readRecords(frame(), { app: "local.other", table: "x" })).toMatchObject({ state: "unshared" });
  });
  it("keeps what it read when the Portal is out of reach, and says so", async () => {
    await readRecords(frame(), OF);
    h.fail = (_m, path) => { if (path.includes(".t-")) no(502); };
    onRecordsEvent({ type: "portal.resync", account: "acc" } as unknown as MiniEvent);
    await vi.waitFor(async () => expect(await readRecords(frame(), OF)).toMatchObject({ state: "offline", records: [{ id: "r1" }] }));
  });
  it("says at once that the workspace's account is offline, and reads again when it is back", async () => {
    wireAppRecords();
    const ctx = frame(), told = () => h.posts.filter(([, m]) => m.type === "appRecords.changed").length;
    h.frames = [ctx];
    await readRecords(ctx, OF);
    const as = (status: string) => { const t = tree(); contexts.value = { ...t, accounts: t.accounts.map((a) => ({ ...a, status })) } as unknown as ContextsTree; };
    h.posts = []; h.calls = [];
    as("offline");
    await vi.waitFor(() => expect(told()).toBeGreaterThan(0));
    expect(await readRecords(ctx, OF)).toMatchObject({ state: "offline", records: [{ id: "r1" }] });
    expect(h.calls).not.toContainEqual(expect.stringContaining(".t-repairs"));
    h.posts = [];
    as("online");
    await vi.waitFor(() => expect(told()).toBeGreaterThan(0));
    expect(h.calls).toContainEqual(expect.stringContaining(".t-repairs"));
    expect(await readRecords(ctx, OF)).toMatchObject({ state: "ready" });
  });
});

describe("keeping step", () => {
  const told = () => h.posts.filter(([, m]) => m.type === "appRecords.changed").map(([, m]) => m);
  it("takes in what a teammate wrote and tells the view once, without reading again", async () => {
    const ctx = frame();
    await readRecords(ctx, OF);
    vi.useFakeTimers(); h.calls = [];
    onRecordsEvent(event([{ op: "set", id: "r3", value: { name: "Door", status: "Doing" }, seq: 3, by: "v", at: 3 }], 3));
    onRecordsEvent(event([{ op: "del", id: "r1", seq: 4 }], 4));
    vi.advanceTimersByTime(500);
    expect(told()).toEqual([{ type: "appRecords.changed", app: "local.repairs", table: "repairs" }]);
    vi.useRealTimers();
    expect((await readRecords(ctx, OF)).records).toEqual([{ id: "r3", fields: { name: "Door", status: "Doing" } }]);
    expect(h.calls.filter((c) => c.includes(".t-"))).toEqual([]);
  });
  it("reads when a change was missed, and leaves another workspace's alone", async () => {
    await readRecords(frame(), OF);
    h.calls = [];
    onRecordsEvent(event([{ op: "set", id: "x", value: { name: "Other" }, seq: 3 }], 3, { scope: { kind: "workspace", workspaceId: "other" } } as never));
    onRecordsEvent(event([{ op: "set", id: "x", value: { name: "Other" }, seq: 3 }], 3, { target: { id: "local.repairs/k3y1.t-parts" } } as never));
    expect(h.calls).toEqual([]);
    onRecordsEvent(event([{ op: "set", id: "x", value: { name: "Late" }, seq: 9 }], 9));
    expect(h.calls).toHaveLength(1);
  });
  it("tells the views when an app begins to share, or stops", async () => {
    const ctx = frame();
    await readRecords(ctx, OF);
    share("local.repairs", false);
    onRecordsEvent(event([], 2, { target: { id: "local.repairs/k3y1.sharing" } } as never));
    expect(told()).toEqual([{ type: "appRecords.changed" }]);
    expect(await kinds()).toEqual([]);
  });
});

describe("a team in more than one time zone", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("sees one moment on each clock, and a change keeps the times nobody touched as they were", async () => {
    vi.stubEnv("TZ", "Europe/London");
    const raw = { name: "Printer", status: "New", at: "2026-12-29T02:30", "~at:at": "2026-12-29T02:30+05:30" };
    h.rooms.set(ROOM, { head: 4, entries: { r1: { value: raw, seq: 4, by: "v", at: 1 } } });
    expect((await readRecords(frame(), OF)).records[0]?.fields).toMatchObject({ at: "2026-12-28T21:00" });
    const change = (fields: Record<string, string>, expected: Record<string, string>) => changeRecord(frame(), { ...OF, record: "r1", fields, expect: expected });
    expect(await change({ status: "Done" }, { at: "2026-12-28T21:00" })).toEqual({ ok: true });
    expect(h.rooms.get(ROOM)?.entries.r1?.value).toEqual({ ...raw, status: "Done" });
    expect(await change({ at: "2026-12-28T22:00" }, { at: "2026-12-28T21:00" })).toEqual({ ok: true });
    expect(h.rooms.get(ROOM)?.entries.r1?.value).toEqual({ ...raw, status: "Done", at: "2026-12-28T22:00", "~at:at": "2026-12-28T22:00+00:00" });
  });
});

describe("changing one", () => {
  const set = (fields: Record<string, string>, expected?: Record<string, string>, ctx = frame()) => changeRecord(ctx, { ...OF, record: "r1", fields, ...(expected ? { expect: expected } : {}) });
  it("writes the fields given and leaves the rest of the record as it is", async () => {
    expect(await set({ status: "Done", takenBy: "Asha" }, { status: "New", takenBy: "" })).toEqual({ ok: true });
    expect(h.rooms.get(ROOM)?.entries.r1?.value).toEqual({ name: "Printer", status: "Done", takenBy: "Asha", note: "kept" });
    expect((await readRecords(frame(), OF)).records[0]?.fields.status).toBe("Done");
  });
  it("finishes one that comes back as the app does, with what the app does by itself, and says no where the app would", async () => {
    const TEAM = "k3y1k3y1", room = `local.repairs/${TEAM}.t-repairs`, x = { team: TEAM, rules: { "status: Done": { name: "Printer, fixed" } }, says: { cost: { checks: [{ op: "<=", to: { number: 50 } }] } }, repeats: { field: "code", date: "due", status: "status", done: ["Done"], open: "New", clear: { cost: null } } };
    const actions = made({}, TEAM).map((a) => (a.output && "x-record" in (a.output as object) ? { ...a, output: { ...(a.output as object), "x-record": { ...(a.output as { "x-record": object })["x-record"], ...x } } } : a));
    h.installed = [app("local.repairs", "Repair desk", actions)];
    h.actions = actions.map((a) => ({ ...a, id: `local.${a.id}`, appId: "local.repairs", appName: "Repair desk", sideEffect: "none", input: { properties: { status: { enum: ["New", "Done"] } } }, output: { ...(a.output as object), properties: { items: { items: { properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } }));
    for (const tap of eventTaps) tap({ type: "apps.changed" } as never);
    h.rooms.set(`local.repairs/${TEAM}.sharing`, { head: 1, entries: { sharing: { value: { on: true }, seq: 1, by: "v", at: 1 } } });
    for (const r of ["comments", "links"]) h.rooms.set(`local.repairs/${TEAM}.${r}`, { head: 0, entries: {} });
    h.rooms.set(room, { head: 4, entries: { r1: { value: { name: "Printer", status: "New", due: "2031-03-03", code: "Every week", cost: 9 }, seq: 4, by: "v", at: 1 } } });
    expect(await changeRecord(frame(), { ...OF, record: "r1", fields: { cost: 80 } })).toEqual({ ok: false, says: "The cost must be 50 or less." });
    expect(await set({ status: "Done" }, { status: "New" })).toEqual({ ok: true });
    const kept = () => Object.fromEntries(Object.entries(h.rooms.get(room)?.entries ?? {}).filter(([, e]) => !e.tomb).map(([k, e]) => [k, e.value]));
    expect(kept()).toMatchObject({ r1: { name: "Printer, fixed", status: "Done", code: "Does not repeat" }, r1_r2: { name: "Printer", status: "New", due: "2031-03-10", code: "Every week", cost: null } });
    expect((await readRecords(frame(), OF)).records.map((r) => r.id)).toEqual(["r1", "r1_r2"]);
    expect(await set({ status: "New" }, { status: "Done" })).toEqual({ ok: true });
    expect(kept()).toEqual({ r1: expect.objectContaining({ name: "Printer", status: "New" }) });
  });
  /** The room as it stands once a teammate has written to it. */
  const ahead = () => {
    const room = h.rooms.get(ROOM);
    if (!room) throw new Error("no room");
    room.head = 3;
    return room.entries;
  };
  it("does not write over what a teammate changed first, and says so", async () => {
    await readRecords(frame(), OF);
    ahead().r1 = { value: { name: "Printer", status: "Doing" }, seq: 3, by: "v", at: 3 };
    expect(await set({ status: "Done" }, { status: "New" })).toEqual({ ok: false, says: "Somebody changed “Status” of “Printer” first. It is here now." });
    expect(h.rooms.get(ROOM)?.head).toBe(3);
  });
  it("keeps a teammate's change to another field that came in between", async () => {
    let once = true;
    h.fail = (m) => { if (m === "POST" && once) { once = false; ahead().r1 = { value: { name: "Printer 2", status: "New" }, seq: 3, by: "v", at: 3 }; } };
    expect(await set({ status: "Done" }, { status: "New" })).toEqual({ ok: true });
    expect(h.rooms.get(ROOM)?.entries.r1?.value).toEqual({ name: "Printer 2", status: "Done" });
  });
  it("is refused for somebody who may only look, before anything is sent, and when the Portal says so", async () => {
    const only = { ok: false, says: "You can look at the repairs of Repair desk, not change them." };
    for (const role of ["viewer", "guest"] as const) { contexts.value = tree(role); expect(await set({ status: "Done" })).toEqual(only); }
    expect(h.calls.filter((c) => c.startsWith("POST"))).toEqual([]);
    contexts.value = tree();
    h.fail = (m) => { if (m === "POST") no(403); };
    expect(await set({ status: "Done" })).toEqual(only);
    expect(await readRecords(frame(), OF)).toMatchObject({ state: "ready", mayWrite: false });
  });
  it("keeps to what the app's people chose: with \"add\" one's own records, with \"view\" none", async () => {
    const room = h.rooms.get(ROOM);
    if (!room) throw new Error("no room");
    room.entries.r3 = { value: { name: "Mine", status: "New", addedById: "u" }, seq: 3, by: "v", at: 1 }; room.head = 3; room.can = "add";
    expect(await readRecords(frame(), OF)).toMatchObject({ mayWrite: true, records: [{ id: "r1", locked: true }, { id: "r3" }] });
    expect(await set({ status: "Done" })).toEqual({ ok: false, says: "In Repair desk you can change the repairs you added, not other people’s." });
    expect(h.calls.filter((c) => c.startsWith("POST"))).toEqual([]);
    expect(await changeRecord(frame(), { ...OF, record: "r3", fields: { status: "Done" } })).toEqual({ ok: true });
    room.can = "view";
    expect(await changeRecord(frame(), { ...OF, record: "r3", fields: { status: "New" } })).toMatchObject({ ok: false, says: "You can look at the repairs of Repair desk, not change them." });
    room.can = "something new";
    onRecordsEvent(event(undefined, 9, { target: { id: "local.repairs/k3y1.sharing" } }));
    await vi.waitFor(async () => expect(await readRecords(frame(), OF)).toMatchObject({ mayWrite: false }));
  });
  it("says so when the Portal knows of a level chosen a moment ago", async () => {
    const room = h.rooms.get(ROOM);
    if (!room) throw new Error("no room");
    h.fail = (m) => { if (m === "POST") { room.can = "add"; h.notYours = true; } };
    expect(await set({ status: "Done" })).toEqual({ ok: false, says: "In Repair desk you can change the repairs you added, not other people’s." });
    expect(await readRecords(frame(), OF)).toMatchObject({ records: [{ id: "r1", locked: true }] });
  });
  it("is refused when the record is gone, is an example, or could not be kept", async () => {
    expect(await changeRecord(frame(), { ...OF, record: "nope", fields: { status: "Done" } })).toEqual({ ok: false, says: "That repair is not in Repair desk any more." });
    expect(await changeRecord(frame(), { ...OF, record: "r2", fields: { status: "New" } })).toMatchObject({ ok: false });
    expect(await set({ status: "Lost" })).toMatchObject({ ok: false });
    h.fail = (m) => { if (m === "POST") no(502); };
    expect(await set({ status: "Done" })).toEqual({ ok: false, says: "Repair desk could not be reached. Nothing was changed." });
    expect(h.rooms.get(ROOM)?.head).toBe(2);
  });
});

it("answers a view's messages by their id", async () => {
  wireAppRecords();
  const ctx = frame();
  h.central.get("appRecords.kinds")?.(ctx, { type: "appRecords.kinds", id: "a" });
  h.central.get("appRecords.change")?.(ctx, { type: "appRecords.change", id: "b", ...OF, record: "r1", fields: { status: "Doing" } });
  h.central.get("appRecords.kinds")?.(frame(SPACE, "local.repairs"), { type: "appRecords.kinds", id: "c" });
  await vi.waitFor(() => expect(h.posts.filter(([, m]) => m.re)).toHaveLength(3));
  const by = new Map(h.posts.map(([, m]) => [m.re, m]));
  expect(by.get("a")).toMatchObject({ type: "appRecords.kinds.result", kinds: [{ app: "local.repairs", many: "repairs" }] });
  expect(by.get("b")).toMatchObject({ type: "appRecords.change.result", answer: { ok: true } });
  expect(by.get("c")).toMatchObject({ kinds: [] });
});

describe("a new record", () => {
  it("starts with what the app's own form starts with, unless something else is said", () => {
    const f = (name: string, type: string, more = {}) => ({ name, words: name, type, ...more });
    const t = { title: "name", fields: [f("name", "text"), f("count", "number"), f("size", "choice", { options: ["S", "L"] }), f("tell", "yesno"), f("kind", "choice", { options: ["A", "B"] })], moved: { count: ["pieces"] }, says: { count: { start: 2 }, size: { start: "L" }, tell: { start: true } } } as never;
    const by = { id: "u_asha", name: "Asha" };
    expect(freshRecord(t, { name: "x" }, by, 5)).toMatchObject({ name: "x", count: 2, pieces: 2, size: "L", tell: true, kind: "A", createdAt: 5, addedBy: "Asha", addedById: "u_asha" });
    expect(freshRecord(t, { name: "x", count: 4, tell: false }, by, 5)).toMatchObject({ count: 4, pieces: 4, tell: false, size: "L" });
  });
});

describe("adding to an app's records from the launcher", () => {
  it("says whether they are shared, and whether this person may add one", async () => {
    expect(await sharedToAdd("local.repairs", "repairs")).toEqual({ many: "repairs", may: true });
    h.rooms.get(ROOM)!.can = "add";
    expect(await sharedToAdd("local.repairs", "repairs")).toEqual({ many: "repairs", may: true });
    h.rooms.get(ROOM)!.can = "view";
    expect(await sharedToAdd("local.repairs", "repairs")).toEqual({ many: "repairs", may: false });
  });
  it("offers a view-only person or a guest no form", async () => {
    for (const role of ["viewer", "guest"] as const) {
      contexts.value = tree(role);
      expect(await sharedToAdd("local.repairs", "repairs")).toEqual({ many: "repairs", may: false });
    }
  });
  it("is quiet where they are not shared, in a space of one's own, for another table, and when nobody answers", async () => {
    expect(await sharedToAdd("local.repairs", "parts")).toBeNull();
    share("local.repairs", false);
    expect(await sharedToAdd("local.repairs", "repairs")).toBeNull();
    share("local.repairs");
    contexts.value = { ...tree(), active: { workspace: "local:home" } };
    expect(await sharedToAdd("local.repairs", "repairs")).toBeNull();
    contexts.value = tree();
    h.fail = () => no(503);
    expect(await sharedToAdd("local.repairs", "repairs")).toBeNull();
  });
});
