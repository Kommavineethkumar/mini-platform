// Typeset Reader, pages: the page split (how big a page is, one page or a spread), which page a point is on, the keys, the
// label and jump box, keeping the place in the text across a relayout, and find's matches.
import { describe, expect, it } from "vitest";
import { typeScale } from "./typeset";
import { anchorAt, findMatches, jumpPage, keyTurn, lastView, nextMatch, pageAtX, pageCount, pageGeom, pageLabel, pageOfAnchor, viewStart, PAGER_H, SPREAD_GAP, type Fragment } from "./typesetPages";

const s19 = typeScale(19);
const geom = (w: number, h: number, s = s19) => { const g = pageGeom(w, h, s); if (!g) throw new Error("no pages"); return g; };

describe("pageGeom: the page split", () => {
  it("waits until the pane is measured", () => {
    expect(pageGeom(0, 600, s19)).toBeNull();
    expect(pageGeom(800, 0, s19)).toBeNull();
    expect(pageGeom(Number.NaN, 600, s19)).toBeNull();
  });

  it("shows one page in a narrow pane, with its notes under their paragraph", () => {
    const g = geom(600, 700, s19);
    expect(g.perView).toBe(1);
    expect(g.margin).toBe(false);
    expect(g.pageW).toBe(552);
    expect(g.viewW).toBe(g.pageW);
    expect(g.pitch).toBe(g.pageW + g.gap);
  });

  it("keeps a margin for the notes on a page wide enough, and never lets a line run past the measure", () => {
    const g = geom(800, 700, s19);
    expect(g.perView).toBe(1);
    expect(g.margin).toBe(true);
    expect(g.pageW).toBe(752);
    // 66 characters of text (about 627 px at 19 px) and the margin with its gutter (14 body sizes): no wider than that.
    const huge = geom(1000, 700, s19);
    expect(huge.perView).toBe(1);
    expect(huge.pageW).toBe(Math.floor(66 * 0.5 * 19 + 14 * 19));
  });

  it("opens a two-page spread once each page keeps a comfortable line, and turns back to one page when narrow", () => {
    const spread = geom(1100, 700, s19);
    expect(spread.perView).toBe(2);
    expect(spread.gap).toBe(SPREAD_GAP);
    expect(spread.viewW).toBe(spread.pageW * 2 + spread.gap);
    expect(spread.pageW).toBeGreaterThanOrEqual(50 * 0.5 * 19);
    expect(spread.margin).toBe(false);
    // Just under the width two pages need: one page.
    expect(geom(1040, 700, s19).perView).toBe(1);
    // Wide enough that each page of the spread keeps its margin too.
    const book = geom(1600, 700, s19);
    expect(book.perView).toBe(2);
    expect(book.margin).toBe(true);
  });

  it("needs a wider pane for a spread when the text is larger (zoomed in)", () => {
    expect(geom(1100, 700, typeScale(19)).perView).toBe(2);
    expect(geom(1100, 700, typeScale(28)).perView).toBe(1);
  });

  it("makes every page a whole number of lines tall, under the page bar, and never fewer than four", () => {
    const g = geom(800, 700, s19);
    expect(g.lines).toBe(Math.floor((700 - PAGER_H - 2 * s19.unit) / s19.unit));
    expect(g.height).toBeCloseTo(g.lines * s19.unit, 5);
    expect(geom(800, 120, s19).lines).toBe(4);
  });
});

describe("pages and points", () => {
  const g = { pitch: 600, gap: 48 };
  it("counts the pages from the columns' full width", () => {
    expect(pageCount(552, g)).toBe(1);
    expect(pageCount(600 * 5 - 48, g)).toBe(5);
    // A few pixels over is rounding, not another page; a real overshoot is.
    expect(pageCount(600 * 5 - 48 + 3, g)).toBe(5);
    expect(pageCount(600 * 5 - 48 + 30, g)).toBe(6);
    expect(pageCount(0, g)).toBe(1);
  });

  it("finds the page a point falls on, a gap belonging to the page before", () => {
    expect(pageAtX(0, g)).toBe(0);
    expect(pageAtX(560, g)).toBe(0);
    expect(pageAtX(600, g)).toBe(1);
    expect(pageAtX(1799, g)).toBe(2);
    expect(pageAtX(-5, g)).toBe(0);
  });

  it("starts a spread on an even page and keeps the view inside the article", () => {
    expect(viewStart(5, 1, 11)).toBe(5);
    expect(viewStart(5, 2, 11)).toBe(4);
    expect(viewStart(40, 2, 11)).toBe(10);
    expect(viewStart(-3, 2, 11)).toBe(0);
    expect(lastView(11, 2)).toBe(10);
    expect(lastView(12, 2)).toBe(10);
    expect(lastView(12, 1)).toBe(11);
  });
});

describe("keys", () => {
  it("turns forward with Right, Down, Page Down and Space, and back with Left, Up, Page Up and Shift+Space", () => {
    for (const k of ["ArrowRight", "ArrowDown", "PageDown", " "]) expect(keyTurn(k, false, 3, 11, 1)).toBe(4);
    for (const k of ["ArrowLeft", "ArrowUp", "PageUp"]) expect(keyTurn(k, false, 3, 11, 1)).toBe(2);
    expect(keyTurn(" ", true, 3, 11, 1)).toBe(2);
  });

  it("goes to the ends with Home and End", () => {
    expect(keyTurn("Home", false, 7, 11, 1)).toBe(0);
    expect(keyTurn("End", false, 0, 11, 1)).toBe(10);
    expect(keyTurn("End", false, 0, 11, 2)).toBe(10);
    expect(keyTurn("End", false, 0, 12, 2)).toBe(10);
  });

  it("turns a spread two pages at a time and stays put at either end", () => {
    expect(keyTurn("ArrowRight", false, 2, 11, 2)).toBe(4);
    expect(keyTurn("ArrowLeft", false, 4, 11, 2)).toBe(2);
    expect(keyTurn("ArrowRight", false, 10, 11, 2)).toBe(10);
    expect(keyTurn("ArrowLeft", false, 0, 11, 2)).toBe(0);
    expect(keyTurn("PageDown", false, 10, 11, 1)).toBe(10);
  });

  it("leaves other keys alone", () => {
    expect(keyTurn("a", false, 2, 11, 1)).toBeNull();
    expect(keyTurn("Enter", false, 2, 11, 1)).toBeNull();
    expect(keyTurn("Tab", false, 2, 11, 1)).toBeNull();
  });
});

describe("the label and the jump box", () => {
  it("says which page of how many, counting from 1", () => {
    expect(pageLabel(2, 11, 1)).toBe("Page 3 of 11");
    expect(pageLabel(2, 11, 2)).toBe("Pages 3–4 of 11");
    expect(pageLabel(3, 11, 2)).toBe("Pages 3–4 of 11");
    expect(pageLabel(10, 11, 2)).toBe("Page 11 of 11");
    expect(pageLabel(0, 1, 2)).toBe("Page 1 of 1");
  });

  it("takes a page number, clamped to the article, as the first page of its view", () => {
    expect(jumpPage("5", 11, 1)).toBe(4);
    expect(jumpPage(" 5 ", 11, 2)).toBe(4);
    expect(jumpPage("6", 11, 2)).toBe(4);
    expect(jumpPage("40", 11, 1)).toBe(10);
    expect(jumpPage("0", 11, 1)).toBe(0);
    expect(jumpPage("", 11, 1)).toBeNull();
    expect(jumpPage("five", 11, 1)).toBeNull();
    expect(jumpPage("3.5", 11, 1)).toBeNull();
  });

  it("accepts zero-padded whole page numbers without changing the clamp or spread", () => {
    for (const typed of ["05", " 0005 ", "٠٥", "۰۵", "०५", "０５"]) {
      expect(jumpPage(typed, 11, 1)).toBe(4);
    }
    expect(jumpPage("0006", 11, 2)).toBe(4);
    expect(jumpPage("0040", 11, 1)).toBe(10);
    expect(jumpPage("000", 11, 1)).toBe(0);
    expect(jumpPage("05!", 11, 1)).toBeNull();
  });
});

describe("keeping the place on a resize", () => {
  // Block 0 on page 0; block 1 from page 0 into page 2; block 2 on page 2.
  const before: Fragment[] = [
    { block: 0, page: 0, h: 100 },
    { block: 1, page: 0, h: 200 }, { block: 1, page: 1, h: 400 }, { block: 1, page: 2, h: 200 },
    { block: 2, page: 2, h: 100 },
  ];

  it("notes the block at the top of a page and how far into it the page starts", () => {
    expect(anchorAt(before, 0)).toEqual({ block: 0, frac: 0 });
    expect(anchorAt(before, 1)).toEqual({ block: 1, frac: 0.25 });
    expect(anchorAt(before, 2)).toEqual({ block: 1, frac: 0.75 });
    expect(anchorAt([], 2)).toBeNull();
  });

  it("finds the same text after the pages are laid out again, not the same page number", () => {
    const a = anchorAt(before, 1);
    if (!a) throw new Error("no anchor");
    // Wider pages: block 1 now starts on page 0 and runs to page 1; a quarter of the way in is still on page 0.
    const wider: Fragment[] = [{ block: 0, page: 0, h: 80 }, { block: 1, page: 0, h: 300 }, { block: 1, page: 1, h: 340 }, { block: 2, page: 1, h: 80 }];
    expect(pageOfAnchor(wider, a)).toBe(0);
    // Narrower pages: the same quarter of block 1 is on page 2.
    const narrower: Fragment[] = [
      { block: 0, page: 0, h: 150 }, { block: 0, page: 1, h: 50 },
      { block: 1, page: 1, h: 100 }, { block: 1, page: 2, h: 300 }, { block: 1, page: 3, h: 300 }, { block: 1, page: 4, h: 300 },
      { block: 2, page: 4, h: 100 },
    ];
    expect(pageOfAnchor(narrower, a)).toBe(2);
    // And back: the place is where it was.
    expect(pageOfAnchor(before, a)).toBe(1);
  });

  it("falls back to the next block still there when the anchored one is gone", () => {
    expect(pageOfAnchor([{ block: 0, page: 0, h: 10 }, { block: 3, page: 4, h: 10 }], { block: 2, frac: 0.5 })).toBe(4);
    expect(pageOfAnchor([{ block: 0, page: 0, h: 10 }], { block: 9, frac: 0 })).toBe(0);
    expect(pageOfAnchor([], { block: 1, frac: 0 })).toBeNull();
  });
});

describe("find in the typeset article", () => {
  const blocks = [{ text: "The pond froze." }, { text: "A pond, a POND, and a cabin." }, { text: "Nothing here." }];

  it("finds every match in reading order, ignoring case", () => {
    expect(findMatches(blocks, "pond")).toEqual([
      { block: 0, start: 4, end: 8 }, { block: 1, start: 2, end: 6 }, { block: 1, start: 10, end: 14 },
    ]);
    expect(findMatches(blocks, "  ")).toEqual([]);
    expect(findMatches(blocks, "")).toEqual([]);
    expect(findMatches(blocks, "walden")).toEqual([]);
  });

  it("steps through the matches and wraps, starting a new search where the reader is", () => {
    const m = findMatches(blocks, "pond");
    expect(nextMatch(3, -1, false, true, m, 0)).toBe(0);
    expect(nextMatch(3, -1, false, true, m, 1)).toBe(1);
    expect(nextMatch(3, -1, false, true, m, 2)).toBe(0);
    expect(nextMatch(3, 1, false, false, m)).toBe(2);
    expect(nextMatch(3, 2, false, false, m)).toBe(0);
    expect(nextMatch(3, 0, true, false, m)).toBe(2);
    expect(nextMatch(0, 0, false, true, [])).toBe(-1);
  });
});
