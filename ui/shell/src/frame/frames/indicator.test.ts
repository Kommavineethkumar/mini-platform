import { describe, expect, it } from "vitest";
import { indicatorBox, scrollTarget } from "./indicator";

describe("indicatorBox", () => {
  it("places the mark in the box's content coordinates", () => {
    expect(indicatorBox({ left: 100, width: 400 }, { left: 160, width: 80 }, 0)).toEqual({ x: 60, w: 80 });
  });
  it("adds the box's scroll, so a scrolled strip still lines up", () => {
    expect(indicatorBox({ left: 100, width: 400 }, { left: 40, width: 80 }, 120)).toEqual({ x: 60, w: 80 });
  });
});

describe("scrollTarget", () => {
  it("leaves the box alone when the mark and its margin are in view", () => {
    expect(scrollTarget({ x: 60, w: 80 }, 0, 400, 24)).toBeNull();
  });
  it("scrolls back to show a mark left of the view, with the margin", () => {
    expect(scrollTarget({ x: 60, w: 80 }, 120, 400, 24)).toBe(36);
  });
  it("scrolls on to show a mark right of the view, with the margin", () => {
    expect(scrollTarget({ x: 500, w: 80 }, 0, 400, 24)).toBe(204);
  });
  it("never asks for a negative scroll", () => {
    expect(scrollTarget({ x: 10, w: 80 }, 50, 400, 24)).toBe(0);
  });
});
