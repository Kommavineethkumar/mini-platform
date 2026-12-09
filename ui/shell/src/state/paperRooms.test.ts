// @vitest-environment happy-dom
// Passing paper on this device (state/paperRooms.ts): putting a passed pane into a room's arrangement and taking it out again.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { roomFromArrangement, type Room } from "./rooms";
import { MAX_PASSED_PARAMS, cleanPassedParams, findPlaced, placeInRoom, removeFromRoom, sourceParams, type PlaceResult } from "./paperRooms";

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const T0 = new Date(2026, 11, 9, 9, 0).getTime();
const room = (l: ShellLayout, name = "Client Birch"): Room => roomFromArrangement(l, [], { maxCols: 3, now: T0 }, { id: "rm_bbbb2222", name, origin: "save" });
const notes = { appId: "notes", viewId: "main", params: { note: "venues" } };
function ok(r: PlaceResult) { if (!r.ok) throw new Error(r.message); return r; }

describe("placing a passed pane in a room", () => {
  it("fills an empty column first", () => {
    const sparse = room({ mode: 2, items: [v("a", "agent", "pane", { col: 1 })] });
    const r = ok(placeInRoom(sparse, notes, T0 + 1));
    expect(r.place).toEqual({ roomId: "rm_bbbb2222", key: "c0", appId: "notes", viewId: "main" });
    expect(r.room.layout.mode).toBe(2);
    expect(r.room.layout.panes?.map((p) => [p.col, p.appId])).toEqual([[0, "notes"], [1, "agent"]]);
    expect(r.room.layout.panes?.[0]?.params).toEqual({ note: "venues" });
    expect(r.room.updatedAt).toBe(T0 + 1);
  });

  it("adds a column when every column is full, and shows a zoomed room whole", () => {
    const one = { ...room({ mode: 1, items: [v("a", "agent")] }), zoom: "c0" as const };
    const r = ok(placeInRoom(one, notes, T0 + 1));
    expect(r.place).toMatchObject({ key: "c1", grew: true });
    expect(r.room.layout.mode).toBe(2);
    expect(r.room.layout.weights).toEqual([1, 1]);
    expect(r.room.zoom).toBeNull();
  });

  it("uses the dock when three columns are full, and refuses a full room", () => {
    const three = room({ mode: 3, items: [v("a", "agent"), v("b", "browser"), v("c", "code")] });
    const r = ok(placeInRoom(three, notes, T0 + 1));
    expect(r.place).toMatchObject({ key: "dock", newDock: true });
    expect(r.room.layout.dock).toMatchObject({ appId: "notes", viewId: "main", span: "first" });
    const full = placeInRoom(r.room, notes, T0 + 2);
    expect(full).toEqual({ ok: false, message: "Client Birch is full: three panes and a dock. Close one there first." });
  });

  it("keeps only small plain params", () => {
    expect(cleanPassedParams({ a: 1 })).toEqual({ a: 1 });
    expect(cleanPassedParams("x".repeat(MAX_PASSED_PARAMS + 1))).toBeUndefined();
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(cleanPassedParams(loop)).toBeUndefined();
    const r = ok(placeInRoom(room({ mode: 1, items: [v("a", "agent")] }), { ...notes, params: loop }, T0));
    expect(r.room.layout.panes?.find((p) => p.appId === "notes")?.params).toBeUndefined();
  });
});

describe("taking it out again", () => {
  it("leaves the room as it was when it grew a column for it", () => {
    const before = room({ mode: 1, items: [v("a", "agent")] });
    const r = ok(placeInRoom(before, notes, T0 + 1));
    const back = removeFromRoom(r.room, r.place, T0 + 2);
    expect(back.layout.mode).toBe(1);
    expect(back.layout.weights).toEqual([1]);
    expect(back.layout.panes?.map((p) => p.appId)).toEqual(["agent"]);
  });

  it("empties the column it filled, and drops a dock it added", () => {
    const sparse = room({ mode: 2, items: [v("a", "agent", "pane", { col: 1 })] });
    const r = ok(placeInRoom(sparse, notes, T0 + 1));
    const back = removeFromRoom(r.room, r.place, T0 + 2);
    expect(back.layout.mode).toBe(2);
    expect(back.layout.panes?.map((p) => [p.col, p.appId])).toEqual([[1, "agent"]]);
    const three = room({ mode: 3, items: [v("a", "agent"), v("b", "browser"), v("c", "code")] });
    const d = ok(placeInRoom(three, notes, T0 + 1));
    expect(removeFromRoom(d.room, d.place, T0 + 2).layout.dock).toBeUndefined();
  });

  it("finds it where the person moved it, but never guesses between two", () => {
    const r = ok(placeInRoom(room({ mode: 1, items: [v("a", "agent")] }), notes, T0 + 1));
    const moved: Room = { ...r.room, layout: { ...r.room.layout, panes: [{ col: 0, appId: "notes", viewId: "main" }, { col: 1, appId: "agent", viewId: "main" }] } };
    expect(findPlaced(moved, r.place)).toBe("c0");
    const out = removeFromRoom(moved, r.place, T0 + 2);
    // moved away from where it went: the pane goes, the shape stays
    expect(out.layout.mode).toBe(2);
    expect(out.layout.panes?.map((p) => p.appId)).toEqual(["agent"]);
    const two: Room = { ...moved, layout: { ...moved.layout, panes: [{ col: 0, appId: "notes", viewId: "main" }, { col: 1, appId: "notes", viewId: "main" }] } };
    expect(findPlaced(two, { ...r.place, key: "dock" })).toBeNull();
    expect(removeFromRoom(two, { ...r.place, key: "dock" }, T0 + 3)).toBe(two);
  });

  it("reads the params a room keeps for a lend's source pane", () => {
    const owner = room({ mode: 1, items: [v("n", "notes", "pane", { params: { note: "hotels" } })] }, "Research");
    expect(sourceParams(owner, { key: "c0", appId: "notes", viewId: "main" })).toEqual({ params: { note: "hotels" } });
    expect(sourceParams(owner, { key: "c0", appId: "agent", viewId: "main" })).toBeUndefined();
  });
});
