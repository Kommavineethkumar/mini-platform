import { describe, expect, it } from "vitest";
import { SNIPPET_PAD, findInItems, type FindOptions, type PageItems } from "../src/view/find";

const ANY: FindOptions = { matchCase: false, wholeWord: false };
const CASE: FindOptions = { matchCase: true, wholeWord: false };
const WORD: FindOptions = { matchCase: false, wholeWord: true };
const one = (s: string): PageItems => ({ strs: [s], eol: [false] });

describe("findInItems: the plan's cases", () => {
  const it1 = { strs: ["The Needle in a ", "hay", "stack. NEEDLE again; kneedle no"], eol: [false, false, false] };
  it("is case-insensitive by default", () => expect(findInItems(it1, "needle", { matchCase: false, wholeWord: false })).toHaveLength(3));
  it("matches case", () => expect(findInItems(it1, "Needle", { matchCase: true, wholeWord: false })).toHaveLength(1));
  it("whole words only", () => expect(findInItems(it1, "needle", { matchCase: false, wholeWord: true })).toHaveLength(2));
  it("spans items", () => expect(findInItems(it1, "haystack", { matchCase: false, wholeWord: false })[0].ranges)
    .toEqual([{ item: 1, start: 0, end: 3 }, { item: 2, start: 0, end: 5 }]));
  it("joins lines with a space", () => expect(findInItems({ strs: ["end of", "line"], eol: [true, false] }, "of line", { matchCase: false, wholeWord: false })).toHaveLength(1));
  it("folds diacritics and maps offsets back", () => expect(findInItems({ strs: ["Café crème"], eol: [false] }, "creme", { matchCase: false, wholeWord: false })[0].ranges)
    .toEqual([{ item: 0, start: 5, end: 10 }]));
  it("treats special characters literally and never throws", () => {
    expect(findInItems({ strs: ["x a.b*(c y axb"], eol: [false] }, "a.b*(c", { matchCase: false, wholeWord: false })).toHaveLength(1);
    for (const q of ["", "   ", "\\", "[", "(?"]) expect(() => findInItems(it1, q, { matchCase: false, wholeWord: false })).not.toThrow();
    expect(findInItems(it1, "   ", { matchCase: false, wholeWord: false })).toEqual([]);
  });
  it("ordinals count from 0 and matches do not overlap", () => expect(findInItems({ strs: ["aaaa"], eol: [false] }, "aa", { matchCase: false, wholeWord: false }).map(m => m.ordinal)).toEqual([0, 1]));
});

describe("findInItems: a word that a line's end cut", () => {
  const lines = (...strs: string[]): PageItems => ({ strs, eol: strs.map(() => true) });
  const at = (items: PageItems, q: string, o = ANY) => findInItems(items, q, o).map((m) => m.ranges.map((r) => items.strs[r.item]?.slice(r.start, r.end)));
  it("is found whole, with the hyphen in the mark", () => {
    const page = lines("The trans-", "lation of a well-", "known translation.");
    expect(at(page, "translation")).toEqual([["trans-", "lation"], ["translation"]]);
    expect(findInItems(page, "translation", ANY).map((m) => m.ordinal)).toEqual([0, 1]);
    expect(at(page, "translation", WORD)).toHaveLength(2);
    expect(at(page, "well-known")).toEqual([["well-", "known"]]);
    expect(at(page, "trans")).toEqual([["trans"], ["trans"]]);
    expect(findInItems(page, "translation", ANY)[0]?.snippet).toBe("The translation of a wellknown translation.");
  });
  it("is found in a script without spaces", () => {
    expect(at(lines("今日の潮", "位は高い"), "潮位")).toEqual([["潮", "位"]]);
    expect(at(lines("วันนี้น้ำ", "ขึ้นสูง"), "น้ำขึ้น")).toHaveLength(1);
    expect(at(lines("오늘은 물이", "높다"), "물이 높다")).toHaveLength(1);
  });
  it("keeps the hyphen of a name, and leaves a dash alone", () => {
    expect(at(lines("tides -", "and more"), "- and")).toHaveLength(1);
    expect(at(lines("Saint-", "Malo"), "saint-malo")).toEqual([["Saint-", "Malo"]]);
    expect(at(lines("Saint-", "Malo"), "saintmalo")).toEqual([]);
  });
});

describe("findInItems: offsets", () => {
  it("finds Greek final sigma irrespective of case without changing source offsets", () => {
    const text = one("Ο μέσος και ΜΕΣΟΣ.");
    const ranges = [{ item: 0, start: 2, end: 7 }, { item: 0, start: 12, end: 17 }];
    expect(findInItems(text, "ΜΕΣΟΣ", WORD).flatMap(hit => hit.ranges)).toEqual(ranges);
    expect(findInItems(text, "μέσος", WORD).flatMap(hit => hit.ranges)).toEqual(ranges);
    expect(findInItems(text, "μέσος", CASE).flatMap(hit => hit.ranges)).toEqual([ranges[0]]);
  });
  it("covers a character whose fold differs from its lower case", () =>
    expect(findInItems(one("İstanbul"), "istanbul", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 8 }]));
  it("counts an astral character before the match as two units", () =>
    expect(findInItems(one("😀 needle"), "needle", ANY)[0].ranges).toEqual([{ item: 0, start: 3, end: 9 }]));
  it("finds an astral query and covers both of its units", () =>
    expect(findInItems(one("a😀b"), "😀", ANY)[0].ranges).toEqual([{ item: 0, start: 1, end: 3 }]));
});

describe("findInItems: combining marks", () => {
  const decomposed = one("café bar");
  it("finds decomposed text by the bare letters and keeps the mark in the range", () =>
    expect(findInItems(decomposed, "cafe", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 5 }]));
  it("finds decomposed text by a precomposed query", () =>
    expect(findInItems(decomposed, "café", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 5 }]));
  it("finds decomposed text by a decomposed query", () =>
    expect(findInItems(decomposed, "café", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 5 }]));
  it("ignores accents when matching case: a precomposed query finds decomposed text", () =>
    expect(findInItems(decomposed, "café", CASE)[0].ranges).toEqual([{ item: 0, start: 0, end: 5 }]));
  it("ignores accents when matching case: a precomposed query finds precomposed text", () =>
    expect(findInItems(one("café bar"), "café", CASE)[0].ranges).toEqual([{ item: 0, start: 0, end: 4 }]));
  it("ignores accents when matching case: a precomposed query finds plain text", () =>
    expect(findInItems(one("cafe bar"), "café", CASE)[0].ranges).toEqual([{ item: 0, start: 0, end: 4 }]));
  it("ignores accents when matching case: a bare query takes the mark into the range", () =>
    expect(findInItems(decomposed, "cafe", CASE)[0].ranges).toEqual([{ item: 0, start: 0, end: 5 }]));
  it("keeps letter case when matching case with accents", () =>
    expect(findInItems(one("café bar"), "Café", CASE)).toEqual([]));
  it("reads a marked letter before the match as a letter for whole words", () =>
    expect(findInItems(one("éneedle"), "needle", WORD)).toEqual([]));
  it("leaves a mark after white space on its own", () => {
    expect(findInItems(one("a ́b"), "́", ANY).map(m => m.ranges)).toEqual([[{ item: 0, start: 2, end: 3 }]]);
    expect(findInItems(one("a ́b"), "a b", ANY)).toEqual([]);
  });
  it("joins the last mark of the accent range to its letter", () =>
    expect(findInItems(one("e\u036f"), "e", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 2 }]));
  it("joins a mark to punctuation it follows", () =>
    expect(findInItems(one(".\u0301"), ".", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 2 }]));
  it("keeps a mark after punctuation out of words", () =>
    expect(findInItems(one(".\u0301y"), "y", WORD).map(m => m.ranges)).toEqual([[{ item: 0, start: 2, end: 3 }]]));
  it("leaves a mark after white space in the query on its own", () =>
    expect(findInItems(one("a b"), "a \u0301", ANY)).toEqual([]));
  it("finds an accent-only query only where the accent stands on its own", () => {
    expect(findInItems(one("e\u0301 \u0301x"), "\u0301", ANY).map(m => m.ranges)).toEqual([[{ item: 0, start: 3, end: 4 }]]);
    expect(findInItems(one("e\u0301 \u0301x"), "\u0301", CASE).map(m => m.ranges)).toEqual([[{ item: 0, start: 3, end: 4 }]]);
  });
});

describe("findInItems: white space", () => {
  it("matches a space and a line end as one space", () =>
    expect(findInItems({ strs: ["end of ", "line"], eol: [true, false] }, "of line", ANY)[0].ranges)
      .toEqual([{ item: 0, start: 4, end: 6 }, { item: 1, start: 0, end: 4 }]));
  it("matches a run of spaces in one item as one space", () =>
    expect(findInItems(one("of  line"), "of line", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 8 }]));
  it("collapses runs inside the query", () =>
    expect(findInItems(one("of line"), "of \t line", ANY)[0].ranges).toEqual([{ item: 0, start: 0, end: 7 }]));
  it("gives no range to an item that is only white space", () =>
    expect(findInItems({ strs: ["of", " ", "line"], eol: [false, false, false] }, "of line", ANY)[0].ranges)
      .toEqual([{ item: 0, start: 0, end: 2 }, { item: 2, start: 0, end: 4 }]));
});

describe("findInItems: ranges", () => {
  it("leaves the added line-end space out of both ranges", () =>
    expect(findInItems({ strs: ["hay", "stack"], eol: [true, false] }, "hay stack", ANY)[0].ranges)
      .toEqual([{ item: 0, start: 0, end: 3 }, { item: 1, start: 0, end: 5 }]));
  it("gives no range to an empty item inside the match", () =>
    expect(findInItems({ strs: ["hay", "", "stack"], eol: [false, false, false] }, "haystack", ANY)[0].ranges)
      .toEqual([{ item: 0, start: 0, end: 3 }, { item: 2, start: 0, end: 5 }]));
});

describe("findInItems: whole words", () => {
  it("does not take an item border for a word edge", () =>
    expect(findInItems({ strs: ["hay", "stack"], eol: [false, false] }, "hay", WORD)).toEqual([]));
  it("takes a line end for a word edge", () =>
    expect(findInItems({ strs: ["hay", "stack"], eol: [true, false] }, "hay", WORD)).toHaveLength(1));
  it("is blocked by a digit", () => expect(findInItems(one("needle2"), "needle", WORD)).toEqual([]));
  it("is allowed by punctuation", () => expect(findInItems(one("(needle)"), "needle", WORD)).toHaveLength(1));
  it("is allowed by the page edges", () => expect(findInItems(one("needle"), "needle", WORD)).toHaveLength(1));
  it("is blocked by a letter outside ASCII", () => expect(findInItems(one("éneedle"), "needle", WORD)).toEqual([]));
});

describe("findInItems: scan order", () => {
  it("finds the second word after the first fails", () =>
    expect(findInItems(one("aaa aa"), "aa", WORD).map(m => m.ranges)).toEqual([[{ item: 0, start: 4, end: 6 }]]));
  it("retries one character after a failed candidate", () =>
    expect(findInItems(one("ba.a.a"), "a.a", WORD).map(m => m.ranges)).toEqual([[{ item: 0, start: 3, end: 6 }]]));
  it("numbers matches in text order", () =>
    expect(findInItems({ strs: ["The Needle in a ", "hay", "stack. NEEDLE again; kneedle no"], eol: [false, false, false] }, "needle", ANY)
      .map(m => [m.ordinal, m.ranges])).toEqual([
      [0, [{ item: 0, start: 4, end: 10 }]],
      [1, [{ item: 2, start: 7, end: 13 }]],
      [2, [{ item: 2, start: 22, end: 28 }]],
    ]));
});

describe("findInItems: snippets", () => {
  it("pads a match in a long item on both sides", () => {
    const snippet = findInItems(one(`${"a".repeat(60)} needle ${"b".repeat(60)}`), "needle", ANY)[0].snippet;
    expect(SNIPPET_PAD).toBe(40);
    expect(snippet).toBe(`…${"a".repeat(39)} needle ${"b".repeat(39)}…`);
  });
  it("has no ellipsis at the page's start or end and keeps case and accents", () =>
    expect(findInItems(one("Ünïcode Café: the NEEDLE"), "needle", ANY)[0].snippet).toBe("Ünïcode Café: the NEEDLE"));
  it("shows a line break as one space", () =>
    expect(findInItems({ strs: ["first line", "second needle"], eol: [true, false] }, "needle", ANY)[0].snippet).toBe("first line second needle"));
  it("trims white space at a cut", () =>
    expect(findInItems(one(`ab ${"c".repeat(39)}needle`), "needle", ANY)[0].snippet).toBe(`…${"c".repeat(39)}needle`));
  it("does not split a surrogate pair at the front cut", () =>
    expect(findInItems(one(`${"😀".repeat(30)}xneedle`), "needle", ANY)[0].snippet).toBe(`…${"😀".repeat(19)}xneedle`));
  it("does not split a surrogate pair at the back cut", () =>
    expect(findInItems(one(`needlex${"😀".repeat(30)}`), "needle", ANY)[0].snippet).toBe(`needlex${"😀".repeat(19)}…`));
  it("shows a long match as its first 200 characters", () => {
    const z = "z".repeat(250);
    expect(findInItems(one(`pre ${z} post`), z, ANY)[0].snippet).toBe(`${"z".repeat(200)}…`);
  });
  it("leaves the page's leading white space out of the context", () =>
    expect(findInItems(one(`   ${"c".repeat(40)}needle`), "needle", ANY)[0].snippet).toBe(`${"c".repeat(40)}needle`));
  it("does not split a surrogate pair at the cut of a long match", () => {
    const long = `${"z".repeat(199)}😀${"z".repeat(10)}`;
    expect(findInItems(one(long), long, ANY)[0].snippet).toBe(`${"z".repeat(199)}…`);
  });
  it("does not cut between a letter and its accent before the match", () =>
    expect(findInItems(one(`ab́${"c".repeat(39)}needle`), "needle", ANY)[0].snippet).toBe(`…${"c".repeat(39)}needle`));
  it("does not cut between a letter and its accent after the match", () =>
    expect(findInItems(one(`needle${"c".repeat(39)}ézz`), "needle", ANY)[0].snippet).toBe(`needle${"c".repeat(39)}…`));
  it("does not cut between a letter and its accent in a long match", () =>
    expect(findInItems(one(`y ${"z".repeat(199)}ézzz`), `${"z".repeat(199)}ezzz`, ANY)[0].snippet).toBe(`${"z".repeat(199)}…`));
  it("keeps the cut when the accents run past the window", () =>
    expect(findInItems(one(`z${"́".repeat(250)}`), "z", ANY)[0].snippet).toBe(`z${"́".repeat(199)}…`));
  it("does not start the context on a stray accent", () =>
    expect(findInItems(one(`yyyyyyyyyy ́${"z".repeat(38)}needle`), "needle", ANY)[0].snippet)
      .toBe(`…${"z".repeat(38)}needle`));
  it("does not end the context on a stray accent", () =>
    expect(findInItems(one(`needle${"z".repeat(38)} ́zz`), "needle", ANY)[0].snippet)
      .toBe(`needle${"z".repeat(38)}…`));
  it("does not end a long match on a stray accent", () => {
    const long = `${"z".repeat(198)} ́zz`;
    expect(findInItems(one(long), long, ANY)[0].snippet).toBe(`${"z".repeat(198)}…`);
  });
  it("keeps a letter's accent that ends the context", () =>
    expect(findInItems(one(`needle${"z".repeat(38)}ézz`), "needle", ANY)[0].snippet)
      .toBe(`needle${"z".repeat(38)}é…`));
  it("does not split a surrogate pair whose accent is at the cut", () =>
    expect(findInItems(one(`needle${"z".repeat(38)}\u{1F600}́zz`), "needle", ANY)[0].snippet)
      .toBe(`needle${"z".repeat(38)}…`));
  it("keeps a stray accent at the start of the page", () =>
    expect(findInItems(one("́ needle"), "needle", ANY)[0].snippet).toBe("́ needle"));
  it("keeps a stray accent at the end of the page", () =>
    expect(findInItems(one("needle ́"), "needle", ANY)[0].snippet).toBe("needle ́"));
});

describe("findInItems: input that is wrong", () => {
  it("reads a missing line end as false", () =>
    expect(findInItems({ strs: ["hay", "stack"], eol: [] }, "haystack", ANY)).toHaveLength(1));
  it("ignores extra line ends", () =>
    expect(findInItems({ strs: ["hay"], eol: [true, true, true] }, "hay", ANY)[0].snippet).toBe("hay"));
  it("reads a non-string item as empty", () =>
    expect(findInItems({ strs: ["nee", 5 as unknown as string, "dle"], eol: [false, false, false] }, "needle", ANY)[0].ranges)
      .toEqual([{ item: 0, start: 0, end: 3 }, { item: 2, start: 0, end: 3 }]));
  it("finds nothing on an empty page", () => expect(findInItems({ strs: [], eol: [] }, "a", ANY)).toEqual([]));
  it("never throws", () => {
    const bad = [null, undefined, {}, { strs: "abc", eol: null }, { strs: [null, undefined, {}], eol: "x" }, { strs: ["\uD800 \uDFFF"], eol: [false] }];
    for (const items of bad) for (const q of ["a", "\uD800", undefined, 3]) for (const opts of [ANY, WORD, CASE, undefined])
      expect(() => findInItems(items as unknown as PageItems, q as unknown as string, opts as unknown as FindOptions)).not.toThrow();
  });
});

describe("findInItems: cost", () => {
  it("finds a one-character query everywhere on a 200 000 character page", () => {
    const items: PageItems = { strs: Array.from({ length: 2000 }, () => "a".repeat(100)), eol: Array.from({ length: 2000 }, () => false) };
    expect(findInItems(items, "a", ANY)).toHaveLength(200_000);
  });
});

describe("findInItems: long runs of accents", () => {
  const marks = "\u0301".repeat(200_000);
  for (const [mode, opts] of [["matching case", { matchCase: true, wholeWord: true }], ["ignoring case", WORD]] as const) {
    it(`treats a letter's 200 000 accents as part of its word, ${mode}`, () =>
      expect(findInItems(one(`a${marks}b`), "b", opts)).toEqual([]));
    it(`ends a letter's word at the space after its 200 000 accents, ${mode}`, () =>
      expect(findInItems(one(`a${marks} b`), "b", opts).map(m => m.ranges)).toEqual([
        [{ item: 0, start: 200_002, end: 200_003 }],
      ]));
    it(`takes a letter's 200 000 accents into a whole-word match, ${mode}`, () =>
      expect(findInItems(one(`a${marks}`), "a", opts).map(m => m.ranges)).toEqual([
        [{ item: 0, start: 0, end: 200_001 }],
      ]));
  }
});
