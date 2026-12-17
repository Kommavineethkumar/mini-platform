import { describe, expect, it } from "vitest";
import { categoryShares, streakDays, streakLabel } from "../src/patternsMath";

const week = (hours: number[]) => hours.map((h, i) => ({ date: `2026-12-${String(11 + i).padStart(2, "0")}`, hours: h }));

describe("streakDays", () => {
  it("counts the days in a row ending today", () => {
    expect(streakDays(week([1, 0, 2, 0, 1, 3, 1]))).toBe(3);
  });
  it("keeps the streak alive when today has nothing closed yet", () => {
    expect(streakDays(week([0, 0, 0, 0, 2, 1, 0]))).toBe(2);
  });
  it("is zero when yesterday and today are empty, or there are no days", () => {
    expect(streakDays(week([1, 1, 1, 1, 1, 0, 0]))).toBe(0);
    expect(streakDays([])).toBe(0);
  });
  it("covers the whole week", () => {
    expect(streakDays(week([1, 1, 1, 1, 1, 1, 1]))).toBe(7);
  });
});

describe("streakLabel", () => {
  it("says days in plain words", () => {
    expect(streakLabel(1, 7)).toBe("1 day");
    expect(streakLabel(4, 7)).toBe("4 days");
    expect(streakLabel(7, 7)).toBe("7+ days");
  });
});

describe("categoryShares", () => {
  it("gives hours and whole-percent shares, most first", () => {
    expect(categoryShares({ Admin: 1, Learning: 3, Rest: 0 })).toEqual([
      { name: "Learning", hours: 3, share: 75 },
      { name: "Admin", hours: 1, share: 25 },
      { name: "Rest", hours: 0, share: 0 },
    ]);
  });
  it("is all zero on an empty week", () => {
    expect(categoryShares({ Admin: 0 })).toEqual([{ name: "Admin", hours: 0, share: 0 }]);
  });
});
