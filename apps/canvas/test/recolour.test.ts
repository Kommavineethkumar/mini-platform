// The colour bar's own logic: where it sits over the selection, the selection's colour now, and the one edit a pick makes.
import { describe, expect, it } from "vitest";
import { BAR_FILLS, BAR_GAP, BAR_MARGIN, colourOps, currentColour, overAdd, placeBar, roomRound, screenBounds } from "../src/recolour";
import { SPROUT_OFFSET, SPROUT_R, SPROUT_ROOM } from "../src/sprout";
import type { BoxShape, Connector, Doc, Shape, ShapeId } from "../src/model";

const bar = { w: 186, h: 36 }, stage = { w: 800, h: 600 };
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const doc = (shapes: Record<string, Shape>): Doc => new Map(Object.entries(shapes)) as unknown as Doc;
const ids = (...v: string[]) => v as ShapeId[];

describe("placing the colour bar", () => {
  it("sits centred just above the selection when there is room", () => {
    const at = placeBar({ x: 300, y: 200, w: 200, h: 100 }, bar, stage);
    expect(at).toEqual({ x: 400 - 93, y: 200 - BAR_GAP - bar.h, below: false });
  });

  it("knows when it covers the Add pill at the top middle", () => {
    expect(overAdd(307, 8, bar.w, stage.w)).toBe(true);
    expect(overAdd(307, 60, bar.w, stage.w)).toBe(false);
    expect(overAdd(8, 8, bar.w, stage.w)).toBe(false);
  });

  it("goes below the selection when there is no room above", () => {
    const at = placeBar({ x: 300, y: 20, w: 200, h: 100 }, bar, stage);
    expect(at.below).toBe(true);
    expect(at.y).toBe(20 + 100 + BAR_GAP);
  });

  it("leaves the + buttons of Add the next shape in sight", () => {
    const sel = { x: 300, y: 200, w: 200, h: 100 }, at = placeBar(roomRound(sel, SPROUT_ROOM), bar, stage);
    expect(at.y + bar.h).toBeLessThan(sel.y - SPROUT_OFFSET - SPROUT_R);
  });

  it("stays inside the stage at the left and right edges", () => {
    expect(placeBar({ x: -50, y: 200, w: 60, h: 40 }, bar, stage).x).toBe(BAR_MARGIN);
    expect(placeBar({ x: 780, y: 200, w: 60, h: 40 }, bar, stage).x).toBe(stage.w - bar.w - BAR_MARGIN);
  });

  it("stays inside the stage when the selection fills it from top to bottom", () => {
    // Beside it where there is room, level with the part that shows, so nothing of it is covered.
    expect(placeBar({ x: 100, y: 0, w: 200, h: 600 }, bar, stage)).toEqual({ x: 300 + BAR_GAP, y: 300 - bar.h / 2, below: false });
    expect(placeBar({ x: 500, y: -900, w: 280, h: 1300 }, bar, stage)).toEqual({ x: 640 - 93, y: 400 + BAR_GAP, below: true });
    expect(placeBar({ x: 500, y: -900, w: 280, h: 3000 }, bar, stage).x).toBe(500 - BAR_GAP - bar.w);
    // Past every edge: at the foot, in sight.
    expect(placeBar({ x: -50, y: -50, w: 1200, h: 900 }, bar, stage)).toMatchObject({ y: stage.h - bar.h - BAR_MARGIN, below: true });
  });

  it("near the top edge it goes below, and beside when that would cover the next shape", () => {
    const sel = { x: 300, y: 20, w: 200, h: 100 };
    expect(placeBar(sel, bar, stage, () => 0)).toMatchObject({ y: 120 + BAR_GAP, below: true });
    expect(placeBar(sel, bar, stage, (r) => (r.y < 120 ? 0 : 1))).toMatchObject({ x: 500 + BAR_GAP, below: false });
  });

  it("flips below the selection when the place above would cover the shape just above it, and room is there", () => {
    const sel = { x: 300, y: 200, w: 200, h: 100 };
    const above = 200 - BAR_GAP - bar.h;
    // A shape sits in the strip just above the selection: the bar goes below instead.
    const neighbour = (r: { y: number }) => (r.y === above ? 1 : 0);
    expect(placeBar(sel, bar, stage, neighbour)).toEqual({ x: 400 - 93, y: 300 + BAR_GAP, below: true });
    // Nothing above: it stays above.
    expect(placeBar(sel, bar, stage, () => 0).below).toBe(false);
    // Covered above and below (a note on each side, as in a column of notes): beside it, on the right, level with its middle.
    const column = (r: { x: number; y: number }) => (r.x === 400 - 93 ? 1 : 0);
    expect(placeBar(sel, bar, stage, column)).toEqual({ x: 500 + BAR_GAP, y: 250 - bar.h / 2, below: false });
    // No room on the right: on the left.
    expect(placeBar({ x: 560, y: 200, w: 200, h: 100 }, bar, stage, (r) => (r.x < 560 - 93 ? 0 : 1))).toEqual({ x: 560 - BAR_GAP - bar.w, y: 250 - bar.h / 2, below: false });
    // Covered every way: above, as before.
    expect(placeBar(sel, bar, stage, () => 1).below).toBe(false);
    expect(placeBar(sel, bar, stage, () => 1).y).toBe(above);
    // Covered every way, less in one than in the others: there.
    expect(placeBar(sel, bar, stage, (r) => (r.y === above ? 900 : r.y > 300 ? 400 : 700))).toMatchObject({ y: 300 + BAR_GAP, below: true });
    // No room below the selection: above, even though it covers something.
    expect(placeBar({ x: 300, y: 200, w: 200, h: 380 }, bar, stage, neighbour).below).toBe(false);
  });

  it("measures the selection on screen from the viewport", () => {
    expect(screenBounds([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 0, w: 10, h: 10 }], { x: 0, y: 10, zoom: 2 }))
      .toEqual({ x: 20, y: -20, w: 200, h: 120 });
    expect(screenBounds([], { x: 0, y: 0, zoom: 1 })).toBeNull();
  });
});

describe("colouring the selection", () => {
  const line: Connector = { kind: "connector", parent: { id: "root", pos: "X" }, from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, stroke: "neutral" } as unknown as Connector;
  const d = doc({
    a: box(), b: box({ fill: "ok", stroke: "ok" }), s: box({ kind: "sticky", fill: "progress", stroke: "none" }),
    t: box({ kind: "text", fill: "none", stroke: "none" }), l: line,
  });

  it("offers six colours and no 'None'", () => {
    expect(BAR_FILLS).toHaveLength(6);
    expect(BAR_FILLS).not.toContain("none");
  });

  it("knows the shared colour, and none when they differ", () => {
    expect(currentColour(d, ids("a"))).toBe("accent");
    expect(currentColour(d, ids("a", "t"))).toBe("accent");
    expect(currentColour(d, ids("a", "b"))).toBeNull();
    expect(currentColour(d, ids("t"))).toBeNull();
  });

  it("gives every coloured shape the colour, keeps a sticky without an outline, and leaves text alone", () => {
    expect(colourOps(d, ids("a", "b", "s", "t", "l"), "danger")).toEqual([
      { op: "update", id: "a", patch: { fill: "danger", stroke: "danger" } },
      { op: "update", id: "b", patch: { fill: "danger", stroke: "danger" } },
      { op: "update", id: "s", patch: { fill: "danger" } },
      { op: "update", id: "l", patch: { stroke: "danger" } },
    ]);
  });

  it("writes nothing for shapes that already have the colour", () => {
    expect(colourOps(d, ids("a"), "accent")).toEqual([]);
  });
});
