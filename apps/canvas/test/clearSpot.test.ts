// What is pasted never lands on top of what stands there already (clearSpot.ts).
import { describe, expect, it } from "vitest";
import { CLEAR_GAP, clearSpot } from "../src/clearSpot";
import type { Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { rect } from "./fixtures/boards";

const board = (entries: [string, Shape][]) => new Layout(new Map(entries as [ShapeId, Shape][]) as Doc);
const size = { w: 200, h: 100 };

describe("a free place to paste", () => {
  it("keeps the place asked for when it is free, on an empty board too", () => {
    expect(clearSpot(board([]), { x: 5, y: 5 }, size)).toEqual({ x: 5, y: 5 });
    expect(clearSpot(board([["a:1", rect({ x: 1000, y: 0, w: 100, h: 100 })]]), { x: 5, y: 5 }, size)).toEqual({ x: 5, y: 5 });
  });
  it("goes to the nearest free side of what is in the way, past everything on that side", () => {
    const one = board([["a:1", rect({ x: 0, y: 0, w: 400, h: 100 })]]);
    expect(clearSpot(one, { x: 200, y: 60 }, size)).toEqual({ x: 200, y: 100 + CLEAR_GAP + 50 });
    const two = board([["a:1", rect({ x: 0, y: 0, w: 400, h: 100 })], ["a:2", rect({ x: 0, y: 160, w: 400, h: 400 })]]);
    expect(clearSpot(two, { x: 200, y: 60 }, size)).toEqual({ x: 200, y: -CLEAR_GAP - 50 });
  });
  it("leaves what is put inside a frame where it was put", () => {
    const b = board([["f:1", rect({ kind: "frame", x: 0, y: 0, w: 800, h: 800 })]]);
    expect(clearSpot(b, { x: 400, y: 400 }, size)).toEqual({ x: 400, y: 400 });
  });
});
