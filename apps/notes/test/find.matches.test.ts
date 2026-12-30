// "Find and replace in a note" (labs): the matches in a text and the changes that replace them.
import { describe, expect, it } from "vitest";
import { boxText, countWords, differs, findAll, matchBeside, matchFrom, moved, replaceEvery, replaceOne, seedFrom, type Change } from "../src/find/matches";

const words = (text: string, query: string, matchCase = false) => findAll(text, query, matchCase).map((m) => text.slice(m.from, m.to));
const put = (text: string, c: Change | null) => (c ? text.slice(0, c.from) + c.insert + text.slice(c.to) : text);

describe("finding", () => {
  it("takes the words as typed, in any case unless asked", () => {
    expect(words("Tea, tea and TEA", "tea")).toEqual(["Tea", "tea", "TEA"]);
    expect(words("Tea, tea and TEA", "tea", true)).toEqual(["tea"]);
    expect(words("3.50 or 3x50 (a+b) [x] $1 a\\b", "3.50")).toEqual(["3.50"]);
    for (const q of ["(a+b)", "[x]", "$1", "a\\b", "- ", "/"]) expect(words(`one ${q} two`, q)).toEqual([q]);
    expect(findAll("anything", "", false)).toEqual([]);
    expect(findAll("aaaa", "aa", false)).toEqual([{ from: 0, to: 2 }, { from: 2, to: 4 }]);
  });
  it("keeps the text's own offsets where a capital is longer or a letter is stored in two pieces", () => {
    expect(findAll("İİİ tea", "tea", false)).toEqual([{ from: 4, to: 7 }]);
    expect(words("cafe\u0301 and caf\u00e9", "caf\u00e9")).toEqual(["cafe\u0301", "caf\u00e9"]);
    expect(words("🌱 seed 🌱", "🌱")).toEqual(["🌱", "🌱"]);
  });
  it("never takes half of an accented letter, however it is stored", () => {
    expect(words("cafe cafe\u0301 caf\u00e9", "cafe")).toEqual(["cafe"]);
    const text = "Rene\u0301 went";
    expect(put(text, replaceEvery(text, findAll(text, "e", false), "o"))).toBe("Rone\u0301 wont");
    expect(words("\u2764\ufe0f", "\u2764")).toEqual(["\u2764"]);
  });
  it("is quick in a long note", () => {
    const long = "the plan for the week and the rest of it. ".repeat(1300), t0 = performance.now();
    expect(findAll(long, "e", false).length).toBeGreaterThan(5000);
    expect(performance.now() - t0).toBeLessThan(100);
  });
});

describe("where the person is", () => {
  const m = findAll("tea x tea x tea", "tea", false); // 0, 6, 12
  it("starts at the caret, goes on and comes round", () => {
    expect([0, 1, 6, 7, 13].map((at) => matchFrom(m, at))).toEqual([0, 1, 1, 2, 0]);
    expect(matchFrom([], 3)).toBe(-1);
    expect([matchBeside(m, 9, 1), matchBeside(m, 9, -1), matchBeside(m, 3, -1), matchBeside(m, 15, 1), matchBeside([], 0, -1)]).toEqual([2, 0, 2, 0, -1]);
    expect([countWords(2, 12), countWords(-1, 0)]).toEqual(["3 of 12", "No matches"]);
  });
  it("moves with what is typed before it, not with what is typed after", () => {
    expect(differs("one two", "one big two")).toEqual({ from: 4, removed: 0, added: "big " });
    expect(moved(4, differs("one two", "one big two"))).toBe(8);
    expect(moved(4, differs("one two", "one two three"))).toBe(4);
    expect(moved(6, differs("one two", "ne two"))).toBe(5);
    expect(differs("aaa", "aa")).toEqual({ from: 2, removed: 1, added: "" });
    expect(differs("same", "same")).toEqual({ from: 4, removed: 0, added: "" });
  });
});

describe("replacing", () => {
  it("puts in exactly what was typed, once or everywhere, and leaves the rest", () => {
    const text = "# Tea\n\ntea and more tea.";
    const all = findAll(text, "tea", false);
    expect(put(text, replaceEvery(text, all, "$& cake"))).toBe("# $& cake\n\n$& cake and more $& cake.");
    expect(put(text, replaceEvery(text, all, ""))).toBe("# \n\n and more .");
    const second = all[1];
    if (!second) throw new Error("no second match");
    expect(replaceOne(second, "coffee")).toEqual({ from: 7, to: 10, insert: "coffee", selFrom: 13, selTo: 13 });
    expect(replaceEvery(text, [], "x")).toBeNull();
    const every = replaceEvery("ab cat dog cat yz", findAll("ab cat dog cat yz", "cat", false), "cow");
    expect(every).toEqual({ from: 3, to: 14, insert: "cow dog cow", selFrom: 14, selTo: 14 });
  });
  it("reads a text as the box holds it, and only looks for a few chosen words", () => {
    expect(boxText("a\r\nb\rc")).toBe("a\nb\nc");
    expect([seedFrom("two words"), seedFrom("two\nlines"), seedFrom("  "), seedFrom("x".repeat(201))]).toEqual(["two words", "", "", ""]);
  });
});
