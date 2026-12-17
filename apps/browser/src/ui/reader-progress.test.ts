import { describe, expect, it } from "vitest";
import { minutesLeft, readProgress, wordCount } from "./reader-progress";

describe("readProgress", () => {
  it("follows the scroll from top to bottom", () => {
    expect(readProgress(0, 2000, 500)).toBe(0);
    expect(readProgress(750, 2000, 500)).toBe(0.5);
    expect(readProgress(1500, 2000, 500)).toBe(1);
  });
  it("stays between 0 and 1", () => {
    expect(readProgress(-40, 2000, 500)).toBe(0);
    expect(readProgress(9000, 2000, 500)).toBe(1);
  });
  it("counts a page that doesn't scroll as read", () => {
    expect(readProgress(0, 400, 500)).toBe(1);
    expect(readProgress(0, 0, 0)).toBe(1);
  });
});

describe("wordCount", () => {
  it("says the length in words", () => {
    expect(wordCount(1)).toBe("1 word");
    expect(wordCount(80)).toBe("80 words");
    expect(wordCount(1240)).toBe("1,240 words");
  });
  it("is empty when the count isn't known", () => {
    expect(wordCount(0)).toBe("");
    expect(wordCount(undefined)).toBe("");
  });
});

describe("minutesLeft", () => {
  it("counts the minutes still to read, rounding up", () => {
    expect(minutesLeft(0, 6)).toBe(6);
    expect(minutesLeft(0.5, 6)).toBe(3);
    expect(minutesLeft(0.9, 6)).toBe(1);
  });
  it("is 0 when done or when the reading time isn't known", () => {
    expect(minutesLeft(1, 6)).toBe(0);
    expect(minutesLeft(0.5, 0)).toBe(0);
    expect(minutesLeft(0.5, undefined)).toBe(0);
  });
});
