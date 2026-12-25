import { describe, expect, it } from "vitest";
import { wordCount } from "../src/core";
import { readingMinutes, wordsLine } from "../src/readingTime";

describe("reading time", () => {
  it("rounds to whole minutes, at least one for any text", () => {
    expect(readingMinutes(0)).toBe(0);
    expect(readingMinutes(1)).toBe(1);
    expect(readingMinutes(220)).toBe(1);
    expect(readingMinutes(1100)).toBe(5);
  });
  it("says the words and the minutes plainly", () => {
    expect(wordsLine(0)).toBe("0 words");
    expect(wordsLine(1)).toBe("1 word · 1 min read");
    expect(wordsLine(660)).toBe("660 words · 3 min read");
  });
});

describe("how many words a note has", () => {
  it.each([
    ["", 0], ["  \n ", 0], ["one two\tthree\nfour", 4], ["Trip\n- [ ] pay hotel\n- [x] pack\n1. wash\n* [ ] ", 5], ["# Plan\n\n---\n\n> said so", 3], ["| a | b |\n| --- | --- |", 2],
    ["don't stop, 3.5 km", 4], ["2026 was - all in all - good", 6], ["café über", 2],
  ])("%j has %i", (text, n) => expect(wordCount(text)).toBe(n));
});
