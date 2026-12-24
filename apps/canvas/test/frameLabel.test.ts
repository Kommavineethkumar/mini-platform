// A frame's name to press and to type (frameLabel.ts): the strip it is pressed in, the line it is kept as, and its field.
import { describe, expect, it } from "vitest";
import { FRAME_NAME_MAX, frameNameAt, frameNameField, frameNameOf } from "../src/frameLabel";
import type { Doc, Shape, ShapeId } from "../src/model";
import { Layout, hitTest } from "../src/spatial";
import { rect } from "./fixtures/boards";

const F = "a:1" as ShapeId, G = "a:2" as ShapeId, OVER = "a:3" as ShapeId;
/** 8 units a letter at the board's 16-unit text: 6 at a name's 12. */
const width = (t: string) => t.length * 8;
const board = (...shapes: [ShapeId, Shape][]) => new Layout(new Map(shapes) as Doc);
const frame = (o: Parameters<typeof rect>[0] = {}) => rect({ kind: "frame", x: 100, y: 100, w: 300, h: 200, text: "Plan", ...o });

describe("pressing a frame's name", () => {
  it("is the frame's from the first letter to the last, above its top edge", () => {
    const layout = board([F, frame()]);
    // "Plan" is 24 wide on the board at 100%.
    expect(frameNameAt(layout, { x: 101, y: 90 }, 1, width)).toBe(F);
    expect(frameNameAt(layout, { x: 123, y: 99 }, 1, width)).toBe(F);
    expect(frameNameAt(layout, { x: 130, y: 90 }, 1, width)).toBeNull();
    expect(frameNameAt(layout, { x: 95, y: 90 }, 1, width)).toBeNull();
    expect(frameNameAt(layout, { x: 110, y: 70 }, 1, width)).toBeNull();
    // Inside the frame it is the frame itself that is pressed, not its name.
    expect(frameNameAt(layout, { x: 110, y: 110 }, 1, width)).toBeNull();
    expect(hitTest(layout, 110, 90, 3)).toBeNull();
  });

  it("keeps its size on screen: twice the room on the board at 50%, none where names are not drawn", () => {
    const layout = board([F, frame()]);
    expect(frameNameAt(layout, { x: 145, y: 65 }, 0.5, width)).toBe(F);
    expect(frameNameAt(layout, { x: 101, y: 90 }, 0.1, width)).toBeNull();
  });

  it("answers for an unnamed frame too, and stops where a narrow frame ends", () => {
    expect(frameNameAt(board([F, frame({ text: undefined })]), { x: 128, y: 90 }, 1, width)).toBe(F);
    expect(frameNameAt(board([F, frame({ text: "A name much longer than its frame", w: 40 })]), { x: 150, y: 90 }, 1, width)).toBeNull();
  });

  it("is the frontmost frame's where two names meet, and turns with a turned frame", () => {
    const two = board([F, frame({ parent: { id: "root", pos: "A" } })], [G, frame({ parent: { id: "root", pos: "B" } })], [OVER, rect({ x: 900 })]);
    expect(frameNameAt(two, { x: 105, y: 90 }, 1, width)).toBe(G);
    // A quarter turn puts the frame's top edge on its right: x 350, from y 50 down.
    const turned = board([F, frame({ rot: Math.PI / 2 })]);
    expect(frameNameAt(turned, { x: 360, y: 60 }, 1, width)).toBe(F);
    expect(frameNameAt(turned, { x: 105, y: 90 }, 1, width)).toBeNull();
  });
});

describe("typing a frame's name", () => {
  it("keeps one line with no spare spaces", () => {
    expect(frameNameOf("  Next\n steps  ")).toBe("Next steps");
    expect(frameNameOf(" \n ")).toBe("");
    expect(frameNameOf("x".repeat(500))).toHaveLength(FRAME_NAME_MAX);
  });

  it("puts the field above the corner, wide enough to type in, and inside the stage when the corner is not", () => {
    expect(frameNameField({ x: 100, y: 100, w: 50, h: 50 }, { x: 0, y: 0, zoom: 1 })).toEqual({ left: 100, top: 80, width: 160, height: 16, fontSize: 12 });
    expect(frameNameField({ x: 100, y: 100, w: 900, h: 50 }, { x: 0, y: 0, zoom: 2 })).toMatchObject({ left: 200, top: 180, width: 360, fontSize: 12 });
    expect(frameNameField({ x: 0, y: 0, w: 300, h: 50 }, { x: 40, y: 40, zoom: 1 })).toMatchObject({ left: 4, top: 4 });
  });
});
