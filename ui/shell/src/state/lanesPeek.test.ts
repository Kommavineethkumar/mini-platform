// @vitest-environment happy-dom
// Lanes (labs.lanes; state/lanesPeek.ts): a room you are not in, as lanes, from only what the shell keeps about it. Open
// items come from the live rows, the others from the titles the room saved, each in the lane the room placed it in, and
// what the room does not keep is said rather than made up.
import { describe, expect, it } from "vitest";
import { newLanes, sortIntoLanes, sortKeysIntoLanes, type RoomLanes } from "./lanes";
import { peekLanes, peekName } from "./lanesPeek";
import type { EntryRef, Room } from "./rooms";
import { keyOf, type Pile, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const ref = (id: string, title?: string, appId = B): EntryRef => ({ appId, id, ...(title !== undefined ? { title } : {}) });
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `${id} (live)`, openedAt: 1, ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
function room(o: Partial<Room> = {}): Room {
  return {
    id: "rm_aaaaaaaa", name: "Write", layout: { id: "rm_aaaaaaaa", name: "Write", kind: "bundle", pinned: false, createdAt: 0, updatedAt: 0, mode: 2, panes: [] } as never,
    tabs: { c0: { active: ref("Spec", "Spec"), recent: [ref("Queues", "Queues")] }, c1: { active: ref("Doc", "Doc", "editor"), recent: [] } },
    members: [ref("n1", "Queue notes", "notes")], focus: "c0", zoom: null, origin: "save", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0, ...o,
  };
}
const lanes = (keys: string[][], on = false): RoomLanes => ({ on, lanes: newLanes().lanes.map((l, i) => ({ ...l, keys: keys[i] ?? [] })) });
const names = (r: ReturnType<typeof peekLanes>) => r.groups.map((g) => [g.lane.name, g.items.map((i) => `${peekName(i)}${i.entry ? "" : " ~"}`)]);

describe("sortKeysIntoLanes", () => {
  it("keeps each lane's order, puts the unplaced at the end of the first, and agrees with sortIntoLanes", () => {
    const l = lanes([["b"], ["c", "x", "a"]]);
    expect(sortKeysIntoLanes(l, ["a", "b", "c", "d"], (s) => s).map((g) => g.items)).toEqual([["b", "d"], ["c", "a"], []]);
    const rows = ["a", "b", "c", "d"].map((id) => ({ entry: tab(id), pane: null }));
    const l2 = lanes([[K("b")], [K("c"), K("a")]]);
    expect(sortIntoLanes(l2, rows).map((g) => g.rows.map((r) => r.entry.id))).toEqual(sortKeysIntoLanes(l2, rows, (r) => keyOf(r.entry)).map((g) => g.items.map((r) => r.entry.id)));
  });
});

describe("peekLanes", () => {
  it("never relabels a tab on the horizontal strip as closed", () => {
    const p = peekLanes(room(), [tab("Spec")], [], new Set([B]));
    expect(p.groups.flatMap(g => g.items.map(i => i.key))).toEqual([K("Queues"), K("Doc", "editor"), K("n1", "notes")]);
    expect([p.open, p.closed]).toEqual([0, 3]);
  });

  it("lists open items from the live rows and the others by the title the room saved, in the room's own lanes", () => {
    const r = room({ lanes: lanes([[], [K("n1", "notes"), K("Spec")], [K("Doc", "editor")]], false) });
    const p = peekLanes(r, [tab("Spec", { state: { active: true } }), tab("Lunch")], []);
    // Spec is open (live title); Queues, Doc and the note are remembered only. Lunch is not in this room.
    expect(names(p)).toEqual([["Reading", ["Queues ~"]], ["Doing", ["Queue notes ~", "Spec (live)"]], ["Waiting", ["Doc ~"]]]);
    expect([p.open, p.closed, p.sorted]).toEqual([1, 3, true]);
    expect(p.missing).toEqual([]);
    // The pane each item was in comes from the saved arrangement.
    const all = p.groups.flatMap((g) => g.items);
    expect(Object.fromEntries(all.map((i) => [i.key, i.pane]))).toEqual({ [K("Queues")]: "c0", [K("n1", "notes")]: null, [K("Spec")]: "c0", [K("Doc", "editor")]: "c1" });
  });

  it("a room never shown as lanes has everything in the first lane, and says so", () => {
    const p = peekLanes(room(), [], []);
    expect(names(p)).toEqual([["Reading", ["Spec ~", "Queues ~", "Doc ~", "Queue notes ~"]], ["Doing", []], ["Waiting", []]]);
    expect(p.sorted).toBe(false);
    expect(p.missing).toEqual(["This room has not been sorted into lanes yet, so everything is in Reading."]);
  });

  it("says what it does not keep: a stack that is not open, panes that keep only their latest tabs, untitled items, no items", () => {
    const recent = Array.from({ length: 6 }, (_, i) => ref(`r${i}`, `R${i}`));
    const r = room({ stack: "g:dev.mini.browser:g1", tabs: { c0: { active: ref("Spec"), recent } }, members: [], lanes: lanes([]) });
    const p = peekLanes(r, [], []);
    expect(peekName(must(p.groups[0]?.items[0]))).toBe("An item with no saved title");
    expect(p.missing).toEqual([
      "Its stack's tabs are not open now, and the room does not keep them one by one.",
      "Each of its panes keeps only its latest 7 tabs, so older ones are not listed.",
      "1 item that is not open was saved without a title.",
    ]);
    const empty = peekLanes(room({ tabs: {}, members: [], lanes: lanes([]) }), [], []);
    expect(empty.groups.every((g) => !g.items.length)).toBe(true);
    expect(empty.missing).toEqual(["It keeps no items: only its arrangement of panes."]);
  });

  it("a stack that is open lists its tabs, live", () => {
    const pile: Pile = { id: "g:dev.mini.browser:g1", title: "Trip", entries: [tab("t1"), tab("t2")] } as never;
    const p = peekLanes(room({ stack: pile.id, tabs: {}, members: [], lanes: lanes([[], [K("t2")]]) }), [...pile.entries], [pile]);
    expect(names(p)).toEqual([["Reading", ["t1 (live)"]], ["Doing", ["t2 (live)"]], ["Waiting", []]]);
    expect(p.missing).toEqual([]);
  });
});

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
}
