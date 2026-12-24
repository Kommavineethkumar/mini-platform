import { describe, expect, it } from "vitest";
import { cellsFor, columnsFor, indexAtPoint, keyboardTarget, moveItem, pack, previewOrder, rectOf, sizeForCells, stepSize, totalHeight } from "../src/core/grid";

const items = (...s: ("s" | "m" | "l" | "xl")[]) => s.map((size, i) => ({ id: `w${i}`, size }));
const M = { width: 726, cols: 4 as const, gap: 14, rowH: 120 };

describe("columns", () => {
  it("collapses 4 -> 2 -> 1 with the width", () => {
    expect([1200, 720, 719, 420, 419, 200].map(columnsFor)).toEqual([4, 4, 2, 2, 1, 1]);
  });
  it("clamps wide widgets to the grid", () => {
    expect(cellsFor("xl", 4)).toEqual({ w: 4, h: 2 });
    expect(cellsFor("xl", 2)).toEqual({ w: 2, h: 2 });
    expect(cellsFor("m", 1)).toEqual({ w: 1, h: 1 });
    expect(cellsFor("l", 1)).toEqual({ w: 1, h: 2 });
  });
});

describe("pack", () => {
  it("fills rows left to right and keeps order", () => {
    const r = pack(items("s", "s", "m", "m"), 4);
    expect(r.placed.map((p) => [p.col, p.row])).toEqual([[0, 0], [1, 0], [2, 0], [0, 1]]);
    expect(r.rows).toBe(2);
  });
  it("gives a low widget (the Greeting) one row across the grid at any width, and its own size where it is not across it", () => {
    const list = [{ id: "g", size: "xl" as const, low: true }, { id: "n", size: "l" as const }];
    expect(pack(list, 4)).toMatchObject({ rows: 3, placed: [{ w: 4, h: 1 }, { row: 1 }] });
    expect(pack(list, 2)).toMatchObject({ rows: 3, placed: [{ w: 2, h: 1 }, { row: 1 }] });
    expect(pack(list, 1)).toMatchObject({ rows: 3, placed: [{ w: 1, h: 1 }, { row: 1 }] });
    expect(pack([{ id: "g", size: "l", low: true }], 4).placed[0]).toMatchObject({ w: 2, h: 2 });
  });
  it("lets small widgets fill the hole next to a tall one", () => {
    const r = pack(items("l", "s", "s", "s", "s"), 4);
    expect(r.placed.map((p) => [p.col, p.row])).toEqual([[0, 0], [2, 0], [3, 0], [2, 1], [3, 1]]);
  });
  it("never overlaps and never leaves the grid, at any width", () => {
    const sizes = ["xl", "l", "m", "s", "s", "l", "m", "xl", "s"] as const;
    for (const cols of [1, 2, 4] as const) {
      const { placed } = pack(items(...sizes), cols);
      const seen = new Set<string>();
      for (const p of placed) {
        expect(p.col + p.w).toBeLessThanOrEqual(cols);
        for (let y = p.row; y < p.row + p.h; y++) for (let x = p.col; x < p.col + p.w; x++) { const k = `${x},${y}`; expect(seen.has(k)).toBe(false); seen.add(k); }
      }
    }
  });
  it("is empty for no widgets", () => { expect(pack([], 4)).toEqual({ placed: [], rows: 0 }); expect(totalHeight(0, M)).toBe(0); });
});

describe("rects", () => {
  it("turns cells into pixels", () => {
    const r = pack(items("m", "l"), 4).placed;
    const cw = (726 - 14 * 3) / 4;
    expect(rectOf(r[0], M)).toEqual({ x: 0, y: 0, w: 2 * cw + 14, h: 120 });
    const b = rectOf(r[1], M);
    expect(b.x).toBeCloseTo(2 * (cw + 14));
    expect(b.h).toBe(2 * 120 + 14);
    expect(totalHeight(2, M)).toBe(2 * 120 + 14);
  });
});

describe("reordering", () => {
  it("moves one element", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    const same = ["a", "b"]; expect(moveItem(same, 1, 1)).toBe(same);
    expect(moveItem(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
  });
  it("finds the widget under a point, or the nearest", () => {
    const rects = pack(items("m", "m"), 4).placed.map((p) => rectOf(p, M));
    expect(indexAtPoint(rects, 10, 10)).toBe(0);
    expect(indexAtPoint(rects, 500, 50)).toBe(1);
    expect(indexAtPoint(rects, 5000, 5000)).toBe(1);
    expect(indexAtPoint([], 0, 0)).toBe(-1);
  });
  it("previews the new order while dragging", () => {
    expect(previewOrder(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
  });
  it("arrow keys move through the order and across rows", () => {
    const rects = pack(items("m", "m", "m", "m"), 4).placed.map((p) => rectOf(p, M));
    expect(keyboardTarget(rects, 0, "right")).toBe(1);
    expect(keyboardTarget(rects, 0, "left")).toBe(0);
    expect(keyboardTarget(rects, 0, "down")).toBe(2);
    expect(keyboardTarget(rects, 3, "up")).toBe(1);
    expect(keyboardTarget(rects, 0, "up")).toBe(0);
    expect(keyboardTarget(rects, 3, "down")).toBe(3);
  });
});

describe("resizing", () => {
  it("steps through the allowed sizes", () => {
    expect(stepSize("s", 1)).toBe("m");
    expect(stepSize("xl", 1)).toBe("xl");
    expect(stepSize("s", -1)).toBe("s");
    expect(stepSize("m", 1, ["s", "m", "l"])).toBe("l");
    expect(stepSize("l", 1, ["s", "m", "l"])).toBe("l");
    expect(stepSize("m", 1, ["s", "xl"])).toBe("xl");
    expect(stepSize("l", -1, ["s", "m"])).toBe("m");
  });
  it("snaps a dragged corner to the closest allowed size", () => {
    const all = ["s", "m", "l", "xl"] as const;
    expect(sizeForCells(1.1, 1, [...all], 4)).toBe("s");
    expect(sizeForCells(2, 1.2, [...all], 4)).toBe("m");
    expect(sizeForCells(2, 2, [...all], 4)).toBe("l");
    expect(sizeForCells(4, 2, [...all], 4)).toBe("xl");
    expect(sizeForCells(3.9, 1, ["s", "m", "l"], 4)).toBe("m");
  });
});
