import { describe, expect, it } from "vitest";
import { progressLine, readFraction, readPercent, timeLeft, wordsLeftByPage } from "../src/readingProgress";

describe("reading progress", () => {
  it("counts the page now as read", () => {
    expect(readFraction(1, 4)).toBe(0.25);
    expect(readFraction(4, 4)).toBe(1);
    expect(readPercent(2, 5)).toBe("40%");
  });
  it("says only the time on the first page and the last", () => {
    expect(progressLine(13, 13, "1 min left")).toBe("1 min left");
    expect(progressLine(13, 13, "")).toBe("100% read");
    expect(progressLine(1, 13, "26 min left")).toBe("26 min left");
    expect(progressLine(1, 13, "")).toBe("");
    expect(progressLine(2, 5, "4 min left")).toBe("40% read · 4 min left");
    expect(progressLine(2, 5, "")).toBe("40% read");
  });
  it("stays between 0 and 1 for odd input", () => {
    expect(readFraction(9, 4)).toBe(1);
    expect(readFraction(0, 0)).toBe(0);
    expect(readFraction(Number.NaN, 3)).toBe(0);
  });
});

describe("time left", () => {
  it("counts the words from each page to the end", () => {
    const pages = [{ pageNumber: 1, text: "one two" }, { pageNumber: 2, text: "" }, { pageNumber: 3, text: "three four five" }];
    expect(wordsLeftByPage(pages, 3)).toEqual([5, 3, 3]);
  });
  it("says the time in plain words", () => {
    expect(timeLeft(0)).toBe("");
    expect(timeLeft(50)).toBe("Under 1 min left");
    expect(timeLeft(12 * 230)).toBe("12 min left");
    expect(timeLeft(90 * 230)).toBe("1 hr 30 min left");
    expect(timeLeft(120 * 230)).toBe("2 hr left");
  });
});
