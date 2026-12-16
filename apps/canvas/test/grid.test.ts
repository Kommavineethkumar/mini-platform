// The board's dot grid: its spacing halves and doubles with the zoom so the dots never crowd or vanish, it fades out
// when zoomed far out, it draws only what shows, and only the live board asks for it (pictures and exports do not).
import { describe, expect, it } from "vitest";
import { draw, gridSpacing, GRID_BASE, GRID_FADE, GRID_MAX_DOTS, GRID_MIN_PX } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const ZOOMS = [0.05, 0.1, 0.13, 0.2, 0.25, 0.33, 0.4, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 16, 32];

describe("grid spacing", () => {
  it("keeps the dots between the minimum and twice it apart on screen at every zoom", () => {
    for (const z of ZOOMS) {
      const { step } = gridSpacing(z), px = step * z;
      expect(px).toBeGreaterThanOrEqual(GRID_MIN_PX);
      expect(px).toBeLessThan(GRID_MIN_PX * 2);
      // Always a power of two times the base, so the coarser grid's dots are a subset of the finer one's.
      expect(Number.isInteger(Math.log2(step / GRID_BASE))).toBe(true);
    }
  });

  it("is the base spacing in full at 100 %, and doubles or halves with the zoom", () => {
    const one = gridSpacing(1);
    expect(one.step * 2).toBe(GRID_BASE);
    expect(one.alpha).toBe(1);
    expect(gridSpacing(0.5).step).toBe(one.step * 2);
    expect(gridSpacing(2).step).toBe(one.step / 2);
    expect(gridSpacing(0.25).step).toBe(one.step * 4);
  });

  it("fades the in-between dots in as they spread, so a step change is not a jump", () => {
    // Just past a doubling the in-between dots are barely there; just before the next they are nearly full.
    expect(gridSpacing(1).fade).toBe(0);
    expect(gridSpacing(1.9).fade).toBeGreaterThan(0.85);
    expect(gridSpacing(1.9).fade).toBeLessThan(1);
    for (const z of ZOOMS) { const f = gridSpacing(z).fade; expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(1); }
  });

  it("fades the whole grid out when zoomed far out, and draws none for a zoom that is not a number", () => {
    expect(gridSpacing(GRID_FADE.full).alpha).toBe(1);
    expect(gridSpacing(GRID_FADE.gone).alpha).toBe(0);
    const mid = gridSpacing((GRID_FADE.full + GRID_FADE.gone) / 2).alpha;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    for (const z of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(gridSpacing(z).alpha).toBe(0);
  });
});

describe("drawing the grid", () => {
  const size = { w: 800, h: 600, dpr: 1 };
  const dots = (grid: boolean | undefined, zoom = 1, s = size) => {
    const { g, calls } = recorder();
    draw(g, sceneOf(new Layout(), grid === undefined ? {} : { grid }), { x: 0, y: 0, zoom }, s, FIXED_PALETTE);
    return calls.filter((c) => c.op === "arc").length;
  };

  it("is drawn only when the scene asks for it", () => {
    expect(dots(undefined)).toBe(0);
    expect(dots(false)).toBe(0);
    expect(dots(true)).toBeGreaterThan(0);
  });

  it("draws only the dots that show, never more than the cap, and none when zoomed far out", () => {
    // At 100 % with the in-between dots faded out: one dot every 24 px across 800 × 600.
    expect(dots(true, 1)).toBe(Math.ceil(800 / GRID_BASE) * Math.ceil(600 / GRID_BASE));
    // A wide monitor still gets its grid; a wall of a screen is capped.
    expect(dots(true, 1, { w: 2560, h: 1440, dpr: 1 })).toBeGreaterThan(0);
    expect(dots(true, 1.9, { w: 2560, h: 1440, dpr: 1 })).toBeLessThanOrEqual(GRID_MAX_DOTS);
    expect(dots(true, 1, { w: 15360, h: 8640, dpr: 1 })).toBeLessThanOrEqual(GRID_MAX_DOTS);
    expect(dots(true, GRID_FADE.gone)).toBe(0);
  });
});
