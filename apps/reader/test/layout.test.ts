import { describe, expect, it } from "vitest";
import { anchorAt, layoutPages, pageAt, rowsOf, scrollTopFor, sizeOf, type LayoutInput } from "../src/view/layout";

const base: LayoutInput = { pages: 2, sizes: new Map([[1, { w: 612, h: 792 }], [2, { w: 792, h: 612 }]]), rotation: 0, fit: "width", zoom: 1,
  scroll: "vertical", spread: "none", pane: { w: 824, h: 600 }, current: 1 };

describe("layoutPages", () => {
  it("fits each page to the pane when sizes are mixed", () => {
    const { boxes } = layoutPages(base);
    expect(boxes.map((b) => b.w)).toEqual([800, 800]);
    expect(boxes[0].h).toBeCloseTo(1035.3, 1);
    expect(boxes[1].h).toBeCloseTo(618.2, 1);
    expect(boxes[1].y).toBeCloseTo(12 + 1035.3 + 12, 1);
  });
  it("rotation swaps the page", () => expect(layoutPages({ ...base, rotation: 90 }).boxes[0].h).toBeCloseTo(618.2, 1));
  it("actual size is 96/72 px per point", () => expect(layoutPages({ ...base, fit: "actual" }).boxes[0].w).toBeCloseTo(816, 1));
  it("fit page limits by height", () => {
    const b = layoutPages({ ...base, fit: "page" }).boxes[0];
    expect(b.h).toBeCloseTo(576, 1);
    expect(b.w).toBeCloseTo(445.1, 1);
  });
  it("zoom multiplies and widens the extent", () => {
    const l = layoutPages({ ...base, zoom: 2 });
    expect(l.boxes[0].w).toBe(1600);
    expect(l.width).toBe(1624);
  });
  it("caps width at MAX_FIT and centres", () => {
    const b = layoutPages({ ...base, pane: { w: 2000, h: 600 } }).boxes[0];
    expect(b.w).toBe(1100);
    expect(b.x).toBe(450);
  });
  it("never returns NaN for an empty pane", () => {
    for (const fit of ["width", "page", "actual"] as const) {
      const l = layoutPages({ ...base, fit, pane: { w: 0, h: 0 } });
      for (const b of l.boxes) {
        for (const v of [b.x, b.y, b.w, b.h, b.scale]) expect(Number.isFinite(v)).toBe(true);
        expect(b.scale).toBeGreaterThan(0);
      }
      expect(Number.isFinite(l.width) && Number.isFinite(l.height)).toBe(true);
    }
    expect(layoutPages({ ...base, pane: { w: 0, h: 0 } }).boxes[0].w).toBe(240);
  });
  it("two-up splits the pane", () => {
    const s = new Map([[1, { w: 612, h: 792 }]]);
    const b = layoutPages({ ...base, pages: 3, sizes: s, spread: "two", pane: { w: 1236, h: 600 } }).boxes;
    expect(b[0].w).toBe(600);
    expect(b[1].x).toBe(12 + 600 + 12);
    expect(b[2].x).toBe(12);
  });
  it("cover puts page 1 in the right slot and a lone last page in the left", () => {
    const s = new Map([[1, { w: 612, h: 792 }]]);
    const b = layoutPages({ ...base, pages: 4, sizes: s, spread: "cover", pane: { w: 1236, h: 600 } }).boxes;
    expect(b.map((x) => x.row)).toEqual([0, 1, 1, 2]);
    expect(b[0].x).toBe(12 + 600 + 12);
    expect(b[1].x).toBe(12);
    expect(b[2].x).toBe(12 + 600 + 12);
    expect(b[3].x).toBe(12);
  });
  it("one-page mode lays out only the current row", () => {
    const l = layoutPages({ ...base, scroll: "page", current: 2 });
    expect(l.boxes.map((b) => b.page)).toEqual([2]);
    expect(l.height).toBeGreaterThanOrEqual(600);
  });
  it("horizontal mode runs rows left to right, centred vertically", () => {
    const l = layoutPages({ ...base, scroll: "horizontal", fit: "actual" });
    const [a, b] = l.boxes;
    expect(a.x).toBe(12);
    expect(b.x).toBeCloseTo(12 + a.w + 12, 5);
    expect(l.height).toBeCloseTo(a.h + 24, 5);
    expect(b.y).toBeCloseTo((l.height - b.h) / 2, 5);
    expect(l.width).toBeCloseTo(b.x + b.w + 12, 5);
  });
  it("empty documents give an empty finite layout", () => {
    expect(rowsOf(0, "two")).toEqual([]);
    const l = layoutPages({ ...base, pages: 0 });
    expect(l.boxes).toEqual([]);
    expect(Number.isFinite(l.width) && Number.isFinite(l.height)).toBe(true);
    expect(anchorAt(l, 100)).toEqual({ page: 1, fy: 0 });
    expect(scrollTopFor(l, { page: 1, fy: 0 })).toBe(0);
    expect(pageAt(l, 0, 0, base.pane)).toBe(1);
  });
});

describe("sizeOf / rowsOf", () => {
  it("unknown pages borrow the nearest known size", () => expect(sizeOf(new Map([[1, { w: 100, h: 200 }]]), 7)).toEqual({ w: 100, h: 200 }));
  it("ties go to the lower page; no sizes gives the default", () => {
    expect(sizeOf(new Map([[1, { w: 1, h: 1 }], [3, { w: 3, h: 3 }]]), 2)).toEqual({ w: 1, h: 1 });
    expect(sizeOf(new Map(), 4)).toEqual({ w: 612, h: 792 });
  });
  it("rows", () => {
    expect(rowsOf(3, "none")).toEqual([[1], [2], [3]]);
    expect(rowsOf(3, "two")).toEqual([[1, 2], [3]]);
    expect(rowsOf(4, "cover")).toEqual([[1], [2, 3], [4]]);
  });
});

describe("anchors", () => {
  it("anchor survives a size correction", () => {
    const l1 = layoutPages(base);
    const a = anchorAt(l1, l1.boxes[1].y + l1.boxes[1].h / 2);
    expect(a.page).toBe(2);
    expect(a.fy).toBeCloseTo(0.5, 2);
    const l2 = layoutPages({ ...base, sizes: new Map([[1, { w: 612, h: 1584 }], [2, { w: 792, h: 612 }]]) });
    expect(scrollTopFor(l2, a)).toBeCloseTo(l2.boxes[1].y + l2.boxes[1].h / 2, 1);
  });
  it("past the end anchors the last page at its bottom", () => {
    const l = layoutPages(base);
    expect(anchorAt(l, l.height + 500)).toEqual({ page: 2, fy: 1 });
  });
  it("scrollTopFor is 0 for a page without a box", () => expect(scrollTopFor(layoutPages(base), { page: 9, fy: 0.5 })).toBe(0));
});

describe("unequal rows and edge cases", () => {
  // page 1 landscape (short), page 2 portrait (tall): each gets 600px of a 1236px pane
  const mixed: LayoutInput = { ...base, pages: 2, spread: "two", pane: { w: 1236, h: 600 },
    sizes: new Map([[1, { w: 792, h: 612 }], [2, { w: 612, h: 792 }]]) };

  it("anchors on the row's first page even when only the taller partner is still below scrollTop", () => {
    const l = layoutPages(mixed);
    const [a, b] = l.boxes;
    expect(a.h).toBeLessThan(b.h);
    const t = a.y + a.h + 8; // past the short page's bottom, inside the row
    expect(t).toBeLessThan(b.y + b.h);
    expect(anchorAt(l, t).page).toBe(1);
    const inside = a.y + a.h / 2;
    expect(Math.abs(scrollTopFor(l, anchorAt(l, inside)) - inside)).toBeLessThan(1);
  });
  it("centres the shorter page vertically in its row", () => {
    const [a, b] = layoutPages(mixed).boxes;
    expect(a.y).toBeCloseTo(b.y + (b.h - a.h) / 2, 5);
  });
  it("fit page on a short pane limits height by MIN_FIT", () => {
    const b = layoutPages({ ...base, fit: "page", pane: { w: 824, h: 100 } }).boxes[0];
    expect(b.h).toBeCloseTo(240, 5);
  });
  it("one-page mode clamps current to the first and last row", () => {
    const four = { ...base, pages: 4, scroll: "page" } as const;
    expect(layoutPages({ ...four, current: 0 }).boxes.map((b) => b.page)).toEqual([1]);
    expect(layoutPages({ ...four, current: 9 }).boxes.map((b) => b.page)).toEqual([4]);
  });
  it("vertical height is the last row's bottom plus PAD", () => {
    const l = layoutPages(base);
    const last = l.boxes[l.boxes.length - 1];
    expect(l.height).toBeCloseTo(last.y + last.h + 12, 5);
  });
  it("a lone last page is as wide as a page in a full row", () => {
    const sizes = new Map([[1, { w: 612, h: 792 }]]);
    const b = layoutPages({ ...base, pages: 3, sizes, spread: "two", pane: { w: 1236, h: 600 } }).boxes;
    expect(b[2].w).toBe(b[0].w);
  });
});

describe("pageAt", () => {
  it("returns the page under the pane centre, or the nearest box", () => {
    const l = layoutPages(base);
    const pane = { w: 824, h: 600 };
    expect(pageAt(l, 0, 0, pane)).toBe(1);
    expect(pageAt(l, l.boxes[1].y - 300 + 100, 0, pane)).toBe(2);
    // centre in the gap between boxes → nearest box
    const gapCentre = l.boxes[0].y + l.boxes[0].h + 2;
    expect(pageAt(l, gapCentre - 300, 0, pane)).toBe(1);
  });
});
