import { describe, expect, it } from "vitest";
import { markPlacement, scrollTarget } from "./indicator";

const box = { left: 100, top: 50, width: 400, height: 300 };
const items = [
  { key: "a", rect: { left: 160, top: 70, width: 80, height: 30 } },
  { key: "b", rect: { left: 240, top: 100, width: 120, height: 40 } },
];

describe("markPlacement on the x axis", () => {
  it("places the mark under the current item, in the box's content coordinates", () => {
    expect(markPlacement(box, items, "a", 0)).toEqual({ pos: 60, size: 80 });
    expect(markPlacement(box, items, "b", 0, "x")).toEqual({ pos: 140, size: 120 });
  });
  it("adds the box's scroll, so a scrolled strip still lines up", () => {
    expect(markPlacement(box, [{ key: "a", rect: { left: 40, top: 70, width: 80, height: 30 } }], "a", 120)).toEqual({ pos: 60, size: 80 });
  });
});

describe("markPlacement on the y axis", () => {
  it("reads top and height instead of left and width", () => {
    expect(markPlacement(box, items, "a", 0, "y")).toEqual({ pos: 20, size: 30 });
    expect(markPlacement(box, items, "b", 0, "y")).toEqual({ pos: 50, size: 40 });
  });
  it("adds the box's vertical scroll", () => {
    expect(markPlacement(box, items, "b", 200, "y")).toEqual({ pos: 250, size: 40 });
  });
});

describe("markPlacement with nothing to mark", () => {
  it("hides the mark for an empty list", () => {
    expect(markPlacement(box, [], "a", 0)).toBeNull();
    expect(markPlacement(box, [], "a", 0, "y")).toBeNull();
  });
  it("hides the mark when the current key is no longer in the list", () => {
    expect(markPlacement(box, items, "gone", 0)).toBeNull();
  });
  it("hides the mark when there is no current key", () => {
    expect(markPlacement(box, items, null, 0)).toBeNull();
  });
});

describe("scrollTarget", () => {
  it("leaves the box alone when the mark and its margin are in view", () => {
    expect(scrollTarget({ pos: 60, size: 80 }, 0, 400, 24)).toBeNull();
  });
  it("scrolls back to show a mark before the view, with the margin", () => {
    expect(scrollTarget({ pos: 60, size: 80 }, 120, 400, 24)).toBe(36);
  });
  it("scrolls on to show a mark past the view, with the margin", () => {
    expect(scrollTarget({ pos: 500, size: 80 }, 0, 400, 24)).toBe(204);
  });
  it("never asks for a negative scroll", () => {
    expect(scrollTarget({ pos: 10, size: 80 }, 50, 400, 24)).toBe(0);
  });
});
