// Shapes gliding to where Align, Distribute or Tidy put them, and a freshly drawn connector growing along its line:
// the pure arithmetic of both.
import { rect } from "./fixtures/boards";
import { describe, expect, it } from "vitest";
import { movedBy, movedOnly } from "../src/glideSignal";
import type { Doc, DocOp, ShapeId } from "../src/model";
import { GLIDE_MS, GROW_MS, glideOffset, growth, partLine } from "../src/motion";

describe("glideOffset", () => {
  it("starts the whole way back, eases to nothing, and is null once arrived", () => {
    expect(glideOffset(0, 100, -40)).toEqual({ dx: 100, dy: -40 });
    const mid = glideOffset(GLIDE_MS / 2, 100, -40)!;
    expect(mid.dx).toBeGreaterThan(0);
    expect(mid.dx).toBeLessThan(50); // eased out: more than half way there at half the time
    expect(mid.dy / mid.dx).toBeCloseTo(-0.4);
    expect(glideOffset(GLIDE_MS, 100, -40)).toBeNull();
    expect(glideOffset(GLIDE_MS * 3, 100, -40)).toBeNull();
  });

  it("a clock running backwards holds the start, and one that is not a number has arrived", () => {
    expect(glideOffset(-10, 8, 8)).toEqual({ dx: 8, dy: 8 });
    expect(glideOffset(Number.NaN, 8, 8)).toBeNull();
  });

  it("only ever gets closer", () => {
    let last = Infinity;
    for (let t = 0; t < GLIDE_MS; t += 10) {
      const o = glideOffset(t, 50, 0)!;
      expect(o.dx).toBeLessThanOrEqual(last);
      last = o.dx;
    }
  });
});

describe("growth", () => {
  it("grows from nothing to nearly all, then is null", () => {
    expect(growth(0)).toBe(0);
    const mid = growth(GROW_MS / 2)!;
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    expect(growth(GROW_MS)).toBeNull();
  });
});

describe("partLine", () => {
  const elbow = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  it("cuts a line at a share of its length, across corners", () => {
    expect(partLine(elbow, 0.25)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }]);
    expect(partLine(elbow, 0.75)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }]);
  });
  it("is the whole line at 1 or more, its start at 0, and never a repeated point", () => {
    expect(partLine(elbow, 1)).toEqual(elbow);
    expect(partLine(elbow, 2)).toEqual(elbow);
    expect(partLine(elbow, 0)).toEqual([{ x: 0, y: 0 }]);
    expect(partLine(elbow, 0.5)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });
  it("an empty line stays empty; a line of no length is its first point", () => {
    expect(partLine([], 0.5)).toEqual([]);
    expect(partLine([{ x: 3, y: 4 }, { x: 3, y: 4 }], 0.5)).toEqual([{ x: 3, y: 4 }]);
  });
});

describe("movedOnly", () => {
  const id = (n: number) => `a:${n}` as ShapeId;
  const doc = (...shapes: [number, ReturnType<typeof rect>][]): Doc => new Map(shapes.map(([n, s]) => [id(n), s]));

  it("takes the shapes that are somewhere else, or in another frame, at the same size", () => {
    const was = doc([1, rect()], [2, rect()], [3, rect()], [4, rect()]);
    const now = doc([1, rect({ x: 40 })], [2, rect({ parent: { id: id(9), pos: "V" } })], [3, rect({ x: 40, w: 7 })], [4, rect({ fill: "ok" })]);
    expect(movedOnly(was, now, [id(1), id(2), id(3), id(4)])).toEqual([id(1), id(2)]);
  });

  it("leaves out a shape that came or went", () => {
    expect(movedOnly(doc([1, rect()]), doc([2, rect({ x: 9 })]), [id(1), id(2)])).toEqual([]);
  });
});

describe("movedBy", () => {
  it("takes what a change only puts somewhere else, not what it makes, resizes, colours or takes away", () => {
    const id = (n: number) => `a:${n}` as ShapeId;
    const ops = [
      { op: "update", id: id(1), patch: { x: 4 } }, { op: "update", id: id(2), patch: { y: 9 } }, { op: "update", id: id(3), patch: { x: 1, w: 80 } },
      { op: "update", id: id(4), patch: { fill: "ok" } }, { op: "create", id: id(5), shape: rect() }, { op: "delete", id: id(6) },
    ] as DocOp[];
    expect(movedBy(ops)).toEqual([id(1), id(2)]);
  });
});
