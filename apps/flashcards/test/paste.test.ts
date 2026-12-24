import { describe, expect, it } from "vitest";
import { deckText, parseList, withoutLines } from "../src/paste";

const pairs = (text: string, use?: Parameters<typeof parseList>[1]) => parseList(text, use).rows.map((r) => [r.front, r.back]);

describe("reading a pasted list", () => {
  it.each([
    ["tab", "Brot\tbread\nKäse\tcheese"],
    ["dash", "Brot - bread\nKäse - cheese"],
    ["dash", "Brot – bread\nKäse — cheese"],
    ["colon", "Brot: bread\nKäse:cheese"],
    ["semicolon", "Brot; bread\nKäse;cheese"],
    ["comma", "Brot, bread\nKäse,cheese"],
  ])("splits at a %s", (mark, text) => {
    const list = parseList(text);
    expect(list.mark).toBe(mark);
    expect(list.rows).toEqual([{ line: 1, front: "Brot", back: "bread" }, { line: 2, front: "Käse", back: "cheese" }]);
    expect(list.bad).toEqual([]);
  });
  it("splits at the first dash and keeps the rest, and hyphens inside words", () => {
    expect(pairs("e-mail - die E-Mail - die E-Mails\nwell-known - bekannt")).toEqual([["e-mail", "die E-Mail - die E-Mails"], ["well-known", "bekannt"]]);
  });
  it("reads columns of a spreadsheet: the first is the front, the others the back", () => {
    expect(pairs("gehen\tto go\tich gehe\t\r\nsehen\tto see\t")).toEqual([["gehen", "to go\nich gehe"], ["sehen", "to see"]]);
  });
  it("reads cells with line breaks, tabs and quotes in them", () => {
    expect(parseList('a\t"one\ntwo"\nb\t"say ""hi"""\nc\tlast')).toMatchObject({ rows: [{ line: 1, front: "a", back: "one\ntwo" }, { line: 3, front: "b", back: 'say "hi"' }, { line: 4, front: "c", back: "last" }], bad: [] });
  });
  it("leaves quotes that belong to a sentence alone", () => {
    expect(pairs('"Hello" - "Hola"\n"Bye"')).toEqual([['"Hello"', '"Hola"']]);
    expect(parseList('"Hello" - "Hola"\n"Bye"').bad).toEqual([{ line: 2, text: '"Bye"', why: "No front and back found.", front: '"Bye"' }]);
  });
  it("does not take a comma of a sentence for a split", () => {
    const list = parseList("Rome, the capital, is old\nParis");
    expect(list.rows).toEqual([]);
    expect(list.bad.map((b) => b.line)).toEqual([1, 2]);
  });
  it("takes the mark most lines have, and still reads a dash or a tab on another line", () => {
    expect(pairs("cat: gato\ndog: perro, small\nbird - pájaro")).toEqual([["cat", "gato"], ["dog", "perro, small"], ["bird", "pájaro"]]);
  });
  it("leaves the colon of a time and of an address alone", () => {
    expect(pairs("10:30: half past ten\nhttps://example.com: a link")).toEqual([["10:30", "half past ten"], ["https://example.com", "a link"]]);
  });
  it("splits where the person says", () => {
    const text = "1. a: b - c\n2. d: e - f";
    expect(pairs(text)).toEqual([["a: b", "c"], ["d: e", "f"]]);
    expect(pairs(text, "colon")).toEqual([["a", "b - c"], ["d", "e - f"]]);
    expect(parseList(text).marks).toEqual(["dash", "colon"]);
  });
  it("takes bullets and numbers off when every line has one", () => {
    expect(pairs("- cat - gato\n- dog - perro")).toEqual([["cat", "gato"], ["dog", "perro"]]);
    expect(pairs("1789 - French Revolution\n1914 - First World War")).toEqual([["1789", "French Revolution"], ["1914", "First World War"]]);
    expect(pairs("1) cat - gato\n2) dog - perro")).toEqual([["cat", "gato"], ["dog", "perro"]]);
  });
  it("takes numbers that count up off, also when some lines are without one", () => {
    expect(pairs("1. cat - gato\n2. dog - perro\nbird - pájaro")).toEqual([["cat", "gato"], ["dog", "perro"], ["bird", "pájaro"]]);
    expect(pairs("7. Beethoven - A major\n9. Beethoven - D minor\nIn C - Riley")).toEqual([["7. Beethoven", "A major"], ["9. Beethoven", "D minor"], ["In C", "Riley"]]);
  });
  it("reads questions with their answers under them, beside ordinary lines", () => {
    expect(pairs("Q: What is DNA?\nA: The molecule\nthat carries genes\n\n**Q2:** Who: he or she?\n**A2:** Both\ncat - gato")).toEqual([["What is DNA?", "The molecule\nthat carries genes"], ["Who: he or she?", "Both\ncat - gato"]]);
    expect(pairs("cat - gato\nQ: a?\nA: b\n\ndog - perro")).toEqual([["cat", "gato"], ["a?", "b"], ["dog", "perro"]]);
    expect(pairs("a: 1\nq: 2")).toEqual([["a", "1"], ["q", "2"]]);
    expect(parseList("Q: alone\ncat - gato").bad.map((b) => b.text)).toEqual(["Q: alone"]);
  });
  it("reads Chinese, Japanese and Arabic lists with their own punctuation", () => {
    expect(pairs("水：water\n火：fire")).toEqual([["水", "water"], ["火", "fire"]]);
    expect(pairs("كتاب - book\nقلم - pen")).toEqual([["كتاب", "book"], ["قلم", "pen"]]);
    expect(pairs("水、みず\n火、ひ")).toEqual([["水", "みず"], ["火", "ひ"]]);
  });
  it("shows lines with only one side, and says when a side is too long", () => {
    const list = parseList(`cat - \nok - yes\nlong - ${"x".repeat(1001)}\n\n   \n`);
    expect(list.rows).toEqual([{ line: 2, front: "ok", back: "yes" }]);
    expect(list.bad.map((b) => [b.line, b.why])).toEqual([[1, "No front and back found."], [3, "Keep each side to 1,000 characters."]]);
  });
  it("knows a line that is only a front, and takes such lines out of the list again", () => {
    const text = "1. Who signs a contract?\n2. gato - cat\n3. Where are the keys -\n4. A refund:\n\n5. perro\tdog", { bad, rows } = parseList(text);
    expect(rows.map((r) => r.front)).toEqual(["gato", "perro"]); expect(bad.map((b) => b.front)).toEqual(["Who signs a contract?", "Where are the keys", "A refund"]);
    expect(withoutLines(text, bad)).toBe("2. gato - cat\n\n5. perro\tdog"); expect(parseList(withoutLines(text, bad))).toMatchObject({ rows: [{ front: "gato" }, { front: "perro" }], bad: [] });
    const asked = "Q: one\nand more\nQ: two\nA: 2", alone = parseList(asked).bad;
    expect(alone.map((b) => b.front)).toEqual(["one\nand more"]); expect(withoutLines(asked, alone)).toBe("Q: two\nA: 2");
    // One that is too long for a side is no front.
    expect(parseList(`a - b\n${"x".repeat(1001)}`).bad.map((b) => b.front)).toEqual([undefined]);
  });
  it("is empty for nothing", () => { expect(parseList(" \n\n")).toEqual({ rows: [], bad: [], mark: null, marks: [] }); });
  it("reads 5,000 lines in a moment", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `word ${i} - meaning ${i}`).join("\n");
    const start = performance.now();
    expect(parseList(text).rows).toHaveLength(5000);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("a deck as text", () => {
  it("comes back the same through Paste a list", () => {
    const cards = [{ front: "a", back: "b" }, { front: "two\nlines", back: 'a "quote"\tand a tab' }, { front: "10:30 - x", back: "y; z, w" }, { front: '"q"', back: "كتاب" }, { front: "1", back: "2" }];
    expect(parseList(deckText(cards)).rows.map(({ front, back }) => ({ front, back }))).toEqual(cards.map((c) => ({ ...c, back: c.back })));
  });
});
