import { describe, expect, it } from "vitest";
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
