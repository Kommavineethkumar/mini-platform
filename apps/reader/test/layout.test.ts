import { describe, expect, it } from "vitest";
import {
  anchorAt, centrePage, jumpOffsets, layoutPages, nearPages, readingAt, reportedPage, restoredEdge, rowsOf, sameShown, scrollTopFor, shownAt, sizeOf, spotAt, spotFor,
  stepPage, viewPointAt, type AltSpot, type Layout, type LayoutInput, type PageBox, type Spot,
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
  it("keeps the viewed right page, not the previous page edge, in a horizontal spread", () => {
    const l = layoutPages({ ...base, scroll: "horizontal", spread: "two", zoom: 3 });
    const [first, second] = l.boxes;
    const spot = viewPointAt(l, second.y + second.h / 5, second.x + second.w / 5, base.pane, true);
    expect(spot?.page).toBe(second.page);
    expect(spot?.x).toBeCloseTo(0.2);
    expect(spot?.y).toBeCloseTo(0.2);
    expect(viewPointAt(l, first.y, first.x + first.w / 2, base.pane, true)).toMatchObject({ page: first.page, x: 0.5 });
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
    expect(spotAt(l, 0)).toEqual({ a: { page: 1, fy: 0 }, d: 0 });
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

describe("the reported page through a relayout that regroups rows", () => {
  // The 300-page letter document in a 1300 x 700 pane, as the browser cases B5 and B6 see it.
  const long = (spread: LayoutInput["spread"]) => layoutPages({ ...base, pages: 300, sizes: new Map(), spread, pane: { w: 1300, h: 700 } });
  const page = (l: Layout, n: number) => l.boxes.find((b) => b.page === n)!;
  /** Where `restore` (PageScroller.tsx) puts the pane's top on `l` for a reading noted on another layout. */
  const restoredTop = (l: Layout, r: Spot & { alt?: AltSpot }, reported: number): number => restoredEdge(l, r, r.alt, reported).edge;

  it("readingAt keeps today's anchor and notes the reported page beside it only when it is the leading row's other page", () => {
    const two = long("two");
    const top = page(two, 150).y + 40; // inside the row [149, 150]
    const today = anchorAt(two, top);
    expect(today.page).toBe(149);
    const r = readingAt(two, top, 150);
    expect(r.a).toEqual(today);
    expect(r.d).toBe(top - scrollTopFor(two, today));
    expect(r.alt).toEqual({ a: { page: 150, fy: 40 / page(two, 150).h }, d: 0, row: [149, 150] });
    for (const reported of [149, 7, 151]) expect(readingAt(two, top, reported)).toEqual({ a: today, d: top - scrollTopFor(two, today) });
  });

  it("the anchor and the reported page agree inside the slack, where a scroll rounded down leaves the edge in the row above", () => {
    const two = long("two");
    const top = page(two, 150).y - 12 - 0.4; // PAD above the row [149, 150], less a rounding: 0.4 px inside [147, 148]
    expect(anchorAt(two, top)).toEqual({ page: 149, fy: 0 });
    const r = readingAt(two, top, 150);
    expect(r.a).toEqual({ page: 149, fy: 0 });
    expect(scrollTopFor(two, r.a) + r.d).toBeCloseTo(top, 9);
    expect(r.alt).toEqual({ a: { page: 150, fy: 0 }, d: top - page(two, 150).y, row: [149, 150] });
    expect(readingAt(two, page(two, 150).y - 12 - 1.5, 150).alt).toBeUndefined(); // past the slack: [147, 148] leads
    // The same with the reported page first in its row: it is the anchor's page, so there is no second anchor.
    const cover = long("cover"), cTop = page(cover, 150).y - 12 - 0.4;
    expect(anchorAt(cover, cTop).page).toBe(150);
    expect(readingAt(cover, cTop, 150).alt).toBeUndefined();
  });

  it("anchors past a row with no more than VISIBLE_TOLERANCE_PX showing, as the reported page's leading row does", () => {
    const two = long("two"), row = page(two, 149).y, above = page(two, 147);
    const bottom = above.y + above.h; // the row [147, 148] ends here, GAP above [149, 150]
    for (const over of [0.23, 1]) {
      const top = bottom - over;
      expect(anchorAt(two, top)).toEqual({ page: 149, fy: 0 });
      const r = readingAt(two, top, 149);
      expect(r.d).toBeCloseTo(top - row, 9);
      expect(scrollTopFor(two, r.a) + r.d).toBeCloseTo(top, 9); // restores the same scroll position
      expect(reportedPage(two, top, 0, { w: 1300, h: 700 }, 149)).toBe(149);
    }
    const top = bottom - 1.5; // just over: the row above still leads, as it does for the report
    expect(anchorAt(two, top)).toEqual({ page: 147, fy: (top - above.y) / above.h });
    // along x, a column with no more than VISIBLE_TOLERANCE_PX showing is passed over the same way
    const h = layoutPages({ ...base, pages: 300, sizes: new Map(), spread: "none", scroll: "horizontal", pane: { w: 1300, h: 700 } });
    const c1 = page(h, 1), c2 = page(h, 2);
    expect(anchorAt(h, c1.x + c1.w - 0.23, "x")).toEqual({ page: 2, fy: 0 });
    expect(anchorAt(h, c1.x + c1.w - 1.5, "x").page).toBe(1);
    expect(c2.x).toBeGreaterThan(c1.x + c1.w);
  });

  it("zoom and rotation from an edge 0.23 px before a row's bottom restore within 1 px of where today's anchor puts it", () => {
    const input: LayoutInput = { ...base, pages: 300, sizes: new Map(), spread: "two", pane: { w: 1300, h: 700 } };
    const l1 = layoutPages(input), above = page(l1, 147), top = above.y + above.h - 0.23;
    const r = readingAt(l1, top, 149);
    expect(r.a).toEqual({ page: 149, fy: 0 }); // the new anchor, with the gap left in `d`
    const today = { page: 147, fy: (top - above.y) / above.h }; // what the anchor was before: the row above, near its bottom
    for (const change of [{ zoom: 2 }, { rotation: 90 as const }]) {
      const l2 = layoutPages({ ...input, ...change });
      expect(Math.abs(restoredTop(l2, r, 149) - scrollTopFor(l2, today))).toBeLessThan(1);
    }
  });

  it("spotFor takes the second anchor only when the new layout puts the reported page with other pages", () => {
    const at: Spot = { a: { page: 147, fy: 1 }, d: 0 }, alt: AltSpot = { a: { page: 150, fy: 0 }, d: -12, row: [149, 150] };
    expect(spotFor(long("two"), at, alt, 150)).toEqual({ kind: "at", s: at });
    expect(spotFor(layoutPages({ ...base, pages: 300, sizes: new Map(), spread: "two", pane: { w: 1300, h: 700 }, zoom: 2 }), at, alt, 150)).toEqual({ kind: "at", s: at });
    expect(spotFor(long("cover"), at, alt, 150)).toEqual({ kind: "alt", s: alt });
    expect(spotFor(long("none"), at, alt, 150)).toEqual({ kind: "alt", s: alt });
    expect(spotFor(long("none"), at, undefined, 150)).toEqual({ kind: "at", s: at });
    // One page mode lays out one row: without the reported page it has nothing to put it with.
    const one = (current: number) => layoutPages({ ...base, pages: 300, sizes: new Map(), spread: "cover", scroll: "page", pane: { w: 1300, h: 700 }, current });
    expect(spotFor(one(140), at, alt, 150)).toEqual({ kind: "at", s: at });
    expect(spotFor(one(150), at, alt, 150)).toEqual({ kind: "alt", s: alt });
  });

  it("a second anchor noted for another page than the one reported now is ignored", () => {
    // Noted with 150 reported (a jump to 150 at the top of [149, 150]); a scroll then reports 149 before the regroup.
    const two = long("two"), cover = long("cover");
    const r = readingAt(two, page(two, 150).y - 12, 150);
    expect(r.alt?.a.page).toBe(150);
    const lead = (l: Layout, t: number) => l.boxes.filter((b) => b.row === page(l, anchorAt(l, t).page).row).map((b) => b.page);
    const t149 = restoredTop(cover, r, 149);
    expect(t149).toBe(scrollTopFor(cover, r.a) + r.d); // the first-page anchor, as before the second anchor existed
    expect(lead(cover, t149)).toEqual([148, 149]); // 149's row at the leading edge, not 150's
    const t150 = restoredTop(cover, r, 150); // the mirror: reported now is the page it was noted for
    expect(t150).toBeCloseTo(page(cover, 150).y - 12, 9);
    expect(lead(cover, t150)).toEqual([150, 151]);
  });

  it("Two pages, then cover alone, then Off keeps page 150 at the leading edge each time", () => {
    const two = long("two"), cover = long("cover"), off = long("none");
    const top = page(two, 150).y - 12; // where a jump to 150 puts the pane: its row's top less PAD
    const r1 = readingAt(two, top, 150);
    const t2 = restoredTop(cover, r1, 150);
    expect(t2).toBeCloseTo(page(cover, 150).y - 12, 9);
    expect(anchorAt(cover, t2).page).toBe(150);
    // today's anchor alone would have put 149, now in the row [148, 149], there instead
    expect(anchorAt(cover, restoredTop(cover, { a: r1.a, d: r1.d }, 150)).page).toBe(148);
    const r2 = readingAt(cover, t2, 150);
    const t3 = restoredTop(off, r2, 150);
    expect(t3).toBeCloseTo(page(off, 150).y - 12, 9);
    expect(anchorAt(off, t3).page).toBe(150);
  });

  it("a relayout that keeps the rows restores exactly as today, on a row of a tall and a short page", () => {
    // viewer-fixture.pdf's first row: page 1 portrait (tall), page 2 landscape (short, 164 px lower).
    const mixed: LayoutInput = { ...base, pages: 4, spread: "two", pane: { w: 1276, h: 700 },
      sizes: new Map([[1, { w: 612, h: 792 }], [2, { w: 792, h: 612 }], [3, { w: 792, h: 612 }], [4, { w: 612, h: 792 }]]) };
    const l1 = layoutPages(mixed);
    const top = page(l1, 1).y + 50; // in page 1, above page 2: page 2 is the reported page and wholly in view
    const r = readingAt(l1, top, 2);
    expect(r.alt?.a.page).toBe(2);
    expect(page(l1, 2).y - page(l1, 1).y).toBeGreaterThan(50); // the edge is above page 2, in the row's margin
    expect(r.alt).toEqual({ a: { page: 2, fy: 0 }, d: top - page(l1, 2).y, row: [1, 2] });
    const f1 = (top - page(l1, 1).y) / page(l1, 1).h;
    for (const change of [{ zoom: 1.25 }, { zoom: 2 }, { zoom: 0.5 }, { rotation: 90 as const }, { pane: { w: 1100, h: 640 } }]) {
      const l2 = layoutPages({ ...mixed, ...change });
      const t = restoredTop(l2, r, 2);
      expect(t).toBe(scrollTopFor(l2, r.a) + r.d);
      expect((t - page(l2, 1).y) / page(l2, 1).h).toBeCloseTo(f1, 9);
    }
  });
});

describe("the gap before a row through a zoom or rotation", () => {
  // viewer-fixture.pdf: pages 1 and 4 portrait, 2 and 3 landscape; in "Two pages" the row [3, 4] starts with the shorter page.
  const mixed: LayoutInput = { ...base, pages: 4, spread: "two", pane: { w: 1276, h: 700 },
    sizes: new Map([[1, { w: 612, h: 792 }], [2, { w: 792, h: 612 }], [3, { w: 792, h: 612 }], [4, { w: 612, h: 792 }]]) };
  const box = (l: Layout, n: number) => l.boxes.find((b) => b.page === n)!;
  const rowOf = (l: Layout, n: number) => l.boxes.filter((b) => b.row === box(l, n).row);
  /** Where page `n`'s row starts along y: the top of its tallest box. */
  const startOf = (l: Layout, n: number) => Math.min(...rowOf(l, n).map((b) => b.y));
  /** The edge restored on `l2` from a reading noted at `edge` on `l1`, as the scroller does with no regroup. */
  const restored = (l1: Layout, edge: number, l2: Layout, axis: "x" | "y") => restoredEdge(l2, spotAt(l1, edge, axis), undefined, 0, axis).edge;

  it("restores the edge the same pixels before a row whose first page is the shorter one", () => {
    const l1 = layoutPages(mixed), start = startOf(l1, 3), gap = start - Math.max(...rowOf(l1, 1).map((b) => b.y + b.h));
    expect(gap).toBe(12);
    expect(box(l1, 3).y - start).toBeGreaterThan(80); // page 3 sits lower in its row than page 4
    for (const edge of [start - gap - 0.23, start - gap / 2, start]) {
      expect(anchorAt(l1, edge)).toEqual({ page: 3, fy: 0 });
      for (const change of [{ zoom: 2 }, { rotation: 90 as const }]) {
        const l2 = layoutPages({ ...mixed, ...change });
        expect(Math.abs(restored(l1, edge, l2, "y") - startOf(l2, 3) - (edge - start))).toBeLessThan(1);
      }
    }
  });

  it("keeps a page's top where it was when the edge is inside its row, above that shorter first page", () => {
    const l1 = layoutPages(mixed), edge = box(l1, 3).y - 12;
    expect(edge).toBeGreaterThan(startOf(l1, 3)); // inside the row: page 4, the taller, starts above the edge
    expect(anchorAt(l1, edge)).toEqual({ page: 3, fy: 0 });
    for (const change of [{ zoom: 2 }, { rotation: 90 as const }]) {
      const l2 = layoutPages({ ...mixed, ...change });
      expect(Math.abs(box(l2, 3).y - restored(l1, edge, l2, "y") - 12)).toBeLessThan(1);
    }
  });

  it("along x, keeps a cover page the same pixels in after a zoom, whatever the empty slot before it", () => {
    const flat: LayoutInput = { ...base, pages: 300, sizes: new Map(), spread: "cover", scroll: "horizontal", pane: { w: 1300, h: 700 } };
    const l1 = layoutPages(flat), left = box(l1, 1).x;
    expect(left).toBeGreaterThan(600); // the lone cover page sits in its row's right slot
    for (const edge of [left - 12, 0, 6]) {
      expect(anchorAt(l1, edge, "x")).toEqual({ page: 1, fy: 0 });
      for (const zoom of [2, 0.5]) {
        const l2 = layoutPages({ ...flat, zoom });
        expect(Math.abs(box(l2, 1).x - restored(l1, edge, l2, "x") - (left - edge))).toBeLessThan(1);
      }
    }
  });

  it("along x, keeps page 150 12 px in through each change of spread, noted again after every restore", () => {
    const flat = (spread: LayoutInput["spread"]) => layoutPages({ ...base, pages: 300, sizes: new Map(), spread, scroll: "horizontal", pane: { w: 1300, h: 700 } });
    let l = flat("none"), edge = box(l, 150).x - 12;
    for (const spread of ["two", "cover", "none"] as const) {
      const next = flat(spread);
      edge = restored(l, edge, next, "x");
      l = next;
      expect(Math.abs(box(l, 150).x - edge - 12)).toBeLessThan(1);
    }
  });

  it("restores from the anchor page when the row it was noted in is regrouped", () => {
    const l1 = layoutPages(mixed), edge = startOf(l1, 3) - 6, below = box(l1, 3).y - edge;
    expect(below).toBeCloseTo(167.63, 1); // 6 px of gap plus page 3's 161.63 px inside its row
    const l2 = layoutPages({ ...mixed, spread: "none" });
    expect(rowOf(l2, 3).map((b) => b.page)).toEqual([3]);
    expect(Math.abs(box(l2, 3).y - restored(l1, edge, l2, "y") - below)).toBeLessThan(1);
  });
});

describe("jumpOffsets", () => {
  // A box 800 x 1000 whose top-left is at (40, 2000) in the layout; PAD is 12.
  const at: PageBox = { page: 3, row: 2, x: 40, y: 2000, w: 800, h: 1000, scale: 1 };
  it("puts a page jump's top PAD above the box and leaves the left alone", () => {
    const o = jumpOffsets(at, undefined, "vertical");
    expect(o).toEqual({ top: 2000 - 12 });
    expect("left" in o && o.left !== undefined).toBe(false);
    expect(jumpOffsets(at, {}, "page")).toEqual({ top: 1988 });
  });
  it("puts a point's y at the top and leaves the left alone when it gives no x", () => {
    // 2000 + 0.25 * 1000
    expect(jumpOffsets(at, { y: 0.25 }, "vertical")).toEqual({ top: 2250 });
  });
  it("puts a point's x at the left, and the top PAD above the box when it gives no y", () => {
    // 40 + 0.5 * 800
    expect(jumpOffsets(at, { x: 0.5 }, "vertical")).toEqual({ top: 1988, left: 440 });
  });
  it("puts both coordinates of a point at the top-left", () => {
    // (40 + 0.75 * 800, 2000 + 0.1 * 1000)
    expect(jumpOffsets(at, { x: 0.75, y: 0.1 }, "vertical")).toEqual({ top: 2100, left: 640 });
  });
  it("clamps a point outside the box to its edges, and reads a non-finite one as 0", () => {
    // x -0.5 -> 0: 40; y 3 -> 1: 2000 + 1000
    expect(jumpOffsets(at, { x: -0.5, y: 3 }, "vertical")).toEqual({ top: 3000, left: 40 });
    // x 2 -> 1: 40 + 800; y NaN -> 0: 2000
    expect(jumpOffsets(at, { x: 2, y: Number.NaN }, "vertical")).toEqual({ top: 2000, left: 840 });
  });
  it("in horizontal mode puts the left PAD before the box when the point gives no x, and at the x when it does", () => {
    // 40 - 12
    expect(jumpOffsets(at, undefined, "horizontal")).toEqual({ top: 1988, left: 28 });
    expect(jumpOffsets(at, { y: 0.5 }, "horizontal")).toEqual({ top: 2500, left: 28 });
    // 40 + 0.25 * 800
    expect(jumpOffsets(at, { x: 0.25 }, "horizontal")).toEqual({ top: 1988, left: 240 });
  });
  it("given the visible area, puts a point's coordinates at its centre, and a page jump as before", () => {
    const area = { w: 300, h: 600 };
    // (40 + 0.75 * 800 - 150, 2000 + 0.1 * 1000 - 300)
    expect(jumpOffsets(at, { x: 0.75, y: 0.1 }, "vertical", area)).toEqual({ top: 1800, left: 490 });
    // y only: 2000 + 0.5 * 1000 - 300; the left untouched
    expect(jumpOffsets(at, { y: 0.5 }, "vertical", area)).toEqual({ top: 2200 });
    // no point: PAD above the box, PAD before it in horizontal mode
    expect(jumpOffsets(at, undefined, "horizontal", area)).toEqual({ top: 1988, left: 28 });
  });
});
