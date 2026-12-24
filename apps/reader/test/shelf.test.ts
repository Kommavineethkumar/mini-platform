// The reading shelf, the rules: which books, in which order, how thick, and what is said of each.
import { describe, expect, it } from "vitest";
import type { DocRecord } from "../src/core";
import { asRow, bookName, booksOf, nextBook, recordFor, shelfPaths, shelfSum, SPINE_LOW, SPINE_MAX, SPINE_MIN, SPINE_TALL, spineHeight, spineWidth, whereIn } from "../src/shelf/model";

const rec = (path: string, page: number, pages: number, updatedAt = 1): DocRecord => ({ path, title: path.replace(".pdf", ""), page, pages, progress: 0.5, updatedAt });
const shelf = (...records: DocRecord[]) => new Map(records.map((r) => [r.path, r]));

describe("which PDFs stand on it", () => {
  it("takes open rows and pinned ones, once each, in the project's order, and nothing the Reader would not open", () => {
    expect(shelfPaths(["open:b.pdf", "a.pdf", "b.pdf", "open:notes/c.PDF", "../x.pdf", "/abs.pdf", "open:.ssh/k.pdf", "n.txt", ""])).toEqual(["b.pdf", "a.pdf", "notes/c.PDF"]);
  });
  it("keeps the project's order whatever was read last, with only the finished ones after the rest", () => {
    const books = booksOf(["d.pdf", "a.pdf", "c.pdf", "b.pdf"], shelf(rec("a.pdf", 9, 9), rec("b.pdf", 2, 9, 50), rec("c.pdf", 3, 9, 10), rec("d.pdf", 4, 4)));
    expect(books.map((b) => [b.path, b.state])).toEqual([["c.pdf", "reading"], ["b.pdf", "reading"], ["d.pdf", "read"], ["a.pdf", "read"]]);
    expect(nextBook(books)?.path).toBe("b.pdf");
    expect(shelfSum(books)).toBe("2 of 4 read");
  });
  it("has none to go on with when all are finished or have no page", () => {
    expect(nextBook(booksOf(["a.pdf", "b.pdf"], shelf(rec("a.pdf", 1, 1))))).toBeUndefined();
  });
});

describe("how a book looks", () => {
  it("is wider with more pages, by order of magnitude, within its limits", () => {
    expect([1, 10, 100, 1000, 90_000].map(spineWidth)).toEqual([SPINE_MIN, 35, 47, SPINE_MAX, SPINE_MAX]);
    expect(spineWidth(0)).toBe(SPINE_MIN);
  });
  it("has one height for one path, and not one for all", () => {
    const paths = Array.from({ length: 60 }, (_, i) => `f${i}.pdf`), heights = paths.map(spineHeight);
    expect(paths.map(spineHeight)).toEqual(heights);
    expect(new Set(heights).size).toBeGreaterThan(5);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(SPINE_LOW);
    expect(Math.max(...heights)).toBeLessThanOrEqual(SPINE_TALL);
  });
});

it("says where the person is, and for one without a page only that there is none", () => {
  const [open, fresh, done] = booksOf(["Visa rules.pdf", "docs/Map.pdf", "one.pdf"], shelf(rec("Visa rules.pdf", 12, 80), rec("one.pdf", 1, 1)));
  if (!open || !fresh || !done) throw new Error("expected three books");
  expect([whereIn(open), bookName(open), open.read]).toEqual(["Page 12 of 80", "Visa rules, reading, page 12 of 80, 15%", 0.15]);
  expect([whereIn(fresh), bookName(fresh), fresh.read]).toEqual(["No page saved yet", "Map, no page saved yet", 0]);
  expect([whereIn(done), bookName(done), done.read]).toEqual(["Read · 1 page", "one, read, 1 page", 1]);
  expect(asRow(fresh)).toMatchObject({ path: "docs/Map.pdf", title: "Map", pages: 0 });
});

it("reads a stored record only when it is this PDF's and whole", () => {
  expect(recordFor("a.pdf", rec("a.pdf", 2, 4))).toMatchObject({ page: 2, pages: 4 });
  for (const bad of [null, undefined, "x", rec("b.pdf", 1, 2), rec("a.pdf", 5, 4), rec("a.pdf", 0, 4), { ...rec("a.pdf", 1, 2), title: 3 }]) expect(recordFor("a.pdf", bad)).toBeNull();
});
