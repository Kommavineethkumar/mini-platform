// Read to here (Labs; src/sitting/): the ruler, where the ribbon catches, what it says, what comes next, the pace and what is kept.
import { describe, expect, it } from "vitest";
import type { OutlineItem } from "../src/reading/queries";
import { wordsLeftByPage } from "../src/readingProgress";
import {
  chapterOn, chaptersOf, cut, endingAt, farOn, firstStop, fitted, hungLength, keepSitting, MAX_KEPT, minutesWord, namesOf, nextStop, placeOn, readSittings, rulerOf, sitKey, sittingId,
  sittingPath, sittingTitle, startsLow, stepStop, stopAt, stopLine, stopWords, swell, taskOf, ticksOf, toGo, waitAtStop, wordsByPage, wordsIn, writeSittings, type Doc, type Sitting,
} from "../src/sitting/model";
import { ENOUGH, NO_PACE, paceOf, readPace, withPage } from "../src/sitting/pace";
import { modelOf } from "./labs-kit";

const o = (title: string, page: number, level = 1): OutlineItem => ({ title, page, level, source: "pdf" });
const PAPER = [o("Introduction", 1), o("Methods", 4), o("Sampling", 6, 2), o("Results", 11), o("Discussion", 19)];
const chapters = chaptersOf(PAPER, 24);
const even = (pages: number, words = 230) => new Array<number>(pages).fill(words);
const doc = (extra: Partial<Doc> = {}): Doc => ({ pages: 24, words: even(24), pace: 230, chapters, label: String, ...extra });

describe("words and minutes", () => {
  it("takes the words of each page back out of what is left, and nothing out of a scan", () => {
    const left = wordsLeftByPage([{ pageNumber: 1, text: "a b c" }, { pageNumber: 2, text: "" }, { pageNumber: 3, text: "d e" }], 3);
    expect(wordsByPage(left)).toEqual([3, 0, 2]);
    expect(wordsByPage([0, 0])).toBeNull();
    expect(wordsByPage([])).toBeNull();
    expect(wordsByPage(null)).toBeNull();
    expect(wordsIn([3, 0, 2], 2, 9)).toBe(2);
    expect(wordsIn([3, 0, 2], 0, 1)).toBe(3);
  });
  it("says minutes as a person would", () => {
    expect([0.2, 1, 21.6, 59.6, 60, 80, 120].map(minutesWord)).toEqual(["under 1 min", "1 min", "22 min", "1 hr", "1 hr", "1 hr 20 min", "2 hr"]);
  });
});

describe("chapters", () => {
  it("goes by the top level, and by the levels under it only while there are few", () => {
    expect(chapters.map((c) => [c.title, c.from, c.end])).toEqual([["Introduction", 1, 3], ["Methods", 4, 10], ["Results", 11, 18], ["Discussion", 19, 24]]);
    const book = chaptersOf([o("The book", 1), o("One", 2, 2), o("Two", 9, 2), o("Three", 15, 2), o("Deep", 16, 3)], 20);
    expect(book.map((c) => [c.title, c.end])).toEqual([["The book", 20], ["One", 8], ["Two", 14], ["Three", 20]]);
  });
  it("names the outermost one that ends on a page, and the innermost one a page is in", () => {
    const nested = chaptersOf([o("Part I", 1), o("One", 1, 2), o("Two", 5, 2), o("Part II", 9)], 12);
    expect(nested.map((c) => c.title)).toEqual(["Part I", "One", "Two", "Part II"]);
    expect(endingAt(nested, 8)?.title).toBe("Part I");
    expect(chapterOn(nested, 6)?.title).toBe("Two");
    expect(endingAt(nested, 7)).toBeNull();
    expect(chapterOn([], 7)).toBeNull();
  });
  it("ends a chapter on the page the next one begins on, when that begins part of the way down", () => {
    const model = modelOf(["# Methods", "We measured."], ["More of the methods.", "And more still of them.", "Even more of them.", "# Results", "They were good."], ["The end of it."]);
    expect(startsLow(model.pages[1], "Results")).toBe(true);
    expect(startsLow(model.pages[0], "Methods")).toBe(false);
    expect(startsLow(model.pages[1], "2 Results")).toBe(true);
    expect(startsLow(model.pages[1], "Not there")).toBe(false);
    expect(startsLow(undefined, "Results")).toBe(false);
    const got = chaptersOf([o("Methods", 1), o("Results", 2), o("Notes", 3)], 3, (n) => model.pages[n - 1]);
    expect(got.map((c) => [c.title, c.before, c.end])).toEqual([["Methods", 0, 2], ["Results", 2, 2], ["Notes", 2, 3]]);
  });
  it("leaves out bookmarks that point nowhere", () => {
    expect(chaptersOf([o("Out", 99), o(" ", 1), o("Zero", 0), o("Half", 1.5)], 10)).toEqual([]);
  });
});

describe("the ruler", () => {
  it("is weighted by words: a long page takes the room of its reading time", () => {
    const r = rulerOf([88, 188, 88, 888], 4, 1, 500);
    expect(r).toMatchObject({ from: 1, last: 4 });
    expect(r.at.map((x) => Math.round(x * 100))).toEqual([8, 23, 31, 100]); // each page's words and 12 more
    expect(placeOn(r, 2)).toBeCloseTo(300 / 1300);
    expect(placeOn(r, null)).toBe(0);
    expect(placeOn(r, 99)).toBe(1);
  });
  it("begins at the page being read and holds one sitting: two hours at most, less in a short window, more when the ribbon hangs further", () => {
    const words = even(500);
    expect(rulerOf(words, 500, 10, 580).last).toBe(9 + 114);
    expect(rulerOf(words, 500, 10, 200).last - 9).toBeLessThan(rulerOf(words, 500, 10, 580).last - 9);
    expect(rulerOf(words, 500, 10, 580, 230, 200).last).toBe(200);
    expect(rulerOf(words, 500, 498, 580).last).toBe(500);
    expect(rulerOf(words, 500, 500, 580)).toEqual({ from: 500, last: 500, at: [1] });
    // One page longer than a sitting is still on it.
    expect(rulerOf([99_000, 10], 2, 1, 580)).toEqual({ from: 1, last: 1, at: [1] });
  });
  it("gives a scan's pages equal room", () => {
    expect(rulerOf(null, 4, 1, 580).at).toEqual([0.25, 0.5, 0.75, 1]);
    expect(rulerOf(null, 900, 1, 580).last).toBe(60);
  });

  const r = rulerOf(even(24), 24, 1, 480), H = 480; // 20 px a page
  it("marks the nearest page end, catches softly on a chapter's end, and comes off at the very top", () => {
    expect(stopAt(r, 101, H, [])).toBe(5);
    expect(stopAt(r, 112, H, [])).toBe(6);
    // Methods ends on page 10, at 200 px.
    expect(stopAt(r, 192, H, chapters)).toBe(10);
    expect(stopAt(r, 208, H, chapters)).toBe(10);
    expect(stopAt(r, 211, H, chapters)).toBe(11);
    expect(stopAt(r, 9, H, chapters)).toBeNull();
    expect(stopAt(r, -40, H, chapters)).toBeNull();
    expect(stopAt(r, 11, H, chapters)).toBe(1);
    expect(stopAt(r, 5000, H, chapters)).toBe(24);
  });
  it("catches on the nearer of two chapter ends", () => {
    const two = chaptersOf([o("A", 1), o("B", 5), o("C", 6)], 24);
    expect(stopAt(r, 88, H, two)).toBe(4);
    expect(stopAt(r, 93, H, two)).toBe(5);
  });
  it("goes by page with the arrows, by chapter with Page Up and Page Down, and off at Home", () => {
    const by = (stop: number | null, key: string) => stepStop(r, stop, key, chapters);
    expect([by(3, "ArrowDown"), by(3, "ArrowRight"), by(3, "ArrowUp"), by(3, "ArrowLeft")]).toEqual([4, 4, 2, 2]);
    expect([by(null, "ArrowDown"), by(1, "ArrowUp"), by(null, "ArrowUp"), by(24, "ArrowDown")]).toEqual([1, null, null, 24]);
    expect([by(4, "PageDown"), by(10, "PageDown"), by(24, "PageDown"), by(null, "PageDown")]).toEqual([10, 18, 24, 3]);
    expect([by(12, "PageUp"), by(10, "PageUp"), by(2, "PageUp")]).toEqual([10, 3, null]);
    expect([by(5, "Home"), by(5, "End"), by(5, "a")]).toEqual([null, 24, undefined]);
    expect(stepStop(r, 5, "PageDown", [])).toBe(24);
  });
  it("draws a tick a page, thinned where they would touch, and always the last", () => {
    expect(ticksOf(r, H)).toHaveLength(25);
    const dense = ticksOf(rulerOf(even(100, 1), 100, 1, 100), 100);
    expect(dense.length).toBeLessThan(40);
    expect(dense.at(-1)?.page).toBe(100);
  });
  it("names the chapters that begin on it, never under the slip nor on top of each other", () => {
    expect(namesOf(r, H, chapters, 0)).toEqual([{ y: 60, title: "Methods" }, { y: 200, title: "Results" }, { y: 360, title: "Discussion" }]);
    expect(namesOf(r, H, chapters, 200).map((n) => n.title)).toEqual(["Methods", "Discussion"]);
    const close = chaptersOf(Array.from({ length: 24 }, (_, i) => o(`S${i + 1}`, i + 1)), 24), at = namesOf(rulerOf(even(24), 24, 1, 240), 240, close, 100).map((n) => n.y);
    for (let i = 1; i < at.length; i++) expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(18);
  });
  it("swells round the ribbon and is flat away from it", () => {
    expect(swell(0, 26)).toBe(1);
    expect(swell(-13, 26)).toBe(swell(13, 26));
    expect(swell(200, 26)).toBeLessThan(0.001);
  });
});

describe("the first stop offered", () => {
  it("is the end of the first chapter that makes a sitting, or about 25 minutes on", () => {
    const words = even(24, 460), r = rulerOf(words, 24, 1, 580); // 2 min a page
    expect(firstStop(r, words, 230, chapters)).toBe(10); // Introduction is 6 min, Methods ends at 20
    expect(firstStop(r, words, 230, [])).toBe(13);
    expect(firstStop(rulerOf(words, 24, 23, 580), words, 230, chapters)).toBe(24);
    expect(firstStop(rulerOf(null, 24, 1, 580), null, 230, [])).toBe(10);
  });
});

describe("what it says", () => {
  it("says where, how many pages and how long", () => {
    expect(stopLine(doc(), 4, 10)).toBe("To the end of Methods · 7 pages · about 7 min");
    expect(stopLine(doc(), 10, 10)).toBe("To the end of Methods · 1 page · about 1 min");
    expect(stopLine(doc(), 4, 12)).toBe("To p. 12, in Results · 9 pages · about 9 min");
    expect(stopLine(doc({ chapters: [] }), 4, 12)).toBe("To p. 12 · 9 pages · about 9 min");
    expect(stopLine(doc(), 4, 24)).toBe("To the end · 21 pages · about 21 min");
    expect(stopLine(doc(), 4, null)).toBe("No ribbon");
    expect(stopLine(doc({ words: even(24, 10) }), 4, 5)).toContain("· under 1 min");
    expect(stopLine(doc({ words: null }), 4, 10)).toBe("To the end of Methods · 7 pages");
    expect(stopWords(doc({ label: (n) => `x${n}`, chapters: [] }), 4, 5)).toBe("To p. x5 · 2 pages");
  });
  it("counts down on the ribbon", () => {
    expect(toGo(doc(), 4, 10)).toBe("7 min to go");
    expect(toGo(doc({ words: even(24, 20) }), 10, 10)).toBe("Under 1 min to go");
    expect(toGo(doc({ words: null }), 9, 10)).toBe("2 pages to go");
    expect(toGo(doc(), 14, 10)).toBe("p. 10");
  });
  it("draws in as the stop comes near, within a small window's room", () => {
    expect(hungLength(1, 800)).toBeGreaterThan(hungLength(0.5, 800));
    expect(hungLength(0.5, 800)).toBeGreaterThan(hungLength(0, 800));
    expect(hungLength(7, 800)).toBe(hungLength(1, 800));
    expect(hungLength(1, 300)).toBeLessThan(200);
    expect(hungLength(1, 0)).toBe(hungLength(0, 800));
  });
  it("makes one line of a title, within what Schedule takes", () => {
    expect(sittingTitle("Deal", "24")).toBe("Read “Deal” to p. 24");
    const long = sittingTitle("A very long title ".repeat(20), "xxiv");
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("…” to p. xxiv")).toBe(true);
    expect(sittingTitle("a\u202eb\u0000\nc", "2")).toBe("Read “a b c” to p. 2");
    expect(sittingTitle(" ", "2")).toBe("Read “PDF” to p. 2");
    expect(cut("😀😀😀", 4)).toBe("😀…");
  });
});

describe("what comes next", () => {
  it("goes on to the end of the chapter there", () => {
    expect(nextStop(10, 24, even(24), 230, chapters, 7)).toEqual({ from: 11, stop: 18, label: "Results · 8 min" });
    expect(nextStop(12, 24, even(24), 230, chapters, 7)).toEqual({ from: 13, stop: 18, label: "the rest of Results · 6 min" });
    expect(nextStop(24, 24, even(24), 230, chapters, 7)).toBeNull();
    expect(nextStop(10, 24, null, 230, chapters, 7)?.label).toBe("Results");
  });
  it("takes as much again when there are no chapters, or that one is long", () => {
    expect(nextStop(10, 24, even(24), 230, [], 7)).toEqual({ from: 11, stop: 17, label: "the next 7 pages · 7 min" });
    expect(nextStop(10, 24, even(24, 2300), 230, chapters, 3)).toMatchObject({ from: 11, stop: 13 });
    expect(nextStop(23, 24, even(24), 230, [], 7)).toEqual({ from: 24, stop: 24, label: "the next page · 1 min" });
  });
});

describe("reaching the stop", () => {
  it("counts turned pages as read, two at a time side by side, and not a jump", () => {
    expect([farOn(4, 5), farOn(4, 6), farOn(4, 7), farOn(4, 2)]).toEqual([5, 6, 4, 4]);
  });
  it("waits a good part of the page's reading time, less the time already on it", () => {
    expect(waitAtStop(230, 230, 0)).toBe(24_000);
    expect(waitAtStop(230, 230, 20_000)).toBe(4000);
    expect(waitAtStop(230, 230, 60_000)).toBe(700);
    expect(waitAtStop(9000, 230, 0)).toBe(40_000);
    expect(waitAtStop(0, 230, 0)).toBe(700);
    expect(waitAtStop(null, 230, 0)).toBe(4000);
  });
});

describe("the person's pace", () => {
  const many = (n: number, words: number, ms: number) => Array.from({ length: n }).reduce<typeof NO_PACE>((p) => withPage(p, words, ms), NO_PACE);
  it("is the everyday one until enough is read, then their own, within reason", () => {
    expect(paceOf(NO_PACE)).toBe(230);
    expect(paceOf(many(9, 300, 60_000))).toBe(230);
    expect(paceOf(many(ENOUGH / 300, 300, 60_000))).toBe(300);
    expect(paceOf(many(40, 300, 30_600))).toBe(450);
    expect(paceOf(many(40, 90, 60_000))).toBe(120);
  });
  it("takes no sample from leafing, a break or a page of pictures", () => {
    for (const [words, ms] of [[20, 9000], [300, 3000], [300, 11 * 60_000], [90, 9 * 60_000], [Number.NaN, 9000], [300, Number.NaN]] as const) expect(withPage(NO_PACE, words, ms)).toBe(NO_PACE);
  });
  it("forgets slowly, and stays small", () => {
    let p = many(60, 300, 60_000);
    expect(p.words).toBeLessThanOrEqual(12_000);
    for (let i = 0; i < 200; i++) p = withPage(p, 300, 90_000);
    expect(paceOf(p)).toBeGreaterThanOrEqual(199);
    expect(paceOf(p)).toBeLessThan(215);
  });
  it("reads back only what makes sense", () => {
    expect(readPace({ words: 5000, ms: 1_200_000 })).toEqual({ words: 5000, ms: 1_200_000 });
    for (const bad of [null, 3, {}, { words: "5", ms: 3 }, { words: -1, ms: 3 }, { words: 5000, ms: 1 }, { words: 9e9, ms: 9e9 }]) expect(readPace(bad)).toBe(NO_PACE);
  });
});

describe("what is kept", () => {
  const s = (extra: Partial<Sitting> = {}): Sitting => ({ id: "abcdefghij12", path: "a.pdf", title: "A", from: 1, stop: 9, at: 1000, far: 1, ...extra });
  it("comes back as it was, by workspace", () => {
    const one = s({ event: { id: "e1", version: 3, start: 10, end: 20 }, past: ["zzzzzzzzzzzz"] }), two = s({ id: sittingId(), path: "b.pdf", done: true });
    expect(readSittings(JSON.parse(JSON.stringify(writeSittings([one, two]))))).toEqual([one, two]);
    expect(sitKey("acct/ws a")).toBe("mini.reader.sitting.v1:acct%2Fws%20a");
    expect(taskOf(one)).toBe("sit:abcdefghij12");
  });
  it("leaves out what does not read as a sitting, and keeps the rest", () => {
    for (const bad of [undefined, null, 4, "x", [], { items: 3 }]) expect(readSittings(bad)).toEqual([]);
    const items = [null, s({ id: "no" }), s({ stop: 0 }), s({ stop: 1.5 }), s({ from: 10 }), s({ at: Number.NaN }), s({ path: "" }), s({ path: "x".repeat(2000) }), { ...s(), far: "9", event: { id: "", start: 1, end: 2 }, past: [3, "no"], title: 4, extra: "gone" }, s({ stop: 4 })];
    expect(readSittings({ items })).toEqual([{ id: "abcdefghij12", path: "a.pdf", title: "", from: 1, stop: 9, at: 1000, far: 1 }]);
    expect(readSittings({ items: [{ ...s(), event: { id: "e", start: 20, end: 10 } }] })[0]?.event).toBeUndefined();
  });
  it("has one for a PDF, the latest first, and no more than its share", () => {
    let items: Sitting[] = [];
    for (let i = 0; i < MAX_KEPT + 5; i++) items = keepSitting(items, s({ id: `abcdefghi${100 + i}`, path: `${i}.pdf` }));
    expect(items).toHaveLength(MAX_KEPT);
    expect(items[0]?.path).toBe(`${MAX_KEPT + 4}.pdf`);
    expect(keepSitting(items, s({ path: `${MAX_KEPT + 4}.pdf` }))).toHaveLength(MAX_KEPT);
  });
  it("still finds the PDF of a sitting that another took the place of", () => {
    let items = keepSitting([], s({ id: "aaaaaaaaaaaa" }));
    items = keepSitting(items, s({ id: "bbbbbbbbbbbb" }));
    items = keepSitting(items, s({ id: "cccccccccccc" }));
    expect(items).toHaveLength(1);
    expect(items[0]?.past).toEqual(["bbbbbbbbbbbb", "aaaaaaaaaaaa"]);
    expect(["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc", "dddddddddddd"].map((id) => sittingPath(items, id))).toEqual(["a.pdf", "a.pdf", "a.pdf", null]);
    for (let i = 0; i < 20; i++) items = keepSitting(items, s({ id: `abcdefghi${100 + i}` }));
    expect(items[0]?.past).toHaveLength(8);
  });
  it("fits a PDF that has become shorter", () => {
    expect(fitted(s(), 6)?.stop).toBe(6);
    expect(fitted(s({ from: 7 }), 6)).toBeNull();
    expect(fitted(undefined, 6)).toBeNull();
    const same = s();
    expect(fitted(same, 9)).toBe(same);
  });
  it("makes ids Schedule takes", () => {
    expect(sittingId()).toMatch(/^[a-z0-9]{12}$/);
    expect(sittingId(() => 0.999)).toBe("z".repeat(12));
  });
});
