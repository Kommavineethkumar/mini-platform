// The shape a line's end would join when let go is marked with a full line in its own outline, turned with it.
import { expect, it } from "vitest";
import type { BoxShape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const A = "a:1" as ShapeId;
const paint = (shape: Partial<BoxShape>, over: ShapeId | null) => {
  const r = recorder();
  draw(r.g, sceneOf(new Layout(new Map([[A, rect(shape)]])), { link: { path: null, over } }), { x: -200, y: -200, zoom: 2 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
  return r.calls;
};

it("draws one more outline of the shape itself, three screen pixels thick and not dashed", () => {
  for (const shape of [{ kind: "ellipse" as const }, { kind: "diamond" as const, rot: 0.5 }]) {
    const plain = paint(shape, null), marked = paint(shape, A);
    const strokes = (calls: typeof plain) => calls.filter((c) => c.op === "stroke").length;
    expect(strokes(marked)).toBe(strokes(plain) + 1);
    expect(marked.some((c) => c.op === "=lineWidth" && c.args[0] === 1.5)).toBe(true);
    expect(marked.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(false);
  }
});

it("marks nothing over the empty board", () => {
  expect(paint({}, null)).toEqual(paint({}, "gone:1" as ShapeId));
});
