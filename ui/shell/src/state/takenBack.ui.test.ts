// @vitest-environment happy-dom
// An item its owner took back, against a small stand-in for the Portal's rooms: its name leaves everyone's lines in "What changed", the
// team shelf and the index of discussions, lines still to be sent say nothing of it, and what did not get through is tried again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { DID_STOPPED, TAKEN_BACK, activityId } from "@mini/types/teamActivity";
import { NO_LONGER_SHARED, activeTeamScope, entryOf, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { showOpen } from "./peopleHere";
import { sharedDid, sharedForgot, sharedGone, sharedSaid } from "./sharedItems";
import { apps, connection, contexts, eventTaps, toasts } from "./store";
import { AGAIN_MS, resetTakenBackForTests, wireTakenBack } from "./takenBack";
import { EVERY_MS, SETTLE_MS, activityNews, changesIn, resetActivityForTests, wireActivity } from "./teamActivity";
import { resetShelfForTests, shelfRows, wireShelf } from "./teamShelf";
import { must } from "../testSupport";

type Op = { op: string; id: string; value?: Record<string, unknown>; ifSeq?: number };
type Stored = { value: Record<string, unknown>; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Map<string, Stored>>, head: 0, writes: [] as { room: string; ops: Op[] }[], down: false, forbidden: false, race: null as null | (() => void) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    const name = /\/(shelf|activity|items)(\/ops)?\?/.exec(path)?.[1];
    if (!name) return {};
    portal.rooms[name] ??= new Map();
    const room = portal.rooms[name];
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "Could not reach the portal" } as never);
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries(room) });
    const ops = body?.ops ?? [];
    portal.writes.push({ room: name, ops: json(ops) });
    if (portal.forbidden) throw new m.HostError(403, { code: "forbidden", message: "No." } as never);
    portal.race?.(); portal.race = null;
    if (ops.length > 50) throw new m.HostError(400, { code: "invalid_input", message: "Too many." } as never);
    const applied: object[] = [], rejected: object[] = [];
    ops.forEach((op, i) => {
      const now = room.get(op.id);
      if ((now?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict", current: now }); return; }
      if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: json(op.value ?? {}), seq: portal.head + 1, by: "u_me", at: Date.now() });
      applied.push({ i, seq: ++portal.head });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}) } };
});

const CANVAS = "dev.mini.canvas", TITLE = "Salary plan", ID = discussionEntryId(CANVAS, "pay"), team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (role = "member", active: object = team) =>
  ({ active, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const room = (name = "activity") => (portal.rooms[name] ??= new Map());
function line(who: string, key = "pay", title = TITLE) {
  const id = activityId(CANVAS, key, who), e: Stored = { value: { v: 1, app: CANVAS, view: "main", key, title, by: who, byName: who.slice(2), did: ["changed a card"] }, seq: ++portal.head, by: who, at: Date.now() };
  room().set(id, e);
  return { head: portal.head, ops: [{ op: "set", id, ...e }] };
}
const heard = (data: object, name = "activity") => { for (const t of [...eventTaps]) t({ type: "portal.collab.ops", at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { kind: "room", id: `core/${name}` }, data } as never); };
const other = (name: string, value: Record<string, unknown>) => room(name).set(ID, { value: { v: 1, app: CANVAS, view: "main", key: "pay", title: TITLE, ...value }, seq: ++portal.head, by: "u_leo", at: 1 });
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const show = () => sharedSaid("p", { appId: CANVAS, viewId: "main", key: "pay", title: TITLE, bound: team as never });
const did = (words: string) => sharedDid("p", words, { appId: CANVAS, viewId: "main", key: "pay", title: TITLE, bound: team as never });
const gone = (key = "pay", bound: object = team) => sharedGone({ appId: CANVAS, viewId: "main", key, bound: bound as never });
const wire = () => { wireDiscussions(); wireShelf(); wireActivity(); wireTakenBack(); };
const start = async (role = "member") => { contexts.value = tree(role); wire(); await pass(); };
/** What anybody finds in the team's rooms, as it is stored. */
const held = () => JSON.stringify(Object.values(portal.rooms).map((r) => [...r]));
const here = () => must(activeTeamScope.peek());
const seen = () => changesIn(here(), 0).map((i) => [i.title, i.who.map((w) => `${w.name} ${w.did}`)]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  Object.assign(portal, { rooms: {}, head: 0, writes: [], down: false, forbidden: false, race: null });
  localStorage.clear(); resetActivityForTests(); resetTakenBackForTests(); showOpen.value = true; connection.value = "online"; toasts.value = [];
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
});
afterEach(() => {
  sharedForgot("p");
  resetTakenBackForTests(); resetActivityForTests(); resetShelfForTests(); resetDiscussionsForTests(); contexts.value = null; showOpen.value = null;
  vi.useRealTimers();
});

describe("an item that was taken back", () => {
  it("leaves no name behind in anyone's line, on the shelf or in the discussions, and other items stay", async () => {
    line("u_priya"); line("u_leo"); line("u_me"); line("u_priya", "launch", "Launch plan");
    other("shelf", { by: "u_leo", byName: "Leo", at: 5, pos: 1 });
    other("items", { conversation: "c1", count: 2, lastSeq: 2, lastAt: 9, lastBy: "u_leo", lastByName: "Leo" });
    await start();
    expect(held()).toContain(TITLE);
    expect(shelfRows.value).toHaveLength(1);
    gone(); await pass();
    expect(held()).not.toContain(TITLE);
    expect(shelfRows.value).toEqual([]);
    expect(room("items").get(ID)?.value).toMatchObject({ title: NO_LONGER_SHARED, conversation: "c1", count: 2 });
    await pass(SETTLE_MS);
    expect(held()).not.toContain(TITLE);
    expect(seen()).toEqual([["Launch plan", ["priya changed a card"]], ["Something from Canvas", [`You ${DID_STOPPED}`]]]);
    expect(room().get(ID)?.value).toEqual(TAKEN_BACK);
    expect(localStorage.getItem("mini.taken.owed.v1")).toBeNull();
  });

  it("says nothing of an item the team never read of, and does not send what still waited", async () => {
    await start(); show(); did("shared it");
    await pass(SETTLE_MS / 2);
    gone(); await pass(EVERY_MS * 2);
    expect(held()).not.toContain(TITLE);
    expect([...room().keys()]).toEqual([ID]);
  });

  it("shared again it is told of afresh, and is back on the shelf where it was", async () => {
    line("u_priya"); line("u_me"); other("shelf", { by: "u_leo", byName: "Leo", at: 5, pos: 7, note: "For Friday" });
    await start(); gone(); await pass(); did("shared it again");
    await pass(EVERY_MS + SETTLE_MS);
    expect(seen()).toEqual([[TITLE, ["You stopped sharing it and shared it again"]]]);
    expect(room("shelf").get(ID)?.value).toMatchObject({ title: TITLE, pos: 7, note: "For Friday", by: "u_leo" });
  });

  it("more lines than the Portal takes at once, and one written over meanwhile", async () => {
    for (let i = 0; i < 70; i++) line(`u_m${i}`);
    await start();
    portal.race = () => { line("u_m1"); };
    gone(); await pass();
    expect(held()).not.toContain(TITLE);
    for (const w of portal.writes) expect(w.ops.length).toBeLessThanOrEqual(50);
  });
});

describe("a teammate's window", () => {
  const taken = () => { const id = activityId(CANVAS, "pay", "u_leo"); room().delete(id); room().set(ID, { value: { ...TAKEN_BACK }, seq: ++portal.head, by: "u_leo", at: Date.now() }); return { head: portal.head, ops: [{ op: "set", id: ID, ...room().get(ID) }] }; };
  it("does not tell of a change made before the item was taken back, and tells of one made after it was shared again", async () => {
    await start(); did("changed a card");
    heard(taken());
    await pass(EVERY_MS + SETTLE_MS);
    expect(held()).not.toContain(TITLE);
    did("renamed it"); await pass(EVERY_MS + SETTLE_MS);
    expect(room().get(activityId(CANVAS, "pay", "u_me"))?.value.did).toEqual(["renamed it"]);
  });
  it("does not show a line older than the taking back, though it is still there", async () => {
    line("u_priya"); await start();
    expect(seen()).toHaveLength(1);
    heard(taken());
    expect(seen()).toEqual([]);
  });
  it("that somebody stopped sharing something is in the list, and not on the home page", async () => {
    await start();
    const id = activityId(CANVAS, "pay", "u_leo"), e = { value: { v: 1, app: CANVAS, key: "pay", title: "Something from Canvas", by: "u_leo", byName: "Leo", did: [DID_STOPPED] }, seq: ++portal.head, by: "u_leo", at: Date.now() };
    room().set(id, e); heard({ head: portal.head, ops: [{ op: "set", id, ...e }] });
    expect(seen()).toEqual([["Something from Canvas", [`Leo ${DID_STOPPED}`]]]);
    expect(activityNews(() => false)).toBeNull();
  });
});

describe("when it does not go through", () => {
  it("is tried again, before anything new is told of the item", async () => {
    line("u_priya"); await start();
    portal.down = true; gone(); await pass(); did("shared it again"); await pass(AGAIN_MS / 2);
    expect(held()).toContain(TITLE);
    portal.down = false; await pass(AGAIN_MS + EVERY_MS);
    expect([...room().values()].map((e) => e.value.by)).not.toContain("u_priya");
    expect(room().get(activityId(CANVAS, "pay", "u_me"))?.value.did).toEqual(["shared it again"]);
  });
  it("is still owed after a restart, with neither key nor name kept for it", async () => {
    line("u_priya"); await start();
    portal.down = true; gone(); await pass();
    const kept = localStorage.getItem("mini.taken.owed.v1") ?? "";
    expect(kept).toContain(ID);
    expect(kept).not.toMatch(/pay|Salary/);
    resetTakenBackForTests(); resetActivityForTests(); contexts.value = null; await pass();
    portal.down = false; contexts.value = tree(); await pass();
    expect(held()).not.toContain(TITLE);
    expect(localStorage.getItem("mini.taken.owed.v1")).toBeNull();
  });
  it("a refusal ends it, and nobody who may only look, and no personal place, asks at all", async () => {
    line("u_priya"); await start();
    gone("pay", { workspace: "local:me" }); await pass();
    expect(portal.writes).toEqual([]);
    portal.forbidden = true; gone(); await pass();
    const n = portal.writes.length;
    expect(n).toBeGreaterThan(0);
    await pass(AGAIN_MS * 3);
    expect(portal.writes).toHaveLength(n);
    contexts.value = tree("viewer"); await pass(); gone(); await pass();
    expect(portal.writes).toHaveLength(n);
  });
});

describe("all of an app's items whose keys start alike", () => {
  const DEAL = "Acme renewal", KEY = "record:deals:a", RID = discussionEntryId(CANVAS, KEY);
  const under = (bound: object = team) => sharedGone({ appId: CANVAS, viewId: "main", key: "record:", bound: bound as never }, true);
  const put = (name: string, id: string, value: Record<string, unknown>) => room(name).set(id, { value: { v: 1, view: "main", ...value }, seq: ++portal.head, by: "u_leo", at: 1 });
  function records() {
    line("u_priya", KEY, DEAL); line("u_me", KEY, DEAL); line("u_priya");
    put("shelf", RID, { app: CANVAS, key: KEY, title: DEAL, by: "u_leo", byName: "Leo", at: 5, pos: 1 });
    put("items", RID, { app: CANVAS, key: KEY, title: DEAL, conversation: "c1", count: 2, lastSeq: 2, lastAt: 9, lastBy: "u_leo", lastByName: "Leo" });
    // Another app's, with a key that starts the same.
    put("shelf", discussionEntryId("dev.mini.files", KEY), { app: "dev.mini.files", key: KEY, title: "Files' own", by: "u_leo", byName: "Leo", at: 5, pos: 2 });
  }

  it("leave together, and what the app has besides and what other apps have stays", async () => {
    records(); await start(); under(); await pass(); await pass(EVERY_MS);
    expect(held()).not.toContain(DEAL);
    expect(seen()).toEqual([[TITLE, ["priya changed a card"]]]);
    expect(shelfRows.value.map((r) => r.title)).toEqual(["Files' own"]);
    expect(room("items").get(RID)?.value).toMatchObject({ title: NO_LONGER_SHARED, conversation: "c1" });
    expect(localStorage.getItem("mini.taken.owed.v1")).toBeNull();
  });

  it("are not written about where the team has none, and what waits to be told of one is not sent", async () => {
    await start();
    sharedDid("p", "handed it over", { appId: CANVAS, viewId: "main", key: KEY, title: DEAL, bound: team as never }); did("changed a card");
    under(); await pass(EVERY_MS * 2);
    expect(held()).not.toContain(DEAL);
    expect(seen()).toEqual([[TITLE, ["You changed a card"]]]);
    expect(portal.writes).toHaveLength(1);
  });

  it("are tried again after a restart, with no key and no name kept for it", async () => {
    records(); await start(); portal.down = true; under(); await pass();
    expect(localStorage.getItem("mini.taken.owed.v1")).not.toMatch(/deals|Acme/);
    resetTakenBackForTests(); resetActivityForTests(); resetShelfForTests(); contexts.value = null; await pass();
    portal.down = false; contexts.value = tree(); await pass();
    expect(held()).not.toContain(DEAL);
    expect(held()).toContain("Files' own");
    expect(localStorage.getItem("mini.taken.owed.v1")).toBeNull();
  });
});

it("this window calls the discussion by its new name at once", async () => {
  other("items", { conversation: "c1", count: 2, lastSeq: 2, lastAt: 9, lastBy: "u_leo", lastByName: "Leo" });
  await start(); gone(); await pass();
  expect(entryOf({ scope: here(), appId: CANVAS, key: "pay" })?.title).toBe(NO_LONGER_SHARED);
});
