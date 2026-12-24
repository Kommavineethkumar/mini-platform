// Time left in this chapter (Labs): which items of an outline are chapters, and how many words each holds, for the outlines PDFs
// really carry: nested, out of order, several on one page, some pointing nowhere.
import { describe, expect, it } from "vitest";
import { chaptersOf, chapterTimes } from "../src/labs/chapterTime";
import { buildModel, type ReadingModel } from "../src/reading/model";
import { buildOutline, type OutlineItem, type PdfOutlineNode } from "../src/reading/queries";
import { readingTime, timeLeft, wordsLeftByPage } from "../src/readingProgress";
import { modelOf, pageOf } from "./labs-kit";

/** A paragraph of `n` words, ten to a line. */
const words = (n: number) => Array.from({ length: Math.ceil(n / 10) }, (_, i) => Array.from({ length: Math.min(10, n - i * 10) }, () => "word").join(" ")).join("\n");
/** Pages of 230 words each: a minute. */
const plainPages = (n: number) => modelOf(...Array.from({ length: n }, () => [words(230)]));
const left = (m: ReadingModel) => wordsLeftByPage(m.pages, m.pages.length);
const node = (title: string, page: number | null, items?: PdfOutlineNode[]): PdfOutlineNode => ({ title, page, ...(items ? { items } : {}) });
const read = (m: ReadingModel, nodes: PdfOutlineNode[] = []) => { const o = buildOutline(m, nodes); return { o, t: chapterTimes(o, m.pages, left(m)) }; };
const listed = ({ o, t }: ReturnType<typeof read>) => o.flatMap((x, i) => (t?.times[i] ? [`${x.title}: ${t.times[i]}`] : []));

describe("the words", () => {
  it("says a time the way the whole PDF's is said", () => {
    expect([0, 50, 12 * 230, 90 * 230, 120 * 230].map(readingTime)).toEqual(["", "Under 1 min", "12 min", "1 hr 30 min", "2 hr"]);
    expect([0, 50, 90 * 230].map(timeLeft)).toEqual(["", "Under 1 min left", "1 hr 30 min left"]);
  });
});

describe("a plain outline", () => {
  const book = read(plainPages(10), [node("One", 2), node("Two", 5), node("Three", 9)]);
  it("times each chapter and what is left of the one being read, that page included", () => {
    expect(listed(book)).toEqual(["One: 3 min", "Two: 4 min", "Three: 2 min"]);
    expect([2, 3, 4, 5].map((p) => book.t?.leftAt(p))).toEqual(["3 min left in this chapter", "2 min left in this chapter", "1 min left in this chapter", "4 min left in this chapter"]);
  });
  it("says nothing before the first chapter, in the last, or for a page that is not there", () => { expect([1, 9, 10, 99, 0].map((p) => book.t?.leftAt(p))).toEqual(["", "", "", "", ""]); });
  it("follows the pages, not the order the outline is written in", () => { expect(listed(read(plainPages(10), [node("Late", 7), node("Early", 1)]))).toEqual(["Late: 4 min", "Early: 6 min"]); });
  it("leaves out items that point nowhere or past the end", () => {
    const m = plainPages(6), o: OutlineItem[] = [{ title: "A", page: 1, level: 1, source: "pdf" }, { title: "Lost", page: 40, level: 1, source: "pdf" }, { title: "Odd", page: Number.NaN, level: 1, source: "pdf" }, { title: "B", page: 4, level: 1, source: "pdf" }];
    expect(chapterTimes(o, m.pages, left(m))?.times).toEqual(["3 min", "", "", "3 min"]);
    expect(listed(read(m, [node("A", 1), node("Lost", null), node("B", 4)]))).toEqual(["A: 3 min", "B: 3 min"]);
  });
  it("is nothing without two chapters, or without words", () => {
    expect(read(plainPages(4), [node("All of it", 1)]).t).toBeNull();
    expect(read(plainPages(4), [node("A", 3), node("B", 3)]).t).toBeNull();
    expect(chapterTimes([], [], [])).toBeNull();
    expect(chapterTimes([{ title: "A", page: 1, level: 1, source: "pdf" }, { title: "B", page: 2, level: 1, source: "pdf" }], [], [0, 0])).toBeNull();
  });
});

describe("chapters that share a page", () => {
  it("splits the page where a heading stands, with or without its number", () => {
    const m = modelOf([words(230)], [words(300), "# 2 Methods", words(160)], [words(160), "# Chapter 3", "# Results", words(300)], [words(230)]);
    const r = read(m, [node("1 Introduction", 1), node("Methods", 2), node("Chapter 3 Results", 3)]);
    expect(chaptersOf(r.o, m.pages, left(m)).map((c) => c.end - c.start)).toEqual([530, 2 + 160 + 160, 3 + 300 + 230]);
    // On the page where Methods starts, it is Methods, as Contents marks it, and from its own heading on.
    expect(r.t?.leftAt(2)).toBe("1 min left in this chapter");
  });
  it("gives a page no heading was found on to the last one listed there, and a time to none of the others", () => {
    const r = read(plainPages(6), [node("A", 1), node("B", 3), node("C", 3), node("D", 5)]);
    expect(listed(r)).toEqual(["A: 2 min", "C: 2 min", "D: 2 min"]);
    expect(r.t?.leftAt(3)).toBe("2 min left in this chapter");
  });
});

describe("a nested outline", () => {
  it("counts the top level and not the sections under it", () => {
    expect(listed(read(plainPages(9), [node("A", 1, [node("A.1", 1), node("A.2", 2)]), node("B", 4, [node("B.1", 5)]), node("C", 7)]))).toEqual(["A: 3 min", "B: 3 min", "C: 3 min"]);
  });
  it("goes under a title that holds everything, and under parts", () => {
    expect(listed(read(plainPages(8), [node("My book", 1, [node("A", 2), node("B", 5)])]))).toEqual(["A: 3 min", "B: 4 min"]);
    const parts = read(plainPages(12), [node("Preface", 1), node("Part I", 2, [node("A", 3), node("B", 5)]), node("Part II", 7, [node("C", 8), node("D", 10)])]);
    // A part's own first page belongs to no chapter; an item with no chapters under it is one.
    expect(listed(parts)).toEqual(["Preface: 1 min", "A: 2 min", "B: 2 min", "C: 2 min", "D: 3 min"]);
    expect([2, 6, 7, 8].map((p) => parts.t?.leftAt(p))).toEqual(["", "1 min left in this chapter", "", "2 min left in this chapter"]);
  });
  it("takes the level that calls its items chapters", () => {
    expect(listed(read(plainPages(9), [node("Section A", 1, [node("Chapter 1", 1), node("Chapter 2", 3)]), node("Section B", 5, [node("Chapter 3", 5), node("Chapter 4", 8)])]))).toEqual(["Chapter 1: 2 min", "Chapter 2: 2 min", "Chapter 3: 3 min", "Chapter 4: 2 min"]);
  });
  it("stays at the top when nothing under it splits the PDF better", () => { expect(listed(read(plainPages(10), [node("Short", 1), node("Long", 2)]))).toEqual(["Short: 1 min", "Long: 9 min"]); });
});

describe("headings found in the text", () => {
  it("stand in for an outline, under a title of the document", () => {
    const m = modelOf(["# First things", words(690)], ["# Second things", words(460)], ["# Third things", words(460)]);
    expect(listed(read(m))).toEqual(["First things: 3 min", "Second things: 2 min", "Third things: 2 min"]);
  });
  it("are no chapters when they come every few words, as on slides, or not at all", () => {
    expect(read(modelOf(...Array.from({ length: 12 }, (_, i) => [`# Slide ${i + 1} title`, "a few words on it"]))).t).toBeNull();
    expect(read(plainPages(3)).t).toBeNull();
  });
});

it("does not say when the last chapter ends of an outline too long to be read whole", () => {
  const m = plainPages(500), t = read(m, Array.from({ length: 450 }, (_, i) => node(`Item ${i}`, i + 1))).t;
  expect([t?.times.length, t?.times[398], t?.times[399]]).toEqual([400, "1 min", ""]);
});
it("keeps up with a long book", () => {
  const m = buildModel(Array.from({ length: 1200 }, (_, i) => pageOf([words(230)], i + 1))), from = Date.now();
  expect(read(m, Array.from({ length: 400 }, (_, i) => node(`Chapter ${i + 1}`, i * 3 + 1))).t?.times[0]).toBe("3 min");
  expect(Date.now() - from).toBeLessThan(500);
});
