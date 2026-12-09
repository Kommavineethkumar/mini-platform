// Fog (glassFog.ts): reading a backdrop, finding what is behind a patch of the window, and how much the floor may clear.
// liquidTokens.test.ts proves the floor fog sets keeps every ink at 4.5:1; this file covers the arithmetic around it.
import { describe, expect, it } from "vitest";
import { BACKDROP_MAX_CELLS, chromeRatio, FOG_MARGIN, foggedAlpha, hostileColour, hostility, parseBackdrop, regionTone, TEXT_MIN, withTint, type Backdrop } from "./glassFog";
import { floorAlpha, floorTint, TINT_FLOOR } from "./glassBridge";

/** A 4 × 2 picture, square cells: dark on the left half, bright on the right; the bottom right cell is white. */
const grid: Backdrop = { cols: 4, rows: 2, aspect: 2, hi: [0.1, 0.2, 0.7, 0.8, 0.1, 0.2, 0.8, 1], lo: [0, 0.1, 0.5, 0.6, 0, 0.1, 0.6, 0.9] };

describe("reading a backdrop", () => {
  it("takes a well-formed grid", () => {
    expect(parseBackdrop(grid)).toEqual(grid);
  });
  it("refuses anything off: sizes, lengths, values out of 0..1, lo above hi, too many cells", () => {
    expect(parseBackdrop(null)).toBeNull();
    expect(parseBackdrop({ ...grid, cols: 0 })).toBeNull();
    expect(parseBackdrop({ ...grid, rows: 1.5 })).toBeNull();
    expect(parseBackdrop({ ...grid, aspect: 0 })).toBeNull();
    expect(parseBackdrop({ ...grid, hi: grid.hi.slice(1) })).toBeNull();
    expect(parseBackdrop({ ...grid, hi: [...grid.hi.slice(1), 1.2] })).toBeNull();
    expect(parseBackdrop({ ...grid, lo: [0.5, ...grid.lo.slice(1)], hi: [0.4, ...grid.hi.slice(1)] })).toBeNull();
    const n = BACKDROP_MAX_CELLS + 1;
    expect(parseBackdrop({ cols: n, rows: 1, aspect: 1, hi: Array(n).fill(0), lo: Array(n).fill(0) })).toBeNull();
  });
});

describe("what is behind a patch of the window", () => {
  const win = { w: 400, h: 200 }; // the same shape as the picture: cells are 100 × 100
  it("takes the brightest and darkest channel of every cell the patch touches", () => {
    expect(regionTone(grid, { x: 0, y: 0, w: 60, h: 200 }, win)).toEqual({ hi: 0.1, lo: 0 }); // a sidebar over the dark edge
    expect(regionTone(grid, { x: 150, y: 0, w: 100, h: 40 }, win)).toEqual({ hi: 0.7, lo: 0.1 }); // a band across two cells
    expect(regionTone(grid, { x: 300, y: 100, w: 100, h: 100 }, win)).toEqual({ hi: 1, lo: 0.9 });
  });
  it("aspect-fills the picture: a tall window crops its sides", () => {
    // 200 × 200: the picture is 400 × 200 in window pixels, 100 cropped off each side, so x 0 is the second column.
    expect(regionTone(grid, { x: 0, y: 0, w: 10, h: 10 }, { w: 200, h: 200 })).toEqual({ hi: 0.2, lo: 0.1 });
  });
  it("is null off the window or for an empty window", () => {
    expect(regionTone(grid, { x: 500, y: 0, w: 10, h: 10 }, win)).toBeNull();
    expect(regionTone(grid, { x: 0, y: 0, w: 10, h: 10 }, { w: 0, h: 0 })).toBeNull();
  });
});

describe("how much the floor may clear", () => {
  it("counts nothing known as the worst wallpaper, and adds the margin", () => {
    expect(hostility(null, true)).toBe(1);
    expect(hostility({ hi: 0.3, lo: 0.1 }, true)).toBeCloseTo(0.3 + FOG_MARGIN);
    expect(hostility({ hi: 0.9, lo: 0.7 }, false)).toBeCloseTo(0.3 + FOG_MARGIN);
    expect(hostility({ hi: 1, lo: 0 }, true)).toBe(1);
  });
  it("keeps the tuned floor over the worst wallpaper, clears over a calm one, and never thickens past it", () => {
    const f = TINT_FLOOR.chrome.dark;
    expect(foggedAlpha(f, 1)).toBe(f);
    expect(foggedAlpha(f, 0.5)).toBeCloseTo(1 - (1 - f) / 0.5, 3);
    expect(foggedAlpha(f, 0.1)).toBe(0);
    for (let h = 0; h <= 1; h += 0.05) expect(foggedAlpha(f, h)).toBeLessThanOrEqual(f);
  });
  it("thickens again as a slideshow brings a brighter picture", () => {
    const at = (hi: number) => floorAlpha("chrome", { contrast: false, dark: true, clarity: 100, hostile: hostility({ hi, lo: 0 }, true) });
    expect(at(0.2)).toBeLessThan(at(0.6));
    expect(at(0.6)).toBeLessThan(at(1));
    expect(at(1)).toBe(TINT_FLOOR.chrome.dark);
  });
  it("does not fog under Increase Contrast", () => {
    const plain = floorAlpha("chrome", { contrast: true, dark: true, clarity: 100 });
    expect(floorAlpha("chrome", { contrast: true, dark: true, clarity: 100, hostile: 0.2 })).toBe(plain);
  });
  it("counts the person's tint under the floor: a Light tint brightens a dark wallpaper in the dark theme", () => {
    expect(withTint(0.2, null, true)).toBe(0.2);
    expect(withTint(0.2, [1, 1, 1, 0.5], true)).toBeCloseTo(0.6);
    expect(withTint(0.2, [0, 0, 0, 0.5], true)).toBeCloseTo(0.1);
    expect(withTint(0.2, [0, 0, 0, 0.5], false)).toBeCloseTo(0.6);
  });
});

describe("the meter", () => {
  for (const dark of [true, false]) {
    it(`reads at least ${TEXT_MIN}:1 over the worst wallpaper and more over a calm one (${dark ? "dark" : "light"} theme)`, () => {
      const worst = floorTint(null, "chrome", { contrast: false, dark, clarity: 100 });
      expect(chromeRatio(worst, 1, dark)).toBeGreaterThanOrEqual(TEXT_MIN);
      expect(chromeRatio(worst, 0.3, dark)).toBeGreaterThan(chromeRatio(worst, 1, dark));
      expect(hostileColour(1, dark)).toEqual(dark ? [1, 1, 1] : [0, 0, 0]);
    });
  }
});
