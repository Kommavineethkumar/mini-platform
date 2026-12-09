// Pins as places in Canvas, the pure half: the spot kept on a board, going back to it after the board changed, the row Mini's
// sidebar gets, and what is read back from storage.
import { describe, expect, it } from "vitest";
import {
  MAX_PINS, isSpot, loadPlaces, placeActions, placeStateOf, placesKey, readPlaces, resolveSpot, savePlaces, sidebarEntries, spotAt, spotNote,
  withPin, withoutPin, withoutSpot, type BoardRef, type Rect,
} from "../src/place";

const STAGE = { w: 800, h: 600 };
const boxes = (m: Record<string, Rect>) => (id: string) => m[id];
const BOARD: BoardRef = { key: "w:acct/org/ws_1", title: "Launch", kind: "workspace" };

describe("spotAt", () => {
  const board = { "a:1": { x: 0, y: 0, w: 100, h: 100 }, "a:2": { x: 500, y: 400, w: 100, h: 100 }, "a:3": { x: 5000, y: 5000, w: 10, h: 10 } };
  it("keeps the middle of the view, the zoom, the selection and the first selected shape as the anchor", () => {
    const s = spotAt({ x: 100, y: 100, zoom: 2 }, STAGE, ["a:2", "a:1"], Object.keys(board), boxes(board), 7);
    expect(s).toEqual({ v: 1, cx: 300, cy: 250, zoom: 2, sel: ["a:2", "a:1"], anchor: { id: "a:2", x: 500, y: 400 }, at: 7 });
  });
  it("with nothing selected, anchors on the shape in view nearest the middle", () => {
    const s = spotAt({ x: 0, y: 0, zoom: 1 }, STAGE, [], Object.keys(board), boxes(board));
    expect(s.anchor).toEqual({ id: "a:2", x: 500, y: 400 });
    expect(s.sel).toEqual([]);
  });
  it("on an empty part of the board keeps no anchor", () => {
    const s = spotAt({ x: -3000, y: -3000, zoom: 1 }, STAGE, [], Object.keys(board), boxes(board));
    expect(s.anchor).toBeUndefined();
  });
  it("leaves out ids that are not shape ids", () => {
    expect(spotAt({ x: 0, y: 0, zoom: 1 }, STAGE, ["nope", "a:1"], [], boxes(board)).sel).toEqual(["a:1"]);
  });
});

describe("resolveSpot", () => {
  const kept = spotAt({ x: 100, y: 100, zoom: 2 }, STAGE, ["a:2", "a:1"], [], boxes({ "a:1": { x: 0, y: 0, w: 100, h: 100 }, "a:2": { x: 500, y: 400, w: 100, h: 100 } }));
  it("comes back to the same view when nothing changed", () => {
    const r = resolveSpot(kept, STAGE, boxes({ "a:1": { x: 0, y: 0, w: 100, h: 100 }, "a:2": { x: 500, y: 400, w: 100, h: 100 } }));
    expect(r).toEqual({ vp: { x: 100, y: 100, zoom: 2 }, sel: ["a:2", "a:1"], found: "exact", lost: 0 });
    expect(spotNote(r)).toBe("");
  });
  it("keeps the same middle in a pane of another size", () => {
    const r = resolveSpot(kept, { w: 400, h: 300 }, boxes({ "a:1": { x: 0, y: 0, w: 1, h: 1 }, "a:2": { x: 500, y: 400, w: 1, h: 1 } }));
    expect(r.vp).toEqual({ x: 200, y: 175, zoom: 2 });
  });
  it("follows the shape the view was on when a teammate moved it", () => {
    const r = resolveSpot(kept, STAGE, boxes({ "a:1": { x: 0, y: 0, w: 100, h: 100 }, "a:2": { x: 700, y: 300, w: 100, h: 100 } }));
    expect(r.vp).toEqual({ x: 300, y: 0, zoom: 2 });
    expect(r.found).toBe("exact");
  });
  it("says plainly when some selected shapes are gone", () => {
    const r = resolveSpot(kept, STAGE, boxes({ "a:2": { x: 500, y: 400, w: 100, h: 100 } }));
    expect(r).toMatchObject({ sel: ["a:2"], found: "near", lost: 1 });
    expect(spotNote(r)).toBe("A shape you had selected is gone from the board.");
  });
  it("goes to what is left of the selection when the anchor is gone", () => {
    const r = resolveSpot(kept, STAGE, boxes({ "a:1": { x: 0, y: 0, w: 100, h: 100 } }));
    expect(r).toEqual({ vp: { x: 50 - 200, y: 50 - 150, zoom: 2 }, sel: ["a:1"], found: "near", lost: 1 });
  });
  it("has moved when nothing it was on is left, and the board opens to fit", () => {
    const r = resolveSpot(kept, STAGE, () => undefined);
    expect(r).toEqual({ vp: null, sel: [], found: "moved", lost: 2 });
    expect(spotNote(r)).toBe("Your spot here moved, so the board opens to fit everything.");
    expect(spotNote({ ...r, found: "near", lost: 3 })).toBe("3 shapes you had selected are gone from the board.");
  });
  it("an empty part of the board is always there", () => {
    const s = spotAt({ x: -3000, y: -3000, zoom: 1 }, STAGE, [], [], () => undefined);
    expect(resolveSpot(s, STAGE, () => undefined)).toMatchObject({ vp: { x: -3000, y: -3000, zoom: 1 }, found: "exact" });
  });
});

describe("pins and storage", () => {
  const spot = spotAt({ x: 0, y: 0, zoom: 1 }, STAGE, [], [], () => undefined, 1);
  it("pins, keeps the first pin time, replaces the spot only when one is given, and unpins", () => {
    let p = withPin({ v: 1, pins: [] }, BOARD, spot, 10);
    p = withPin(p, { ...BOARD, title: "Launch week" }, null, 20);
    expect(p.pins).toEqual([{ key: BOARD.key, title: "Launch week", kind: "workspace", at: 10, spot }]);
    expect(withoutSpot(p, BOARD.key).pins[0]?.spot).toBeUndefined();
    expect(withoutPin(p, BOARD.key).pins).toEqual([]);
  });
  it("keeps at most MAX_PINS, the oldest going first", () => {
    let p = { v: 1 as const, pins: [] as ReturnType<typeof readPlaces>["pins"] };
    for (let i = 0; i < MAX_PINS + 3; i++) p = withPin(p, { ...BOARD, key: `p:ws_${i}` }, null, i);
    expect(p.pins).toHaveLength(MAX_PINS);
    expect(p.pins[0]?.key).toBe("p:ws_3");
  });
  it("reads back defensively: a bad pin is dropped, a bad spot leaves the pin without one", () => {
    const r = readPlaces({ v: 1, pins: [
      { key: "p:a", title: "A", kind: "personal", at: 1, spot: { ...spot, zoom: 99 } },
      { key: "p:a", title: "Again", kind: "personal", at: 2 },
      { key: "bad\nkey", title: "B", kind: "personal", at: 1 },
      { key: "p:c", title: "C", kind: "galaxy", at: 1 },
      { key: "p:d", title: "D", kind: "project", at: 1, spot },
    ] });
    expect(r.pins).toEqual([{ key: "p:a", title: "A", kind: "personal", at: 1 }, { key: "p:d", title: "D", kind: "project", at: 1, spot }]);
    expect(readPlaces("junk")).toEqual({ v: 1, pins: [] });
    expect(isSpot({ ...spot, sel: ["<script>"] })).toBe(false);
    expect(isSpot({ ...spot, anchor: { id: "a:1", x: 0, y: Number.NaN } })).toBe(false);
  });
  it("keeps one key per workspace, guarded by the workspace", async () => {
    const calls: unknown[][] = [];
    const data = new Map<string, unknown>();
    const kv = { get: async (k: string, ws?: string) => { calls.push(["get", k, ws]); return data.get(k); }, set: async (k: string, v: unknown, ws?: string) => { calls.push(["set", k, ws]); data.set(k, v); } };
    expect(await loadPlaces(kv, "ws 1")).toEqual({ places: { v: 1, pins: [] }, stored: false });
    await savePlaces(kv, "ws 1", withPin({ v: 1, pins: [] }, BOARD, null, 1));
    expect((await loadPlaces(kv, "ws 1")).stored).toBe(true);
    expect(calls[1]).toEqual(["set", placesKey("ws 1"), "ws 1"]);
    expect(placesKey("ws 1")).toBe("mini.canvas.places.v1:ws%201");
  });
});

describe("the sidebar row", () => {
  it("offers the place actions by state, and never carries the spot", () => {
    expect(placeActions("kept").map((a) => a.id)).toEqual(["place", "unpin", "spot"]);
    expect(placeActions("moved").map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
    expect(placeActions(null).map((a) => a.id)).toEqual(["unpin", "spot"]);
    const spot = spotAt({ x: 0, y: 0, zoom: 1 }, STAGE, ["a:9"], [], boxes({ "a:9": { x: 1, y: 2, w: 3, h: 4 } }), 1);
    let p = withPin({ v: 1, pins: [] }, BOARD, spot, 5);
    p = withPin(p, { key: "p:ws_1", title: "Launch", kind: "personal" }, null, 6);
    const rows = sidebarEntries(p, (b) => (b.key === BOARD.key ? "moved" : placeStateOf(b.spot, null)));
    expect(rows).toEqual([
      { id: "p:ws_1", kind: "item", title: "Launch", subtitle: "Canvas on this device", lastActiveAt: 6, actions: placeActions(null) },
      { id: BOARD.key, kind: "item", title: "Launch", subtitle: "Your spot here moved · Shared canvas", lastActiveAt: 5, actions: placeActions("moved") },
    ]);
    expect(JSON.stringify(rows)).not.toContain("a:9");
  });
  it("reads a board's state from it when it is open, and says nothing new when it is not", () => {
    const spot = spotAt({ x: 0, y: 0, zoom: 1 }, STAGE, ["a:9"], [], boxes({ "a:9": { x: 1, y: 2, w: 3, h: 4 } }), 1);
    expect(placeStateOf(spot, null)).toBe("kept");
    expect(placeStateOf(spot, () => undefined)).toBe("moved");
    expect(placeStateOf(spot, boxes({ "a:9": { x: 9, y: 9, w: 3, h: 4 } }))).toBe("kept");
    expect(placeStateOf(undefined, () => undefined)).toBeNull();
  });
});
