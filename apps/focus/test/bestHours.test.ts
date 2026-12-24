import { afterEach, describe, expect, it } from "vitest";
import { blocksOf, inStretch, leader, mostlyBetween, patternOf, patternWords, stillNeeded, type Block } from "../src/bestHours";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute).getTime(); // June 2026; the 1st is a Monday
const iso = (ms: number) => new Date(ms).toISOString();
const block = (start: number, minutes = 60): Block => ({ start, minutes });
const hoursOf = (entries: Record<number, number>) => Array.from({ length: 24 }, (_, h) => entries[h] ?? 0);

const TZ = process.env.TZ;
afterEach(() => { if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });

describe("blocksOf", () => {
  it("lays the focused minutes from the start, also after a pause or a block settled hours late", () => {
    expect(blocksOf({ digests: [
      { startedAt: iso(at(1, 9)), completedAt: iso(at(1, 9, 25)), focusedMin: 25 },
      { startedAt: iso(at(1, 14)), completedAt: iso(at(1, 16)), focusedMin: 50 },
      { startedAt: iso(at(1, 22)), completedAt: iso(at(2, 8)), focusedMin: 25 },
    ] })).toEqual([block(at(1, 9), 25), block(at(1, 14), 50), block(at(1, 22), 25)]);
  });
  it("lays them back from the end when the start is missing or cannot be true", () => {
    expect(blocksOf({ digests: [{ completedAt: iso(at(1, 10)), focusedMin: 30 }, { startedAt: iso(at(1, 9, 50)), completedAt: iso(at(1, 10)), focusedMin: 30 }] }))
      .toEqual([block(at(1, 9, 30), 30), block(at(1, 9, 30), 30)]);
  });
  it("drops what holds no focus or no time, and says when there is no list", () => {
    expect(blocksOf({ digests: [null, {}, { completedAt: "x", focusedMin: 5 }, { completedAt: iso(at(1, 1)), focusedMin: 0 }, { completedAt: iso(at(1, 1)), focusedMin: Number.NaN }] })).toEqual([]);
    for (const bad of [null, {}, { digests: "x" }]) expect(blocksOf(bad)).toBeNull();
  });
});

describe("patternOf", () => {
  it("shares a block over the hours and days it ran in", () => {
    const p = patternOf([block(at(1, 9, 40), 50), block(at(7, 23, 30), 60)]); // Monday; Sunday into Monday
    expect(p.hours.map(Math.round)).toEqual(hoursOf({ 9: 20, 10: 30, 23: 30, 0: 30 }));
    expect(p.days.map(Math.round)).toEqual([80, 0, 0, 0, 0, 0, 30]);
  });
  it.each([
    ["the skipped hour in spring", "America/New_York", "2026-03-08T06:30:00Z", { 1: 30, 3: 30 }],
    ["the repeated hour in autumn", "America/New_York", "2026-11-01T05:30:00Z", { 1: 60 }],
    ["a half-hour zone", "Asia/Kolkata", "2026-06-01T04:00:00Z", { 9: 30, 10: 30 }],
  ])("follows the clock on the wall over %s", (_what, zone, start, expected) => {
    process.env.TZ = zone;
    expect(patternOf([block(Date.parse(start), 60)]).hours.map(Math.round)).toEqual(hoursOf(expected as Record<number, number>));
  });
});

it("counts how many more blocks and days are needed", () => {
  expect(stillNeeded([])).toEqual({ blocks: 8, days: 4 });
  expect(stillNeeded(Array.from({ length: 6 }, () => block(at(1, 9))))).toEqual({ blocks: 3, days: 3 });
  expect(stillNeeded(Array.from({ length: 8 }, (_, i) => block(at(1 + (i % 3), 9))))).toEqual({ blocks: 1, days: 1 });
  expect(stillNeeded(Array.from({ length: 8 }, (_, i) => block(at(1 + (i % 4), 9))))).toBeNull();
});

it("finds the shortest stretch that holds more than half, round midnight too, and none when it is spread out", () => {
  expect(mostlyBetween(hoursOf({ 9: 100, 14: 40 }))).toEqual({ from: 9, to: 10 });
  expect(mostlyBetween(hoursOf({ 9: 60, 10: 60, 14: 50, 16: 50 }))).toEqual({ from: 9, to: 11 });
  expect(mostlyBetween(hoursOf({ 23: 60, 0: 60, 9: 80 }))).toEqual({ from: 23, to: 1 });
  expect(mostlyBetween(hoursOf({ 22: 60, 23: 60, 9: 80 }))).toEqual({ from: 22, to: 24 });
  expect(mostlyBetween(hoursOf({ 9: 50, 15: 50 }))).toBeUndefined();
  expect(mostlyBetween(new Array(24).fill(10))).toBeUndefined();
  expect(mostlyBetween(hoursOf({}))).toBeUndefined();
  expect([22, 23, 0, 1].map((h) => inStretch(h, { from: 23, to: 1 }))).toEqual([false, true, true, false]);
  expect(inStretch(23, { from: 22, to: 24 })).toBe(true);
});

it("names a leader only when it clearly leads", () => {
  expect(leader([1, 5, 2])).toBe(1);
  expect(leader([100, 95])).toBeUndefined();
  expect(leader([0, 0])).toBeUndefined();
});

it("says it in plain words, and no more than the numbers hold", () => {
  const h = (n: number) => `${n}:00`, d = (n: number) => ["Monday", "Tuesday"][n] ?? "another day";
  expect(patternWords({ hours: hoursOf({ 9: 60, 10: 60 }), days: [20, 100, 0, 0, 0, 0, 0] }, h, d)).toBe("Most of your focus was between 9:00 and 11:00. The day with the most was Tuesday.");
  expect(patternWords({ hours: hoursOf({ 22: 60, 23: 60 }), days: [60, 60, 0, 0, 0, 0, 0] }, h, d)).toBe("Most of your focus was between 22:00 and 0:00. No one day of the week stands out.");
  expect(patternWords({ hours: hoursOf({ 3: 50, 9: 70, 15: 50 }), days: [170, 0, 0, 0, 0, 0, 0] }, h, d)).toBe("Your focus was spread over the day, with the most in the hour from 9:00. The day with the most was Monday.");
  expect(patternWords({ hours: hoursOf({ 3: 50, 9: 50, 15: 50 }), days: [150, 0, 0, 0, 0, 0, 0] }, h, d)).toContain("no one hour stands out");
});
