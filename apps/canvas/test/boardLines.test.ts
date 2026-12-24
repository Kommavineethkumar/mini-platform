// The board's small drawing sums: where an arrow's line stops, where a snap guide is broken, how much of a name fits.
import { describe, expect, it } from "vitest";
import { isGivenName } from "../src/boards";
import { guideParts, nameWithin, shaftOf } from "../src/render";

describe("an arrow's line", () => {
  it("stops inside the arrowhead, and runs to the end without one", () => {
    const line = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }];
    expect(shaftOf(line, false, true)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 33 }]);
    expect(shaftOf(line, true, false)[0]).toEqual({ x: 7, y: 0 });
    expect(shaftOf(line, false, false)).toEqual(line);
  });
  it("never runs backwards on a line shorter than its head", () => {
    expect(shaftOf([{ x: 0, y: 0 }, { x: 4, y: 0 }], false, true)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  });
});

describe("a snap guide", () => {
  const boxes = [{ x: 20, y: 0, w: 30, h: 40 }, { x: 70, y: 20, w: 20, h: 40 }];
  it("is broken where it would strike out a shape's words", () => {
    expect(guideParts({ x1: 0, y1: 25, x2: 100, y2: 25 }, boxes, 2)).toEqual([[0, 25, 20, 25], [50, 25, 70, 25], [90, 25, 100, 25]]);
    expect(guideParts({ x1: 35, y1: -10, x2: 35, y2: 60 }, boxes, 2)).toEqual([[35, -10, 35, 0], [35, 40, 35, 60]]);
  });
  it("runs whole along an edge", () => {
    expect(guideParts({ x1: 0, y1: 20, x2: 100, y2: 20 }, boxes.slice(1), 2)).toEqual([[0, 20, 100, 20]]);
  });
});

it("cuts a frame's name at its frame's width, and leaves one that fits", () => {
  const six = (t: string) => t.length * 6;
  expect(nameWithin("Went well", 60, six)).toBe("Went well");
  expect(nameWithin("Things that went well", 60, six)).toBe("Things th…");
});

it("knows a name Canvas gave from one the person wrote", () => {
  expect([isGivenName("Board 2"), isGivenName("Board 2 plans"), isGivenName("Launch")]).toEqual([true, false, false]);
});
