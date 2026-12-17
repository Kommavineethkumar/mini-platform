// Follow along (Labs): the rules for sharing my view and riding along with a teammate's.
import { describe, expect, it } from "vitest";
import { followLab, followTarget, liveView, sameView, stopsFollowing, viewOf } from "../src/follow";

const limits = { min: 0.1, max: 8 };

describe("the Follow along switch", () => {
  it("is on only for an explicit true", () => {
    expect(followLab({ labsFollow: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsFollow: 1 }]) expect(followLab(s)).toBe(false);
  });
});

describe("my view as it travels", () => {
  it("is the board point in the middle of the stage and the zoom", () => {
    expect(viewOf({ x: 100, y: 50, zoom: 2 }, 800, 600)).toEqual({ cx: 300, cy: 200, zoom: 2 });
  });
  it("is nothing for a stage with no size or a broken view", () => {
    expect(viewOf({ x: 0, y: 0, zoom: 1 }, 0, 600)).toBeNull();
    expect(viewOf({ x: Number.NaN, y: 0, zoom: 1 }, 800, 600)).toBeNull();
    expect(viewOf({ x: 0, y: 0, zoom: 0 }, 800, 600)).toBeNull();
  });
  it("counts a sub-pixel change as the same view", () => {
    const a = viewOf({ x: 0, y: 0, zoom: 1 }, 800, 600);
    expect(sameView(a, viewOf({ x: 0.2, y: 0.1, zoom: 1 }, 800, 600))).toBe(true);
    expect(sameView(a, viewOf({ x: 3, y: 0, zoom: 1 }, 800, 600))).toBe(false);
    expect(sameView(a, viewOf({ x: 0, y: 0, zoom: 1.5 }, 800, 600))).toBe(false);
    expect(sameView(null, null)).toBe(true);
    expect(sameView(a, null)).toBe(false);
  });
});

describe("a teammate's shared view", () => {
  it("is read only when it is sound", () => {
    expect(liveView({ live: { view: { cx: 1, cy: 2, zoom: 1.5 } } })).toEqual({ cx: 1, cy: 2, zoom: 1.5 });
    for (const view of [null, "x", { cx: 1, cy: 2 }, { cx: 1, cy: 2, zoom: 0 }, { cx: Number.POSITIVE_INFINITY, cy: 2, zoom: 1 }]) {
      expect(liveView({ live: { view } })).toBeNull();
    }
    expect(liveView({})).toBeNull();
  });
});

describe("where to look to follow someone", () => {
  const mine = { x: 0, y: 0, zoom: 1 };
  it("takes their view and zoom when they share one, within my zoom limits", () => {
    expect(followTarget({ live: { view: { cx: 500, cy: 400, zoom: 2 } } }, mine, 800, 600, limits))
      .toEqual({ view: { x: 300, y: 250, zoom: 2 }, by: "view" });
    expect(followTarget({ live: { view: { cx: 0, cy: 0, zoom: 40 } } }, mine, 800, 600, limits)?.view.zoom).toBe(8);
  });
  it("falls back to their pointer at my zoom", () => {
    expect(followTarget({ cursor: { x: 1000, y: 1000 } }, { x: 0, y: 0, zoom: 0.5 }, 800, 600, limits))
      .toEqual({ view: { x: 200, y: 400, zoom: 0.5 }, by: "pointer" });
  });
  it("is nothing with neither, or no stage", () => {
    expect(followTarget({}, mine, 800, 600, limits)).toBeNull();
    expect(followTarget({ cursor: { x: 1, y: 1 } }, mine, 0, 600, limits)).toBeNull();
  });
});

describe("what takes me off the ride", () => {
  it("is any key but a modifier or Tab", () => {
    for (const key of ["ArrowLeft", "+", "Escape", "a"]) expect(stopsFollowing({ key })).toBe(true);
    for (const key of ["Shift", "Meta", "Tab"]) expect(stopsFollowing({ key })).toBe(false);
  });
});
