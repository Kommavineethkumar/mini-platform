import { describe, expect, it } from "vitest";
import { readFraction, readPercent } from "../src/readingProgress";

describe("reading progress", () => {
  it("counts the page now as read", () => {
    expect(readFraction(1, 4)).toBe(0.25);
    expect(readFraction(4, 4)).toBe(1);
    expect(readPercent(2, 5)).toBe("40%");
  });
  it("stays between 0 and 1 for odd input", () => {
    expect(readFraction(9, 4)).toBe(1);
    expect(readFraction(0, 0)).toBe(0);
    expect(readFraction(Number.NaN, 3)).toBe(0);
  });
});
