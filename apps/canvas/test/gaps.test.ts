// Even gaps (Labs): a shape moved in a row snaps where the space beside it matches a space already there, the equal
// spaces come back as labelled guides, a nearer neighbour's line still wins, and the painter marks each space.
import { describe, expect, it } from "vitest";
import { gapSnap, gapsLab } from "../src/gaps";
import type { BoxShape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { beginMove, createSnapper, snapMove } from "../src/snap";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([id, s]) => [id as ShapeId, shape(s)])));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const box = (x: number, y = 0, w = 100, h = 100) => ({ x, y, w, h });

// A row of two with a 50 gap (A 0..100, B 150..250), and C below it, not level with the row.
const row = () => board({
  "a:1": { parent: { id: "root", pos: "V" } },
  "a:2": { x: 150, parent: { id: "root", pos: "W" } },
  "a:3": { y: 400, parent: { id: "root", pos: "X" } },
});

describe("even gaps", () => {
  it("is on only for an explicit true", () => {
    expect(gapsLab({ labsGaps: true })).toBe(true);
    expect(gapsLab({ labsGaps: "on" })).toBe(false);
    expect(gapsLab(null)).toBe(false);
  });

  it("offers the place halfway between two neighbours", () => {
    const g = need(gapSnap([box(0), box(300)], box(148), "x", 6));
    expect(g.shift).toBe(2);
    expect(g.size).toBe(50);
    expect(g.spans.map((s) => [s.from, s.to])).toEqual([[100, 150], [250, 300]]);
  });

  it("repeats a pair's gap after it and before it", () => {
    expect(need(gapSnap([box(0), box(150)], box(297), "x", 6)).shift).toBe(3);
    expect(need(gapSnap([box(200), box(350)], box(52), "x", 6)).shift).toBe(-2);
  });

  it("only counts shapes level with the one in hand, and nothing out of reach", () => {
    expect(gapSnap([box(0), box(150)], box(297, 400), "x", 6)).toBeNull();
    expect(gapSnap([box(0), box(150)], box(320), "x", 6)).toBeNull();
    // A column works the same way down the page.
    expect(need(gapSnap([box(0, 0), box(0, 150)], box(0, 302), "y", 6)).shift).toBe(-2);
  });

  it("snaps a move to repeat the row's gap, with the equal spaces as labelled guides", () => {
    const on = need(beginMove(row(), ["a:3"], 8, true));
    const r = snapMove(on, 303, -400, 1);
    expect([r.dx, r.dy]).toEqual([300, -400]);
    const gaps = r.guides.filter((g) => g.gap !== undefined);
    expect(gaps).toEqual([
      { x1: 100, y1: 50, x2: 150, y2: 50, gap: 50 },
      { x1: 250, y1: 50, x2: 300, y2: 50, gap: 50 },
    ]);
    // With the switch off the same move lands on the grid instead.
    const off = need(beginMove(row(), ["a:3"], 8));
    expect(snapMove(off, 303, -400, 1).dx).toBe(304);
    // Snapping to the grid only, or not at all, leaves gaps out.
    expect(snapMove(on, 303, -400, 1, "grid").guides.some((g) => g.gap !== undefined)).toBe(false);
  });

  it("wins over the grid, and gives way to a neighbour's line that is nearer", () => {
    // A at 0..100, B at 300..400: halfway between them is 150.
    const layout = board({ "a:1": {}, "a:2": { x: 300, parent: { id: "root", pos: "W" } }, "a:3": { y: 400, parent: { id: "root", pos: "X" } } });
    const r = snapMove(need(beginMove(layout, ["a:3"], 8, true)), 147, -400, 1);
    expect(r.dx).toBe(150); // no line near, so the grid's 144 gives way to halfway
    expect(r.guides.some((g) => g.gap !== undefined)).toBe(true);
    // At 199, C's right edge is 1 from B's left: the line wins and no space is marked.
    const near = snapMove(need(beginMove(layout, ["a:3"], 8, true)), 199, -400, 1);
    expect(near.dx).toBe(200);
    expect(near.guides.some((g) => g.gap !== undefined)).toBe(false);
  });

  it("reads the switch each time a move starts", () => {
    let on = false;
    const snap = createSnapper(8, () => on);
    expect(snap.bind(row(), 1, "all").move(["a:3" as ShapeId], 303, -400).dx).toBe(304);
    snap.end();
    on = true;
    expect(snap.bind(row(), 1, "all").move(["a:3" as ShapeId], 303, -400).dx).toBe(300);
    expect(snap.guides().filter((g) => g.gap === 50).length).toBe(2);
  });

  it("marks each equal space with its size, not as a plain guide line", () => {
    const layout = row();
    const r = recorder();
    draw(r.g, sceneOf(layout, { guides: [{ x1: 100, y1: 50, x2: 150, y2: 50, gap: 50 }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    expect(r.calls.some((c) => c.op === "fillText" && c.args[0] === "50")).toBe(true);
    // Too short to label at this zoom: ticks only.
    const small = recorder();
    draw(small.g, sceneOf(layout, { guides: [{ x1: 100, y1: 50, x2: 110, y2: 50, gap: 10 }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    expect(small.calls.some((c) => c.op === "fillText" && c.args[0] === "10")).toBe(false);
  });
});
