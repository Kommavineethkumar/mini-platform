// Distances while moving: the nearest shapes are measured, a shape moved in a row snaps where the space beside it matches a space already there, the equal
// spaces come back as labelled guides, a nearer neighbour's line still wins, and the painter marks each space.
import { describe, expect, it } from "vitest";
import { gapSnap, gapsLab, NEAR_PX } from "../src/gaps";
import type { BoxShape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { beginMove, createSnapper, snapMove, type Guide } from "../src/snap";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([id, s]) => [id as ShapeId, shape(s)])));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
/** The spaces marked as equal, without the plain distances. */
const equal = (guides: readonly Guide[]) => guides.filter((g) => g.gap !== undefined && !g.near);
const box = (x: number, y = 0, w = 100, h = 100) => ({ x, y, w, h });

// A row of two with a 50 gap (A 0..100, B 150..250), and C below it, not level with the row.
const row = () => board({
  "a:1": { parent: { id: "root", pos: "V" } },
  "a:2": { x: 150, parent: { id: "root", pos: "W" } },
  "a:3": { y: 400, parent: { id: "root", pos: "X" } },
});

describe("even gaps", () => {
  it("is on unless it was turned off", () => {
    expect(gapsLab({ labsGaps: true })).toBe(true);
    expect(gapsLab({})).toBe(true);
    expect(gapsLab(null)).toBe(true);
    expect(gapsLab({ labsGaps: false })).toBe(false);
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
    const gaps = equal(r.guides);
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
    expect(equal(r.guides).length).toBe(2);
    // At 199, C's right edge is 1 from B's left: the line wins and no space is marked.
    const near = snapMove(need(beginMove(layout, ["a:3"], 8, true)), 199, -400, 1);
    expect(near.dx).toBe(200);
    expect(equal(near.guides)).toEqual([]);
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
    // Too short to hold its label at this zoom: the label stands below it.
    const small = recorder();
    draw(small.g, sceneOf(layout, { guides: [{ x1: 100, y1: 50, x2: 110, y2: 50, gap: 10 }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    const said = need(small.calls.find((c) => c.op === "fillText" && c.args[0] === "10"));
    expect(said.args[1]).toBe(105);
    expect(Number(said.args[2])).toBeGreaterThan(58);
  });

  it("marks every space of a row that goes on in the same step", () => {
    // Three 100 wide, 50 apart, and a fourth on its way to the end of the row.
    const g = need(gapSnap([box(0), box(150), box(300)], box(448), "x", 6));
    expect(g.shift).toBe(2);
    expect(g.spans.map((s) => [s.from, s.to])).toEqual([[100, 150], [250, 300], [400, 450]]);
    // A step of another size ends the run.
    expect(need(gapSnap([box(-120), box(0), box(150)], box(298), "x", 6)).spans.map((s) => s.from)).toEqual([100, 250]);
  });

  it("still marks the spaces when a neighbour's line leads to the same place", () => {
    const layout = board({ "a:1": {}, "a:2": { x: 150, parent: { id: "root", pos: "W" } }, "a:4": { x: 300, y: 200, parent: { id: "root", pos: "Y" } }, "a:3": { y: 400, parent: { id: "root", pos: "X" } } });
    const r = snapMove(need(beginMove(layout, ["a:3"], 8, true)), 298, -400, 1);
    expect(r.dx).toBe(300);
    expect(equal(r.guides).map((g) => g.gap)).toEqual([50, 50]);
  });
});

describe("the distance to the nearest shapes", () => {
  const near = (guides: readonly Guide[]) => guides.filter((g) => g.near);

  it("is shown on each side with a shape beside it, in whole units", () => {
    // Off to the right of B by 80, level with the row, and 200 above C.
    const layout = board({ "a:1": { parent: { id: "root", pos: "V" } }, "a:2": { x: 150, parent: { id: "root", pos: "W" } }, "a:4": { x: 336, y: 300, parent: { id: "root", pos: "Y" } }, "a:3": { y: 800, parent: { id: "root", pos: "X" } } });
    const r = snapMove(need(beginMove(layout, ["a:3"], 8, true)), 336, -800, 1);
    expect(near(r.guides).map((g) => [g.x1, g.y1, g.x2, g.y2, g.gap])).toEqual([[250, 50, 336, 50, 86], [386, 100, 386, 300, 200]]);
  });

  it("is left out for shapes far away, for shapes not beside it, and where equal spaces are marked", () => {
    const on = need(beginMove(row(), ["a:3"], 8, true));
    expect(near(snapMove(on, 250 + NEAR_PX + 16, -400, 1).guides)).toEqual([]);
    expect(near(snapMove(on, 320, 40, 1).guides)).toEqual([]);
    expect(near(snapMove(on, 303, -400, 1).guides)).toEqual([]);
    // Zoomed out, the same distance is nearer on screen.
    expect(near(snapMove(on, 250 + NEAR_PX + 16, -400, 0.5).guides).length).toBe(1);
  });

  it("goes with the keys that turn snapping off, and is quiet beside the equal ones", () => {
    const on = need(beginMove(row(), ["a:3"], 8, true));
    expect(snapMove(on, 320, -400, 1, "grid").guides).toEqual([]);
    expect(snapMove(on, 320, -400, 1, "off").guides).toEqual([]);
    const r = recorder();
    draw(r.g, sceneOf(row(), { guides: [{ x1: 100, y1: 50, x2: 150, y2: 50, gap: 50, near: true }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    const said = r.calls.findIndex((c) => c.op === "fillText" && c.args[0] === "50");
    expect(said).toBeGreaterThan(-1);
    expect(r.calls.slice(0, said).reverse().find((c) => c.op === "=fillStyle")?.args[0]).toBe(FIXED_PALETTE.ink);
  });
});
