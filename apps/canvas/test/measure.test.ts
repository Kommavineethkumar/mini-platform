// Measure spacing (Labs): with shapes selected and Alt held, each side is measured to the nearest shape beside it or to
// its frame's inside edge, pointing at a shape measures to that one, matching sides are marked even, the spaces come
// back as labelled guides in canvas space, a screen reader hears them, and the painter draws the even ones in "ok".
import { describe, expect, it } from "vitest";
import { measure, measureAround, measureGuides, measureLab, measureTo, measureWords } from "../src/measure";
import type { BoxShape, ShapeId } from "../src/model";
import { draw, type Palette } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([id, s]) => [id as ShapeId, shape(s)])));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const sizes = (spans: { side: string; size: number }[]) => Object.fromEntries(spans.map((s) => [s.side, s.size]));

describe("measure spacing", () => {
  it("is on only for an explicit true", () => {
    expect(measureLab({ labsMeasure: true })).toBe(true);
    expect(measureLab({ labsMeasure: "on" })).toBe(false);
    expect(measureLab(undefined)).toBe(false);
  });

  it("measures each side to the nearest shape level with it, and marks matching sides", () => {
    const box = { x: 100, y: 100, w: 100, h: 100 };
    const others = [
      { x: 0, y: 120, w: 60, h: 40 }, // left, 40 away
      { x: 10, y: 120, w: 80, h: 40 }, // left and nearer, 10 away
      { x: 240, y: 150, w: 50, h: 50 }, // right, 40 away
      { x: 100, y: 0, w: 50, h: 30 }, // above, 70 away
      { x: 400, y: 400, w: 10, h: 10 }, // level with nothing: ignored
    ];
    const spans = measureAround(box, others);
    expect(sizes(spans)).toEqual({ left: 10, right: 40, top: 70 });
    expect(spans.some((s) => s.even)).toBe(false);
    const centred = measureAround(box, [{ x: 40, y: 100, w: 20, h: 20 }, { x: 260, y: 150, w: 20, h: 20 }]);
    expect(sizes(centred)).toEqual({ left: 40, right: 60 });
    const even = measureAround(box, [{ x: 40, y: 100, w: 20, h: 20 }, { x: 240, y: 150, w: 20, h: 20 }]);
    expect(even.every((s) => s.even)).toBe(true);
  });

  it.each([
    [74.4, 101, [74, 75], false],
    [74.5, 101, [75, 75], true],
    [74.6, 100.7, [75, 75], true],
    [74.51, 100, [75, 75], false],
  ] as const)("keeps rounded labels and the centred cue consistent for a box at %s of width %s", (x, w, labels, even) => {
    const box = { x, y: 64, w, h: 74 };
    const frame = { x: 0, y: 0, w: 250, h: 200 };
    for (const spans of [measureAround(box, [], frame), measureTo(box, frame)]) {
      const horizontal = spans.filter(s => s.side === "left" || s.side === "right");
      expect(horizontal).toHaveLength(2);
      expect(horizontal[0]?.size).toBeCloseTo(x);
      expect(horizontal[1]?.size).toBeCloseTo(250 - x - w);
      const guides = measureGuides([1, 0, 0, 1, 0, 0], horizontal);
      expect(guides.map(g => g.gap)).toEqual(labels);
      expect(guides.map(g => g.even === true)).toEqual([even, even]);
      expect(measureWords(horizontal)).toBe(`Left ${labels[0]}, right ${labels[1]}${even ? ", centred across" : ""}.`);
    }
  });

  it("falls back to the frame's inside edge on a side with nothing beside it", () => {
    const spans = measureAround({ x: 50, y: 30, w: 100, h: 40 }, [{ x: 0, y: 30, w: 20, h: 20 }], { x: 0, y: 0, w: 250, h: 100 });
    expect(sizes(spans)).toEqual({ left: 30, right: 100, top: 30, bottom: 30 });
    expect(spans.filter((s) => s.even).map((s) => s.side).sort()).toEqual(["bottom", "top"]);
  });

  it("measures to one pointed-at shape, or to its inside when it holds the box", () => {
    const box = { x: 100, y: 100, w: 100, h: 100 };
    expect(sizes(measureTo(box, { x: 300, y: 350, w: 50, h: 50 }))).toEqual({ right: 100, bottom: 150 });
    expect(sizes(measureTo(box, { x: 0, y: 0, w: 300, h: 300 }))).toEqual({ left: 100, right: 100, top: 100, bottom: 100 });
    expect(measureTo(box, { x: 150, y: 150, w: 100, h: 100 })).toEqual([]); // overlapping: nothing to measure
  });

  it("measures a selection in a frame in the frame's units and draws it on the canvas", () => {
    const layout = board({
      "f:1": { kind: "frame", x: 1000, y: 500, w: 400, h: 300 },
      "a:1": { parent: { id: "f:1" as ShapeId, pos: "V" }, x: 150, y: 100, w: 100, h: 100 },
      "a:2": { parent: { id: "f:1" as ShapeId, pos: "W" }, x: 20, y: 120, w: 50, h: 50 },
    });
    const got = need(measure(layout, ["a:1" as ShapeId], null));
    expect(sizes(got.spans)).toEqual({ left: 80, right: 150, top: 100, bottom: 100 });
    const left = need(got.guides.find((g) => g.gap === 80));
    expect(left).toMatchObject({ x1: 1070, x2: 1150 });
    expect(got.guides.filter((g) => g.even).length).toBe(2);
    // Pointing at the frame measures to all four of its edges; pointing at the sibling, to it alone.
    expect(sizes(need(measure(layout, ["a:1" as ShapeId], "f:1" as ShapeId)).spans)).toEqual({ left: 150, right: 150, top: 100, bottom: 100 });
    expect(sizes(need(measure(layout, ["a:1" as ShapeId], "a:2" as ShapeId)).spans)).toEqual({ left: 80 });
    // Pointing at the selection itself is the same as pointing at nothing.
    expect(sizes(need(measure(layout, ["a:1" as ShapeId], "a:1" as ShapeId)).spans)).toEqual(sizes(got.spans));
  });

  it("does not measure a selection spread over two frames, or nothing at all", () => {
    const layout = board({
      "f:1": { kind: "frame", w: 300, h: 300 },
      "a:1": { parent: { id: "f:1" as ShapeId, pos: "V" }, x: 10, y: 10, w: 20, h: 20 },
      "a:2": { x: 500, y: 0 },
    });
    expect(measure(layout, ["a:1" as ShapeId, "a:2" as ShapeId], null)).toBeNull();
    expect(measure(layout, [], null)).toBeNull();
  });

  it("rounds labels and turns the spaces into words", () => {
    const g = measureGuides([1, 0, 0, 1, 0, 0], [{ side: "left", from: 0, to: 12.4, at: 5, size: 12.4 }]);
    expect(g[0]).toMatchObject({ x1: 0, y1: 5, x2: 12.4, y2: 5, gap: 12 });
    expect(measureWords([
      { side: "left", from: 0, to: 24, at: 0, size: 24, even: true }, { side: "right", from: 0, to: 24, at: 0, size: 24, even: true },
      { side: "top", from: 0, to: 16, at: 0, size: 16 },
    ])).toBe("Left 24, right 24, centred across. Top 16.");
    expect(measureWords([])).toBe("Nothing to measure from here.");
  });

  it("paints a matching space in the ok colour, and the others in the accent", () => {
    const layout = board({ "a:1": {} });
    const pal: Palette = { ...FIXED_PALETTE, fills: { ...FIXED_PALETTE.fills, ok: { fill: "white", stroke: "green" } } };
    const r = recorder();
    draw(r.g, sceneOf(layout, { measure: [{ x1: 100, y1: 50, x2: 160, y2: 50, gap: 60, even: true }, { x1: 0, y1: 300, x2: 0, y2: 400, gap: 100 }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, pal);
    const strokes = r.calls.filter((c) => c.op === "=strokeStyle").map((c) => c.args[0]);
    expect(strokes).toContain("green");
    expect(strokes).toContain("blue");
    expect(r.calls.some((c) => c.op === "fillText" && c.args[0] === "60")).toBe(true);
    expect(r.calls.some((c) => c.op === "fillText" && c.args[0] === "100")).toBe(true);
  });
});
