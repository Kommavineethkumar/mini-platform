import { describe, expect, it } from "vitest";
import type { Chore } from "../src/core";
import { addDays, rhythmText } from "../src/days";
import { depth, lastYear, monthCells, monthCounts, rowSaid, timesText, usualIn, yearOf } from "../src/year";

const TODAY = "2026-12-24"; // a Thursday
const chore = (name: string, log: string[], more: Partial<Chore> = {}): Chore => ({ v: 1, id: name.toLowerCase(), name, every: 1, unit: "week", log, logNotes: {}, ...more });
const read = (chores: Chore[], year?: number) => yearOf(chores, TODAY, (c) => rhythmText(c.every, c.unit), year);
const every = (from: string, step: number, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i * step));

describe("the usual gap", () => {
  it("is the middle one, once there are three", () => {
    expect(usualIn(["2026-01-01", "2026-01-10", "2026-01-19"])).toBeUndefined();
    expect(usualIn(["2026-01-01", "2026-01-10", "2026-01-19", "2026-06-01"])).toBe("every 9 days");
  });
  it("goes by all of the days, however many", () => expect(usualIn([...every("2026-01-01", 1, 40), ...every("2026-03-01", 7, 14)])).toBe("every day"));
});

describe("the last twelve months of a chore", () => {
  const weekly = { every: 1, unit: "week" } as const, monthly = { every: 3, unit: "month" } as const;
  it("says how many times, and the usual gap only when it can be known", () => {
    expect(lastYear(every("2026-08-01", 9, 14), TODAY, weekly)).toMatchObject({ times: 14, usually: "every 9 days", line: "Done 14 times, usually every 9 days." });
    const once = lastYear(["2026-12-01"], TODAY, weekly);
    expect(once).toMatchObject({ line: "Done once.", said: "1 in December." });
    expect(once).not.toHaveProperty("usually");
  });
  it("is nothing for a chore with no day in them", () => {
    expect(lastYear([], TODAY, weekly)).toBeNull();
    expect(lastYear(["2025-12-24"], TODAY, weekly)).toBeNull();
    expect(lastYear(["2025-12-31"], TODAY, monthly)).toBeNull();
  });
  it("draws whole weeks from Monday, each day once, and leaves out what lies outside", () => {
    const weeks = lastYear(["2025-12-24", "2025-12-25", TODAY], TODAY, weekly)?.weeks ?? [], days = weeks.flatMap((w) => w.days);
    expect(weeks).toHaveLength(53);
    expect(weeks[0]?.from).toBe("2025-12-22");
    expect(new Set(days.map((d) => d.day)).size).toBe(53 * 7);
    expect(days.filter((d) => !d.out)).toHaveLength(365);
    expect(days.filter((d) => d.done).map((d) => d.day)).toEqual(["2025-12-25", TODAY]);
    expect(days.filter((d) => d.today).map((d) => d.day)).toEqual([TODAY]);
    // January begins in the second week, so the few days of December before it have no name.
    expect(weeks.flatMap((w) => w.month ?? [])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it("never needs more than two lines of 27 weeks, on any day of a leap year", () => {
    for (const day of every("2028-01-01", 1, 400)) expect(lastYear([day], day, weekly)?.weeks?.length, day).toBeLessThanOrEqual(54);
  });
  it("draws months for a chore done monthly or rarer, this one last, and names the year of one that is over", () => {
    const y = lastYear(["2025-12-20", "2026-01-05", "2026-04-02", "2026-04-20"], "2026-06-15", monthly);
    expect(y?.weeks).toBeUndefined();
    expect(y?.months?.map((m) => m.month)).toEqual([7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6]);
    expect(y?.months?.map((m) => m.times)).toEqual([0, 0, 0, 0, 0, 1, 1, 0, 0, 2, 0, 0]);
    expect(y?.said).toBe("1 in December 2025, 1 in January and 2 in April.");
  });
});

describe("a year of every chore", () => {
  const all = [chore("Mop", every("2026-01-05", 14, 10)), chore("filter", ["2025-02-01", "2025-08-01", "2026-02-01"], { every: 6, unit: "month", paused: true }), chore("Attic", [])];
  it("is the newest one with days in it, by name, with paused chores and the ones that have none that year", () => {
    const y = read(all);
    expect([y.year, y.years, y.times]).toEqual([2026, [2026, 2025], 11]);
    expect(y.chores.map((c) => [c.name, c.times, c.paused, c.usually])).toEqual([["filter", 1, true, undefined], ["Mop", 10, undefined, "every 2 weeks"]]);
    expect(y.without).toEqual([{ id: "attic", name: "Attic" }]);
    expect(y.answer).toBe("Done 11 times in 2026, across 2 chores.");
  });
  it("answers for another year, for one chore, and for none", () => {
    expect(read(all, 2025)).toMatchObject({ year: 2025, times: 2, answer: "Done 2 times in 2025.", chores: [{ name: "filter", months: [0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0] }] });
    expect(read(all.slice(0, 1)).answer).toBe("“Mop” was done 10 times in 2026, usually every 2 weeks.");
    expect(read(all.slice(1, 2), 2024).answer).toBe("“filter” has no dates in 2024.");
    expect(read([])).toEqual({ year: 2026, years: [], times: 0, answer: "There are no dates in 2026.", chores: [], without: [] });
  });
  it("tells a month without it from one that has not come yet", () => {
    const cells = monthCells(monthCounts(["2026-01-03", "2026-01-09"]), 2026, "2026-03-20");
    expect(cells.slice(0, 4)).toEqual([{ month: 1, times: 2 }, { month: 2, times: 0 }, { month: 3, times: 0 }, { month: 4, times: 0, ahead: true }]);
    expect(monthCells(monthCounts([]), 2025, "2026-03-20").some((c) => c.ahead)).toBe(false);
  });
  it("counts no month out of a day that is none", () => expect(monthCounts(["2026-13-01", "2026-xx-01", "2026-12-31"])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
  it("says a row as a sentence", () => {
    const row = read(all, 2025).chores[0];
    expect(row && rowSaid(row)).toBe("filter, done 2 times, paused: 1 in February and 1 in August");
    expect([timesText(1), timesText(2), depth(1), depth(4), depth(5), depth(31)]).toEqual(["once", "2 times", 1, 2, 3, 4]);
  });
});
