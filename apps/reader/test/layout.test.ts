import { describe, expect, it } from "vitest";
import {
  anchorAt, centrePage, layoutPages, nearPages, reportedPage, rowsOf, sameShown, scrollTopFor, shownAt, sizeOf, stepPage, type Layout, type LayoutInput,
} from "../src/view/layout";
import { DEFAULT_PREFS, NARROW_PX } from "../src/core";
import { viewOf } from "../src/view/viewState";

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
    expect(centrePage(l, 0, 0, base.pane)).toBe(1);
    expect(reportedPage(l, 0, 0, base.pane, 3)).toBe(1);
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

describe("stepPage", () => {
  it("one-page mode with two-page spreads steps to the first page of the neighbouring row", () => {
    expect(rowsOf(10, "two")).toEqual([[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]]);
    expect(stepPage(1, 1, 10, "page", "two")).toBe(3);
    expect(stepPage(2, 1, 10, "page", "two")).toBe(3);
    expect(stepPage(3, -1, 10, "page", "two")).toBe(1);
    expect(stepPage(4, -1, 10, "page", "two")).toBe(1);
  });
  it("one-page mode at the first or last row returns the page it was given", () => {
    expect(stepPage(9, 1, 10, "page", "two")).toBe(9);
    expect(stepPage(10, 1, 10, "page", "two")).toBe(10);
    expect(stepPage(2, -1, 10, "page", "two")).toBe(2);
  });
  it("one-page mode with the cover alone", () => {
    expect(rowsOf(10, "cover")).toEqual([[1], [2, 3], [4, 5], [6, 7], [8, 9], [10]]);
    expect(stepPage(1, 1, 10, "page", "cover")).toBe(2);
    expect(stepPage(2, 1, 10, "page", "cover")).toBe(4);
    expect(stepPage(3, 1, 10, "page", "cover")).toBe(4);
    expect(stepPage(4, -1, 10, "page", "cover")).toBe(2);
    expect(stepPage(2, -1, 10, "page", "cover")).toBe(1);
    // The ends: the lone last page and the lone cover stay put going outwards; back from the last row is the row before.
    expect(stepPage(10, 1, 10, "page", "cover")).toBe(10);
    expect(stepPage(10, -1, 10, "page", "cover")).toBe(8);
    expect(stepPage(1, -1, 10, "page", "cover")).toBe(1);
  });
  it("steps by the rows on screen: the effective view's spread, not the saved one", () => {
    // What App's `stepTo` hands `stepPage`: `viewOf` on the live prefs, the session and the pane width, as the page view
    // is given. A pane under NARROW_PX shows one page a row, so "Two pages" saved steps 1 -> 2, not 1 -> 3.
    const saved = { ...DEFAULT_PREFS, scroll: "page", spread: "two" } as const;
    const doc = { page: 1, pages: 10, rotation: 0 } as const;
    const narrow = viewOf(saved, doc, { w: NARROW_PX - 1, h: 800 }, false);
    expect(stepPage(narrow.page, 1, narrow.pages, narrow.scroll, narrow.spread)).toBe(2);
    const wide = viewOf(saved, doc, { w: NARROW_PX, h: 800 }, false);
    expect(stepPage(wide.page, 1, wide.pages, wide.scroll, wide.spread)).toBe(3);
    // Presenting shows one page a row in one-page mode, whatever was saved.
    const presenting = viewOf({ ...saved, scroll: "vertical" }, doc, { w: 1200, h: 800 }, true);
    expect(stepPage(presenting.page, 1, presenting.pages, presenting.scroll, presenting.spread)).toBe(2);
    // The reading view steps one page whatever is saved: App hands `stepPage` "vertical" there, never the saved "page",
    // so even a wide pane with "Two pages" in one-page mode moves 1 -> 2 and 3 -> 2.
    expect(stepPage(wide.page, 1, wide.pages, "vertical", wide.spread)).toBe(2);
    expect(stepPage(3, -1, wide.pages, "vertical", wide.spread)).toBe(2);
    expect(stepPage(wide.pages, 1, wide.pages, "vertical", "cover")).toBe(wide.pages);
  });
  it("one-page mode without spreads steps one page, clamped", () => {
    expect(stepPage(4, 1, 10, "page", "none")).toBe(5);
    expect(stepPage(4, -1, 10, "page", "none")).toBe(3);
    expect(stepPage(10, 1, 10, "page", "none")).toBe(10);
    expect(stepPage(1, -1, 10, "page", "none")).toBe(1);
  });
  it("scrolling modes step one page, clamped, whatever the spread", () => {
    expect(stepPage(1, 1, 10, "vertical", "two")).toBe(2);
    expect(stepPage(2, -1, 10, "vertical", "two")).toBe(1);
    expect(stepPage(10, 1, 10, "vertical", "two")).toBe(10);
    expect(stepPage(1, -1, 10, "vertical", "two")).toBe(1);
    expect(stepPage(5, 1, 10, "horizontal", "cover")).toBe(6);
  });
  it("an odd page count with two-page spreads ends on a one-page row", () => {
    expect(rowsOf(7, "two")).toEqual([[1, 2], [3, 4], [5, 6], [7]]);
    expect(stepPage(5, 1, 7, "page", "two")).toBe(7);
    expect(stepPage(6, 1, 7, "page", "two")).toBe(7);
    expect(stepPage(7, 1, 7, "page", "two")).toBe(7);
    expect(stepPage(7, -1, 7, "page", "two")).toBe(5);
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

describe("centrePage", () => {
  it("returns the page under the pane centre, or the nearest box", () => {
    const l = layoutPages(base);
    const pane = { w: 824, h: 600 };
    expect(centrePage(l, 0, 0, pane)).toBe(1);
    expect(centrePage(l, l.boxes[1].y - 300 + 100, 0, pane)).toBe(2);
    // centre in the gap between boxes → nearest box
    const gapCentre = l.boxes[0].y + l.boxes[0].h + 2;
    expect(centrePage(l, gapCentre - 300, 0, pane)).toBe(1);
  });
});

describe("nearPages / shownAt", () => {
  // A 300-page letter document in an 824 x 600 pane: one page is about 1035px tall at fit width.
  const long = (zoom: number) => layoutPages({ ...base, pages: 300, sizes: new Map(), zoom });
  const pane = { w: 824, h: 600 };
  const page = (l: Layout, n: number) => l.boxes.find((b) => b.page === n)!;

  it("near pages lie within one pane of the visible area", () => {
    const l = long(1);
    const top = page(l, 250).y;
    expect(nearPages(l, top, 0, pane)).toEqual([249, 250, 251]);
    expect(nearPages(l, 0, 0, pane)).toEqual([1, 2]);
    expect(nearPages({ boxes: [], width: 0, height: 0 }, 0, 0, pane)).toEqual([]);
  });
  it("names what a position shows in page numbers: the near pages and the centre page", () => {
    const l = long(1);
    expect(shownAt(l, page(l, 250).y, 0, pane)).toEqual({ near: [249, 250, 251], centre: 250 });
  });
  it("page numbers hold across a relayout where a position does not", () => {
    // A small zoom step: the reader's place on the new layout shows the very pages it showed before …
    const l1 = long(1), l2 = long(1.1);
    const top = page(l1, 250).y;
    const moved = scrollTopFor(l2, anchorAt(l1, top));
    expect(shownAt(l2, moved, 0, pane)).toEqual({ near: [249, 250, 251], centre: 250 });
    expect(sameShown(shownAt(l2, moved, 0, pane), shownAt(l1, top, 0, pane))).toBe(true);
    // … while the old layout's position read against the new one is pages away from 250.
    expect(shownAt(l2, top, 0, pane).near).not.toContain(250);
  });
  it("two shown sets are the same only with the same pages and centre", () => {
    expect(sameShown({ near: [3, 4, 5], centre: 4 }, { near: [3, 4, 5], centre: 4 })).toBe(true);
    expect(sameShown({ near: [3, 4, 5], centre: 4 }, { near: [3, 4, 5], centre: 5 })).toBe(false);
    expect(sameShown({ near: [3, 4, 5], centre: 4 }, { near: [3, 4], centre: 4 })).toBe(false);
    expect(sameShown({ near: [3, 4, 5], centre: 4 }, { near: [3, 4, 6], centre: 4 })).toBe(false);
  });
});

describe("reportedPage", () => {
  // 10 equal pages, 100px tall, in a 400px pane: about three and a half fit at once.
  const sq = (n: number): Layout => ({ width: 100, height: n * 110 + 2, boxes: Array.from({ length: n }, (_, i) => (
    { page: i + 1, row: i, x: 0, y: 12 + i * 110, w: 100, h: 100, scale: 1 })) });
  const tall = sq(10);
  const pane = { w: 100, h: 400 };
  const box = (l: Layout, n: number) => l.boxes.find((b) => b.page === n)!;

  it("keeps the current page while it is fully visible", () => {
    const top = box(tall, 3).y; // pages 3, 4, 5 whole; 6 partly
    expect(reportedPage(tall, top, 0, pane, 3)).toBe(3);
    expect(reportedPage(tall, top, 0, pane, 5)).toBe(5);
    expect(reportedPage(tall, top - 5, 0, pane, 4)).toBe(4);
  });
  it("tolerates sub-pixel cuts of the kept page", () => {
    expect(reportedPage(tall, box(tall, 3).y + 0.6, 0, pane, 3)).toBe(3);
  });
  it("when the kept page is cut off, the largest visible fraction wins", () => {
    // page 3 loses 60px; 4, 5 and 6 are whole → tie → the lowest whole page
    expect(reportedPage(tall, box(tall, 3).y + 60, 0, pane, 3)).toBe(4);
    // page 3 off screen entirely
    expect(reportedPage(tall, box(tall, 7).y - 50, 0, pane, 3)).toBe(7);
  });
  it("ties go to the lowest page number", () => {
    // 2 and 6 partly shown; 3, 4, 5 whole → 3
    expect(reportedPage(tall, box(tall, 2).y + 50, 0, { w: 100, h: 50 + 10 + 330 + 50 + 10 }, 9)).toBe(3);
    // only halves of 4 and 5 show → tie → 4
    const mid = box(tall, 4).y + 50;
    expect(reportedPage(tall, mid, 0, { w: 100, h: 110 }, 9)).toBe(4);
  });
  it("a page taller than the pane wins with whatever fraction it shows", () => {
    const l = layoutPages({ ...base, pages: 3, sizes: new Map(), pane: { w: 824, h: 600 } });
    const b2 = box(l, 2);
    expect(reportedPage(l, b2.y + 100, 0, { w: 824, h: 600 }, 1)).toBe(2);
  });
  it("falls back to the nearest box when nothing is visible", () => {
    expect(reportedPage(tall, -1000, 0, pane, 5)).toBe(1);
    expect(reportedPage(tall, tall.height + 1000, 0, pane, 5)).toBe(10);
    expect(reportedPage(tall, 0, 0, { w: 100, h: 0 }, 5)).toBe(1);
  });
  it("at the end of the document a jump to the last page keeps it", () => {
    // the pane cannot bring page 10 to the top: it bottoms out with 7..10 visible, 8, 9 and 10 whole
    const bottom = tall.height - 400;
    expect(reportedPage(tall, bottom, 0, pane, 10)).toBe(10);
    expect(reportedPage(tall, bottom, 0, pane, 9)).toBe(9);
    // from a page not on screen, the lowest whole page is reported
    expect(reportedPage(tall, bottom, 0, pane, 2)).toBe(8);
  });
  it("two-up and cover spreads: both pages whole keeps current, else the lower page", () => {
    for (const spread of ["two", "cover"] as const) {
      const l = layoutPages({ ...base, pages: 6, sizes: new Map(), spread, fit: "page", pane: { w: 1236, h: 900 } });
      const row = l.boxes.filter((b) => b.row === 1);
      const [a, b] = row;
      const top = a.y - 6;
      expect(reportedPage(l, top, 0, { w: 1236, h: 900 }, b.page)).toBe(b.page);
      expect(reportedPage(l, top, 0, { w: 1236, h: 900 }, 99)).toBe(a.page);
    }
  });
  it("horizontal mode measures the visible width", () => {
    const l = layoutPages({ ...base, pages: 5, sizes: new Map(), scroll: "horizontal", fit: "page", pane: { w: 824, h: 600 } });
    const b3 = box(l, 3);
    expect(reportedPage(l, 0, b3.x - 6, { w: 824, h: 600 }, 3)).toBe(3);
    // 3 is cut on the left by half; 4 shows more of itself
    expect(reportedPage(l, 0, b3.x + b3.w / 2, { w: 824, h: 600 }, 3)).toBe(4);
  });
  it("an empty layout reports page 1", () => {
    expect(reportedPage({ boxes: [], width: 0, height: 0 }, 0, 0, pane, 4)).toBe(1);
  });
});
