import { describe, expect, it } from "vitest";
import { indexMarks, markWords, onceOnPage, rangeIn, spread } from "../src/reviewMarks/marks";
import { noteRanges } from "../src/reviewMarks/NoteSpans";
import type { Note, ReviewView } from "../src/review";

const note = (id: string, page: number, quote: string | null, by = "Asha", over: object = {}) => ({
  id, revision: 2, contentHash: "h2", author: { id: by, name: by }, anchor: { kind: quote === null ? "page" : "passage", page, quote }, replies: [], ...over,
}) as unknown as Note;
const view = (comments: Note[]) => ({ review: { id: "r" }, revisions: [], comments }) as unknown as ReviewView;
const pages = [{ page: 1, text: "Alpha beta.  Gamma\ndelta. Alpha again.", hasText: true }, { page: 2, text: "Second page.", hasText: true }, { page: 3, text: "", hasText: false }];
const index = (notes: Note[]) => indexMarks(view(notes), 2, "h2", pages, 3);

describe("the marks of a revision", () => {
  it("are numbered in reading order, with the page's own first", () => {
    const i = index([note("d", 2, "Second"), note("c", 1, "Gamma delta."), note("a", 1, "beta"), note("p", 1, null)]);
    expect(i.all.map((m) => [m.n, m.page, m.quote])).toEqual([[1, 1, null], [2, 1, "beta"], [3, 1, "Gamma delta."], [4, 2, "Second"]]);
    expect(i.of("c")?.n).toBe(3);
    expect(i.page(2).map((m) => m.n)).toEqual([4]);
    expect(i.page(9)).toEqual([]);
  });
  it("are shared by comments on the same passage", () => {
    const i = index([note("a", 1, "beta"), note("b", 1, "beta", "Ravi"), note("c", 1, "beta.")]);
    expect(i.all.map((m) => m.notes.length)).toEqual([2, 1]);
    expect(i.of("a")).toBe(i.of("b"));
  });
  it("stand for the page when the words are not there exactly once, or there is no text", () => {
    const i = index([note("twice", 1, "Alpha"), note("gone", 1, "Omega"), note("scan", 3, "Anything"), note("page", 1, null)]);
    expect(i.all.map((m) => [m.page, m.quote, m.notes.map((n) => n.id)])).toEqual([[1, null, ["twice", "gone", "page"]], [3, null, ["scan"]]]);
  });
  it("leave out other revisions, other bytes and pages that are not there", () => {
    expect(index([note("a", 1, "beta", "Asha", { revision: 1 }), note("b", 1, "beta", "Asha", { contentHash: "h1" }), note("c", 0, null), note("d", 4, null), note("e", 1.5, null)]).all).toEqual([]);
  });
  it("say what they are in words", () => {
    const i = index([note("a", 1, "beta"), note("b", 1, "beta", "Ravi"), note("p", 2, null)]);
    expect(i.all.map(markWords)).toEqual(["Mark 1, 2 comments from Asha and Ravi: “beta”", "Mark 2, comment from Asha on page 2"]);
  });
});

describe("finding the words", () => {
  const items = (...strs: string[]) => ({ strs, eol: strs.map(() => true) });
  it("is sure of a passage only when the drawn page has it once", () => {
    expect(onceOnPage(items("The error rate fell to", "two per-", "cent."), "fell to two percent")).toBe(true);
    expect(onceOnPage(items("two", "and two"), "two")).toBe(false);
    expect(onceOnPage(items("two"), "three")).toBe(false);
    expect(onceOnPage(items("two"), "…")).toBe(false);
  });
  it("counts spaces alike", () => {
    expect(rangeIn("  a \n b  c", "b c")).toEqual([6, 10]);
    expect(rangeIn("  a \n b  c", "a b")).toEqual([2, 7]);
    expect(rangeIn("a a", "a")).toBeNull();
    expect(rangeIn("abc", "")).toBeNull();
  });
  it("cuts passages that lie over each other into one line of ranges, over styled runs", () => {
    const { all } = index([note("a", 1, "beta. Gamma"), note("b", 1, "Gamma delta.")]);
    const spans = [{ t: "Alpha beta. Ga" }, { t: "mma", b: true as const }, { t: " delta. End" }];
    expect(noteRanges(spans, all, all[1]?.key ?? null)).toEqual([{ start: 6, end: 17, current: false }, { start: 17, end: 24, current: true }]);
  });
  it("moves markers apart, keeping their order", () => {
    expect(spread([50, 10, 12, 55], 20)).toEqual([50, 10, 30, 70]);
  });
});
