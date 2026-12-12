// @vitest-environment happy-dom
// Lanes (labs.lanes): the pure model in state/lanes.ts, and that a room keeps its lanes through storage.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  addLane, DEFAULT_LANES, freeLaneName, laneBeside, laneOf, MAX_LANE_KEYS, MAX_LANES, moveLane, moveToLane, newLanes, openedWords, parseLanes, pickSideBySide, removeLane, renameLane,
  showLanes, sideBySideLayout, sortIntoLanes, type RoomLanes,
} from "./lanes";
import { parseRooms, roomFromArrangement, serializeRooms, type RoomRow } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

const e = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const row = (x: SbEntry): RoomRow => ({ entry: x, pane: null });
const k = (id: string, appId = "browser") => keyOf({ appId, id });
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const names = (gs: ReturnType<typeof sortIntoLanes>) => gs.map((g) => [g.lane.name, g.rows.map((r) => r.entry.id)]);

describe("a room's lanes", () => {
  it("start as Reading, Doing and Waiting, empty, shown only when asked", () => {
    const l = newLanes();
    expect(l.on).toBe(true);
    expect(l.lanes.map((x) => x.name)).toEqual([...DEFAULT_LANES]);
    expect(l.lanes.map((x) => x.id)).toEqual(["ln1", "ln2", "ln3"]);
    expect(newLanes(false).on).toBe(false);
    expect(showLanes(l, true)).toBe(l);
    expect(showLanes(l, false).on).toBe(false);
  });

  it("sort the room's rows: placed items in their lane and order, everything else at the end of the first lane", () => {
    let l = newLanes();
    l = moveToLane(l, k("c"), "ln2");
    l = moveToLane(l, k("a"), "ln2");
    const rows = ["a", "b", "c", "d"].map((id) => row(e(id)));
    expect(names(sortIntoLanes(l, rows))).toEqual([["Reading", ["b", "d"]], ["Doing", ["c", "a"]], ["Waiting", []]]);
    // A placed item that is not open now is skipped, and keeps its place for later.
    expect(names(sortIntoLanes(l, [row(e("a"))]))).toEqual([["Reading", []], ["Doing", ["a"]], ["Waiting", []]]);
    expect(laneOf(l, k("a"))?.id).toBe("ln2");
    expect(laneOf(l, k("zzz"))?.id).toBe("ln1");
  });

  it("move an item: out of every other lane, before another item or at the end, and nothing when nothing changes", () => {
    let l = newLanes();
    l = moveToLane(l, k("a"), "ln2");
    l = moveToLane(l, k("b"), "ln2");
    l = moveToLane(l, k("c"), "ln2", k("a"));
    expect(must(l.lanes[1]).keys).toEqual([k("c"), k("a"), k("b")]);
    const moved = moveToLane(l, k("a"), "ln3");
    expect(must(moved.lanes[1]).keys).toEqual([k("c"), k("b")]);
    expect(must(moved.lanes[2]).keys).toEqual([k("a")]);
    expect(moveToLane(moved, k("a"), "ln3")).toBe(moved);
    expect(moveToLane(moved, k("a"), "nope")).toBe(moved);
    expect(moveToLane(moved, k("a"), "ln3", k("a"))).toBe(moved);
  });

  it("keep the order the person saw when dropping before an item that was never placed", () => {
    const l = moveToLane(newLanes(), k("b"), "ln1", k("a"), [k("a"), k("b"), k("c")]);
    expect(must(l.lanes[0]).keys).toEqual([k("b"), k("a"), k("c")]);
  });

  it("cap a lane: the last items fall back to the first lane, the one just moved stays", () => {
    let l = newLanes();
    for (let i = 0; i < MAX_LANE_KEYS; i++) l = moveToLane(l, k(`x${i}`), "ln2");
    l = moveToLane(l, k("new"), "ln2", k("x0"));
    expect(must(l.lanes[1]).keys).toHaveLength(MAX_LANE_KEYS);
    expect(must(l.lanes[1]).keys[0]).toBe(k("new"));
    expect(must(l.lanes[1]).keys).not.toContain(k(`x${MAX_LANE_KEYS - 1}`));
  });

  it("step an item to the lane above or below", () => {
    const l = moveToLane(newLanes(), k("a"), "ln2");
    expect(laneBeside(l, k("a"), -1)?.name).toBe("Reading");
    expect(laneBeside(l, k("a"), 1)?.name).toBe("Waiting");
    expect(laneBeside(l, k("loose"), -1)).toBeUndefined();
  });

  it("rename, add, remove and reorder lanes", () => {
    let l: RoomLanes = moveToLane(newLanes(), k("a"), "ln2");
    expect(must(renameLane(l, "ln2", "  Making   now ").lanes[1]).name).toBe("Making now");
    expect(renameLane(l, "ln2", "   ")).toBe(l);
    expect(renameLane(l, "ln2", "Doing")).toBe(l);
    expect(must(renameLane(l, "ln2", "x".repeat(80)).lanes[1]).name).toHaveLength(30);
    expect(freeLaneName(l)).toBe("Lane 4");
    const added = must(addLane(l));
    expect(added.id).toBe("ln4");
    expect(added.lanes.lanes.map((x) => x.name)).toEqual(["Reading", "Doing", "Waiting", "Lane 4"]);
    l = must(addLane(added.lanes, "Later")).lanes;
    expect(l.lanes).toHaveLength(MAX_LANES);
    expect(addLane(l)).toBeNull();
    // Removing a lane sends its items back to the first lane that is left.
    const without = removeLane(l, "ln2");
    expect(without.lanes.map((x) => x.id)).toEqual(["ln1", "ln3", "ln4", "ln5"]);
    expect(names(sortIntoLanes(without, [row(e("a"))]))[0]).toEqual(["Reading", ["a"]]);
    const one = { on: true, lanes: [must(l.lanes[0])] };
    expect(removeLane(one, "ln1")).toBe(one);
    expect(moveLane(l, "ln1", 1).lanes.map((x) => x.id).slice(0, 2)).toEqual(["ln2", "ln1"]);
    expect(moveLane(l, "ln1", -1)).toBe(l);
  });
});

describe("opening a lane", () => {
  it("picks one item per view, as many as fit, and never a private one", () => {
    const rows = [e("a", { ownerInstance: "b1" }), e("p", { private: true }), e("n", { appId: "notes" }), e("m", { appId: "notes" }), e("c", { ownerInstance: "b2" })];
    const viewFor = (x: SbEntry) => ({ id: x.appId === "notes" ? "notes-view" : x.ownerInstance ?? x.id });
    const out = pickSideBySide(rows, 3, viewFor);
    expect(out.shown.map((s) => s.entry.id)).toEqual(["a", "n", "c"]);
    expect(out.left.map((x) => x.id)).toEqual(["p", "m"]);
    expect(pickSideBySide(rows, 1, viewFor).shown.map((s) => s.entry.id)).toEqual(["a"]);
    expect(pickSideBySide(rows, 3, () => null).shown).toEqual([]);
  });

  it("lays the views out as equal columns and keeps every other view open", () => {
    const l: ShellLayout = { mode: 2, items: [v("x", "editor", "pane", { size: 2 }), v("y", "term"), v("d", "notes", "dock"), v("s", "agent", "sidebar-panel")] };
    const out = sideBySideLayout(l, [v("y", "term"), v("d", "notes", "dock"), v("n1", "browser")]);
    expect(out.mode).toBe(3);
    expect(out.items.map((i) => [i.id, i.slot])).toEqual([["y", "pane"], ["d", "pane"], ["n1", "pane"], ["x", "pane"], ["s", "sidebar-panel"]]);
    expect(out.items.find((i) => i.id === "x")?.size).toBe(2);
    expect(out.items.slice(0, 3).every((i) => i.size === undefined)).toBe(true);
    expect(sideBySideLayout(l, [v("y", "term")]).mode).toBe(1);
  });

  it("says what was opened and what stayed", () => {
    const a = e("Spec"), b = e("Notes"), c = e("Run");
    expect(openedWords("Doing", [a], [])).toBe("Doing: Spec.");
    expect(openedWords("Doing", [a, b], [c])).toBe("Doing side by side: Spec and Notes. 1 more item stays in the lane.");
    expect(openedWords("Doing", [a, b, c], [a, b])).toBe("Doing side by side: Spec, Notes and Run. 2 more items stay in the lane.");
  });
});

describe("storage", () => {
  it("reads lanes back, and drops what cannot be used", () => {
    expect(parseLanes(undefined)).toBeUndefined();
    expect(parseLanes({ on: true, lanes: [] })).toBeUndefined();
    const got = must(parseLanes({
      on: true,
      lanes: [
        { id: "ln1", name: " Reading ", keys: [k("a"), k("a"), 4, "", "x".repeat(500)] },
        { id: "ln1", name: "Duplicate id", keys: [] },
        { id: "bad", name: "Bad id", keys: [] },
        { id: "ln2", name: "", keys: [] },
        { id: "ln3", name: "Waiting", keys: [k("a"), k("b")] },
        ...Array.from({ length: 8 }, (_, i) => ({ id: `ln${10 + i}`, name: `L${i}`, keys: [] })),
      ],
    }));
    expect(got.on).toBe(true);
    expect(got.lanes.map((l) => [l.id, l.name, l.keys])).toEqual([["ln1", "Reading", [k("a")]], ["ln3", "Waiting", [k("b")]], ["ln10", "L0", []], ["ln11", "L1", []], ["ln12", "L2", []]]);
    expect(parseLanes({ lanes: [{ id: "ln1", name: "A", keys: [] }] })?.on).toBe(false);
  });

  it("a room keeps its lanes through serialise and parse, and a room without lanes gets none", () => {
    const layout: ShellLayout = { mode: 2, items: [v("b", "browser"), v("e", "editor")] };
    const room = roomFromArrangement(layout, [], { maxCols: 3, now: 1 }, { id: "rm_abcd1234", name: "Write", origin: "save" });
    const lanes = moveToLane(newLanes(), k("a"), "ln3");
    const back = parseRooms(serializeRooms({ v: 1, rooms: [{ ...room, lanes }, { ...room, id: "rm_abcd5678" }], seen: {}, dismissed: [] }));
    expect(must(back.rooms[0]).lanes).toEqual(lanes);
    expect("lanes" in must(back.rooms[1])).toBe(false);
  });
});
