import { describe, expect, it } from "vitest";
import { PAIRS, pairOf, positionOf, twoDigit } from "./pairs";

describe("poster numbering and colours", () => {
  it("gives the first six apps the six pairs in order, then cycles", () => {
    expect([1, 2, 3, 4, 5, 6].map(pairOf)).toEqual([1, 2, 3, 4, 5, 6]);
    expect([7, 8, 12, 13].map(pairOf)).toEqual([1, 2, 6, 1]);
    expect(PAIRS).toBe(6);
  });
  it("never answers outside the pairs, even for a position below one", () => {
    expect(pairOf(0)).toBe(1);
    expect(pairOf(-3)).toBe(1);
    expect(pairOf(2.7)).toBe(2);
  });
  it("prints a position with two digits", () => {
    expect([1, 9, 10, 99, 100].map(twoDigit)).toEqual(["01", "09", "10", "99", "100"]);
  });
  it("finds an app's 1-based place, and none for an app that is not in the dock", () => {
    const ids = ["a", "b", "c"];
    expect(positionOf(ids, "a")).toBe(1);
    expect(positionOf(ids, "c")).toBe(3);
    expect(positionOf(ids, "z")).toBeNull();
    expect(positionOf(ids, null)).toBeNull();
    expect(positionOf(ids, undefined)).toBeNull();
  });
});
