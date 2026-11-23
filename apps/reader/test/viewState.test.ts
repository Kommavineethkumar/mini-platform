import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, NARROW_PX } from "../src/core";
import { rotated, viewOf } from "../src/view/viewState";

describe("viewOf", () => {
  it("presenting overrides the view", () =>
    expect(viewOf({ ...DEFAULT_PREFS, spread: "two", zoom: 2 }, { page: 3, pages: 9, rotation: 90 }, { w: 900, h: 600 }, true))
      .toMatchObject({ fit: "page", zoom: 1, scroll: "page", spread: "none", tool: "select", rotation: 90, presenting: true }));
  it("spreads switch off in narrow panes", () =>
    expect(viewOf({ ...DEFAULT_PREFS, spread: "two" }, { page: 1, pages: 2, rotation: 0 }, { w: 639, h: 600 }, false).spread).toBe("none"));
  it("a pane exactly NARROW_PX wide keeps the spread", () =>
    expect(viewOf({ ...DEFAULT_PREFS, spread: "two" }, { page: 1, pages: 2, rotation: 0 }, { w: NARROW_PX, h: 600 }, false).spread).toBe("two"));
  it("presenting in a narrow pane keeps the overrides", () =>
    expect(viewOf({ ...DEFAULT_PREFS, spread: "two", zoom: 2, tool: "hand" }, { page: 1, pages: 2, rotation: 0 }, { w: 500, h: 600 }, true))
      .toMatchObject({ fit: "page", zoom: 1, scroll: "page", spread: "none", tool: "select", presenting: true }));
  it("copies prefs and document fields otherwise", () =>
    expect(viewOf({ ...DEFAULT_PREFS, spread: "cover", zoom: 1.5, tool: "hand" }, { page: 3, pages: 9, rotation: 180 }, { w: 900, h: 600 }, false))
      .toEqual({ page: 3, pages: 9, fit: "width", zoom: 1.5, rotation: 180, scroll: "vertical", spread: "cover", tool: "hand", presenting: false }));
});

describe("rotated", () => {
  it("wraps", () => {
    expect(rotated(270, 1)).toBe(0);
    expect(rotated(0, -1)).toBe(270);
    expect(rotated(90, 1)).toBe(180);
  });
});
