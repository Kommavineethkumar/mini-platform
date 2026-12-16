import { describe, expect, it } from "vitest";
import { addMonths, dayKey, monthWeeks, startOfMonth } from "../src/model";

const on = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h).getTime();
const keys = (weeks: number[][]) => weeks.map((w) => w.map(dayKey));

describe("the weeks of a month", () => {
  it("lists whole weeks that cover the month, from the day the week starts on", () => {
    // February 2024 starts on a Thursday and has 29 days.
    const monday = keys(monthWeeks(on(2024, 2, 14, 15), 1));
    expect(monday).toHaveLength(5);
    expect(monday[0]).toEqual(["2024-01-29", "2024-01-30", "2024-01-31", "2024-02-01", "2024-02-02", "2024-02-03", "2024-02-04"]);
    expect(monday[4]?.[6]).toBe("2024-03-03");
    const sunday = keys(monthWeeks(on(2024, 2, 14), 0));
    expect(sunday[0]?.[0]).toBe("2024-01-28");
    expect(sunday[4]?.[6]).toBe("2024-03-02");
  });

  it("takes four rows for a February that fits and six for a month that needs them", () => {
    expect(monthWeeks(on(2021, 2, 10), 1)).toHaveLength(4);
    expect(monthWeeks(on(2024, 9, 10), 1)).toHaveLength(6);
  });

  it("keeps every day at midnight across a daylight-saving change", () => {
    const prior = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      for (const day of monthWeeks(on(2024, 3, 5), 0).flat()) expect(new Date(day).getHours()).toBe(0);
      expect(new Set(monthWeeks(on(2024, 11, 5), 0).flat().map(dayKey)).size).toBe(35);
    } finally {
      if (prior === undefined) delete process.env.TZ;
      else process.env.TZ = prior;
    }
  });

  it("steps to the first day of another month, whatever day it starts from", () => {
    expect(startOfMonth(on(2024, 1, 31, 9))).toBe(on(2024, 1, 1));
    expect(addMonths(on(2024, 1, 31, 9), 1)).toBe(on(2024, 2, 1));
    expect(addMonths(on(2024, 1, 31), -1)).toBe(on(2023, 12, 1));
    expect(addMonths(on(2024, 12, 15), 1)).toBe(on(2025, 1, 1));
  });
});
