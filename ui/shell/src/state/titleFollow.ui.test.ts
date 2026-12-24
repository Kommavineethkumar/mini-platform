// @vitest-environment happy-dom
// A renamed item, against a stand-in for the Portal's rooms: the shelf and the index of discussions take the new name once, late
// enough that one of several windows is enough, never from an old name still on show, and never from someone who may not write.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { entryOf, resetDiscussionsForTests, wireDiscussions } from "./itemDiscussions";
import { showOpen } from "./peopleHere";
import { sharedForgot, sharedSaid, sharedViews } from "./sharedItems";
import { appById, apps, connection, contexts, eventTaps, toasts } from "./store";
import { keptEntry, resetShelfForTests, wireShelf } from "./teamShelf";
import { SETTLE_MS, SPREAD_MS, resetTitlesForTests, wireTitles } from "./titleFollow";

type Op = { op: string; id: string; value: Record<string, unknown>; ifSeq?: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Map<string, { value: Record<string, unknown>; seq: number }>>, head: 0, writes: [] as string[], down: false, race: null as null | (() => void) }));
vi.mock("./coreRooms", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  readCoreRoom: async (_s: unknown, room: string) => ({ head: portal.head, entries: [...(portal.rooms[room] ?? [])].map(([id, e]) => ({ id, ...e, by: "u_priya", at: 1 })), gone: [], whole: true }),
  writeCoreRoom: async (_s: unknown, room: string, _w: string, ops: Op[]) => {
    portal.writes.push(room);
    portal.race?.(); portal.race = null;
    if (portal.down) throw new Error("no connection");
    const applied: object[] = [], rejected: object[] = [];
    ops.forEach((op, i) => {
      const now = portal.rooms[room]?.get(op.id);
      if ((now?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict", current: now }); return; }
      portal.rooms[room]?.set(op.id, { value: op.value, seq: ++portal.head });
      applied.push({ i, seq: portal.head });
    });
    return { applied, rejected };
  },
}));

const CANVAS = "dev.mini.canvas", ID = discussionEntryId(CANVAS, "launch"), team = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = (role: string) => ({ active: team, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const shelfEntry = (over = {}) => ({ v: 1, app: CANVAS, view: "main", key: "launch", title: "Launch plan", by: "u_priya", byName: "Priya", at: 5, pos: 3, note: "For Friday", ...over });
const talkEntry = (over = {}) => ({ v: 1, app: CANVAS, view: "main", key: "launch", title: "Launch plan", conversation: "c1", count: 2, lastSeq: 2, lastAt: 9, lastBy: "u_priya", lastByName: "Priya", ...over });
const put = (room: string, value: Record<string, unknown>) => { portal.rooms[room]?.set(ID, { value, seq: ++portal.head }); return { head: portal.head, ops: [{ op: "set", id: ID, value, seq: portal.head, by: "u_priya", at: 1 }] }; };
/** A teammate's change arrives. */
const heard = (room: string, value: Record<string, unknown>) => { const data = put(room, value); for (const t of [...eventTaps]) t({ type: "portal.collab.ops", at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { kind: "room", id: `core/${room}` }, data } as never); };
const says = (title: string, view = "p") => sharedSaid(view, { appId: CANVAS, viewId: "main", key: "launch", title, bound: team as never });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const name = (room: string) => portal.rooms[room]?.get(ID)?.value.title;
const show = async (role = "member") => { contexts.value = tree(role); wireDiscussions(); wireShelf(); wireTitles(); await pass(0); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  Object.assign(portal, { rooms: { shelf: new Map(), items: new Map() }, head: 0, writes: [], down: false, race: null });
  localStorage.clear(); toasts.value = []; showOpen.value = true; connection.value = "online";
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [{ id: "main", title: "Canvas", slots: ["pane"] }] } }] as never;
  expect(appById.value.size).toBe(1);
});
afterEach(() => {
  sharedForgot("p"); sharedForgot("q");
  resetTitlesForTests(); contexts.value = null; resetShelfForTests(); resetDiscussionsForTests(); showOpen.value = null;
  vi.useRealTimers(); vi.restoreAllMocks();
});
const LATER = SETTLE_MS + SPREAD_MS;

it("writes a new name once it has stood, in both places, and nothing else of the entries", async () => {
  put("shelf", shelfEntry()); put("items", talkEntry());
  await show(); says("Launch plan"); await pass(LATER);
  expect(portal.writes).toEqual([]);
  says("Launch p"); await pass(500); says("Launch pl"); await pass(500); says("Launch party");
  await pass(SETTLE_MS - 1);
  expect(portal.writes).toEqual([]);
  await pass(LATER);
  expect(portal.writes.sort()).toEqual(["items", "shelf"]);
  expect(portal.rooms.shelf?.get(ID)?.value).toEqual(shelfEntry({ title: "Launch party" }));
  expect(portal.rooms.items?.get(ID)?.value).toEqual(talkEntry({ title: "Launch party" }));
  const v = [...sharedViews.value.values()][0];
  expect([v && keptEntry(v)?.title, v && entryOf(v)?.title]).toEqual(["Launch party", "Launch party"]);
  expect(toasts.value).toEqual([]);
  await pass(LATER * 3);
  expect(portal.writes).toHaveLength(2);
});

it("catches up when an item renamed while nobody looked is opened", async () => {
  put("shelf", shelfEntry());
  await show(); says("Launch party"); await pass(LATER);
  expect(name("shelf")).toBe("Launch party");
  expect(portal.writes).toEqual(["shelf"]);
});

it("leaves it when a teammate's window was first, whatever that one wrote", async () => {
  put("shelf", shelfEntry());
  await show(); says("Launch party");
  await pass(1000); heard("shelf", shelfEntry({ title: "Launch party" })); await pass(LATER);
  expect(portal.writes).toEqual([]);
  says("Launch gala"); await pass(1000); heard("shelf", shelfEntry({ title: "Launch fair" })); await pass(LATER);
  expect(portal.writes).toEqual([]);
  expect(name("shelf")).toBe("Launch fair");
});

it("never puts an old name back: a window that still shows it does not answer the new one", async () => {
  put("shelf", shelfEntry()); put("items", talkEntry());
  await show(); says("Launch plan"); await pass(LATER);
  heard("shelf", shelfEntry({ title: "Launch party" })); heard("items", talkEntry({ title: "Launch party" }));
  await pass(LATER * 2);
  expect(portal.writes).toEqual([]);
});

it("puts the name on top of a move or a line made at the same moment, and gives up on a name written then", async () => {
  put("shelf", shelfEntry());
  await show(); says("Launch party");
  portal.race = () => { put("shelf", shelfEntry({ pos: 7, note: "For Monday" })); };
  await pass(LATER);
  expect(portal.rooms.shelf?.get(ID)?.value).toEqual(shelfEntry({ title: "Launch party", pos: 7, note: "For Monday" }));
  says("Launch gala");
  portal.race = () => { put("shelf", shelfEntry({ title: "Launch fair" })); };
  await pass(LATER);
  expect(name("shelf")).toBe("Launch fair");
});

it("two panes on one item write once", async () => {
  put("shelf", shelfEntry());
  await show(); says("Launch party"); says("Launch party", "q"); await pass(LATER);
  expect(portal.writes).toEqual(["shelf"]);
});

it("does nothing for a viewer, for someone who does not show what they have open, or for a view that is gone", async () => {
  put("shelf", shelfEntry()); put("items", talkEntry());
  await show("viewer"); says("Launch party"); await pass(LATER);
  expect(portal.writes).toEqual([]);
  showOpen.value = false;
  contexts.value = tree("member"); await pass(LATER);
  expect(portal.writes).toEqual([]);
  showOpen.value = true; await pass(1000); sharedForgot("p"); await pass(LATER);
  expect(portal.writes).toEqual([]);
});

it("says nothing when it does not go through, waits for the connection, and tries again the next time", async () => {
  put("shelf", shelfEntry());
  await show(); portal.down = true; says("Launch party"); await pass(LATER * 2);
  expect(portal.writes).toEqual(["shelf"]);
  expect(toasts.value).toEqual([]);
  portal.down = false; connection.value = "reconnecting";
  sharedForgot("p"); says("Launch party"); await pass(LATER);
  expect(name("shelf")).toBe("Launch plan");
  connection.value = "online"; await pass(LATER);
  expect(name("shelf")).toBe("Launch party");
});
