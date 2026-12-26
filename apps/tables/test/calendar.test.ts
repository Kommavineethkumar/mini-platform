// The calendar without its drawing: months and weeks, rows on their days, where it opens, and which columns it goes by.
import { sayDate } from "@mini/sdk/days";
import { newTable, withChanges } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import { writeDate } from "../src/dateText";
import { huesOf } from "../src/hues";
import { bestDate, countIn, dateOf, dayAt, dayName, daysOf, guess, monthsOn, msOf, nearest, opensOn, rowsOn, titleOf, weeksOf } from "../src/views/calendar/months";

const sheet = async (columns: string[], rows: string[][]) => (await newTable({ columns, rows }, { dayFirst: true })).sheet(0);
const all = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("a month", () => {
  it("has whole weeks from Monday, as many as it touches", () => {
    const weeks = (y: number, m: number) => weeksOf(dayAt(y, m, 9), "month"), ends = (y: number, m: number) => { const w = weeks(y, m), a = dateOf(w[0][0]), b = dateOf(w.at(-1)?.[6] ?? 0); return [w.length, a.d, a.m, b.d, b.m]; };
    expect(ends(2026, 2)).toEqual([6, 23, 1, 5, 3]);
    expect(ends(2027, 1)).toEqual([4, 1, 1, 28, 1]);
    expect(ends(2026, 11)).toEqual([5, 30, 10, 3, 0]);
    expect(dayName(weeks(2026, 2)[0][0])).toMatch(/^Monday,? .*23.* 2026$/);
  });
  it("goes on to the last day of a shorter one, and over the year", () => {
    expect(dateOf(monthsOn(dayAt(2026, 0, 31), 1))).toEqual({ y: 2026, m: 1, d: 28 });
    expect(dateOf(monthsOn(dayAt(2026, 11, 31), 2))).toEqual({ y: 2027, m: 1, d: 28 });
    expect(dateOf(monthsOn(dayAt(2028, 2, 31), -1))).toEqual({ y: 2028, m: 1, d: 29 });
  });
  it("says what it is", () => {
    expect([titleOf(dayAt(2026, 2, 9), "month"), titleOf(dayAt(2026, 2, 5), "week"), titleOf(dayAt(2026, 2, 31), "week"), titleOf(dayAt(2027, 0, 1), "week")])
      .toEqual(["March 2026", ...(sayDate(1, "M") === "M 1" ? ["March 2 to March 8, 2026", "March 30 to April 5, 2026", "December 28, 2026 to January 3, 2027"] : ["2 to 8 March 2026", "30 March to 5 April 2026", "28 December 2026 to 3 January 2027"])]);
  });
});

describe("rows on their days", () => {
  it("in the order of the table, those of one day by the clock only when nobody ordered them", async () => {
    const s = await sheet(["What", "When"], [["a", "2026-03-02 15:00"], ["b", "2026-03-02 09:00"], ["c", ""], ["d", "TBC"], ["e", "2026-03-04"], ...all(20).map(() => ["x", "2026-05-01"])]), rows = [4, 3, 2, 1, 0];
    const own = daysOf(s, [...rows], 1), clock = daysOf(s, [...rows].reverse(), 1, true), day = dayAt(2026, 2, 2);
    expect([rowsOn(own, day), rowsOn(clock, day), rowsOn(own, day + 1)]).toEqual([[1, 0], [1, 0], []]);
    expect(own.none).toEqual([3, 2]);
    expect(own.days).toEqual([day, day + 2]);
  });
  it("opens on today when its month has rows, else where the nearest are, the later of two", async () => {
    const at = async (...d: string[]) => { const s = await sheet(["When"], d.map((x) => [x])); return daysOf(s, all(s.rows), 0); }, today = dayAt(2026, 2, 15);
    expect(opensOn(await at("2026-03-01", "2025-01-01"), today)).toBe(today);
    expect(opensOn(await at("2026-01-02", "2026-04-20", "2027-01-01"), today)).toBe(dayAt(2026, 3, 20));
    expect(nearest(await at("2026-03-05", "2026-03-25"), today)).toBe(dayAt(2026, 2, 25));
    const near = await at("2026-02-28", "2026-03-31");
    expect([countIn(near, today, "month"), countIn(near, today, "week")]).toEqual([1, 0]);
  });
});

it("goes by the fullest column of dates, names a card by its name and colours it by what sorts the rows", async () => {
  const s = await sheet(["Started", "Status", "Task", "Due", "Hours", "Notes"], all(12).map((i) => [i < 4 ? "2026-01-02" : "", ["Open", "Done", "Late"][i % 3], `Job ${"abcdefghijkl"[i]}`, `2026-03-${String(i + 1).padStart(2, "0")}`, String(i), i ? "" : "long"]));
  expect(bestDate(s)).toBe(3);
  expect(guess(s, 3)).toEqual({ title: 2, colour: 1, show: [4] });
  expect(bestDate(await sheet(["A"], [["x"]]))).toBe(-1);
  expect(guess(await sheet(["When"], [["2026-03-01"]]), 0)).toEqual({ title: 0, colour: -1, show: [] });
});

it("puts 200,000 rows on their days quickly, and only once for a sheet and its rows", async () => {
  const start = Date.UTC(2020, 0, 1), s = await sheet(["Day", "What"], all(200_000).map((i) => [new Date(start + ((i * 7919) % 2000) * 86_400_000).toISOString().slice(0, 10), `Row ${i}`])), rows = all(s.rows);
  const t = performance.now(), first = daysOf(s, rows, 0), took = performance.now() - t;
  expect(first.days.length).toBe(2000);
  expect(took).toBeLessThan(3000);
  expect(daysOf(s, rows, 0)).toBe(first);
  const again = performance.now();
  for (let i = 0; i < 1000; i++) daysOf(s, rows, 0);
  expect(performance.now() - again).toBeLessThan(50);
  console.info(`200,000 rows on their days in ${Math.round(took)} ms`);
}, 30_000);

it("a day changed in a table of 200,000 rows is on the calendar without a wait", async () => {
  const start = Date.UTC(2024, 0, 1), s = await sheet(["Day", "What"], all(200_000).map((i) => [new Date(start + ((i * 7919) % 900) * 86_400_000).toISOString().slice(0, 10), `Row ${i}`])), rows = all(s.rows);
  daysOf(s, rows, 0);
  const t = performance.now(), next = withChanges(s, { cells: new Map([["5:0", writeDate(s, 0, msOf(dayAt(2030, 0, 1)), 5)]]) }), days = daysOf(next, rows, 0), took = performance.now() - t;
  expect(rowsOn(days, dayAt(2030, 0, 1))).toEqual([5]);
  expect(took).toBeLessThan(2000);
  console.info(`One day changed among 200,000 rows in ${Math.round(took)} ms`);
}, 30_000);

it("gives each value a hue that stays when rows and values come and go", async () => {
  const words = ["Open", "Done", "Late", "Waiting", "Blocked", "Draft", "Paid", "New"], a = huesOf(await sheet(["S"], words.map((w) => [w])), 0);
  expect(new Set(words.map(a)).size).toBe(8);
  expect([a("  open "), a("")]).toEqual([a("Open"), null]);
  const b = huesOf(await sheet(["S"], [...words].reverse().map((w) => [w])), 0);
  expect(words.map(b)).toEqual(words.map(a));
  const many = huesOf(await sheet(["S"], all(40).map((i) => [`Value ${i}`])), 0);
  expect(all(40).every((i) => { const h = many(`Value ${i}`); return h !== null && h >= 0 && h < 8; })).toBe(true);
});
