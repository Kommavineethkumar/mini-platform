import { describe, expect, it } from "vitest";
import { cadenceWords, countWords, isNew, orderQuietFirst, postsPerWeek, readingTime } from "../src/core/cadence";

const DAY = 86_400_000, NOW = new Date(2026, 11, 20, 12).getTime();
const every = (days: number, n: number, from = 0) => Array.from({ length: n }, (_, i) => NOW - (from + i * days) * DAY);
const words = (dates: number[]) => cadenceWords(postsPerWeek(dates, NOW), dates.length ? Math.max(...dates) : undefined, NOW);

describe("how often a site posts", () => {
  it("says it in words", () => {
    expect(words(every(1 / 40, 120))).toBe("About 40 a day");
    expect(words(every(1 / 3, 60))).toBe("About 3 a day");
    expect(words(every(1, 30))).toBe("About once a day");
    expect(words(every(7 / 3, 30))).toBe("About 3 times a week");
    expect(words(every(7, 12))).toBe("About once a week");
    expect(words(every(15, 10))).toBe("About twice a month");
    expect(words(every(30, 12))).toBe("About once a month");
    expect(words(every(180, 6))).toBe("About twice a year");
  });
  it("knows a site that stopped, but not a slow one, for quiet", () => {
    expect(words(every(7, 40, 280))).toBe("Has not posted since March");
    expect(words(every(7, 40, 700))).toBe("Has not posted since January 2025");
    expect(words(every(365, 5, 200))).toBe("About once a year");
  });
  it("is not carried away by one day on which an old blog was moved", () => {
    const moved = [...Array.from({ length: 80 }, (_, i) => NOW - 80 * DAY - i * 1000), ...every(14, 6)];
    expect(postsPerWeek(moved, NOW)).toBeLessThan(1);
  });
  it("says nothing before there is something to say", () => {
    expect(postsPerWeek([], NOW)).toBeUndefined();
    expect(postsPerWeek([NOW], NOW)).toBeUndefined();
    expect(postsPerWeek([Number.NaN, NOW + 9 * DAY, NOW], NOW)).toBeUndefined();
    expect(cadenceWords(undefined, NOW, NOW)).toBeUndefined();
  });
});

describe("New", () => {
  it("ends: read, old and waiting posts are not in it", () => {
    expect(isNew({ seenAt: NOW - 13 * DAY }, NOW)).toBe(true);
    expect(isNew({ seenAt: NOW - 15 * DAY }, NOW)).toBe(false);
    expect(isNew({ seenAt: NOW, readAt: NOW }, NOW)).toBe(false);
    expect(isNew({ seenAt: NOW, old: true }, NOW)).toBe(false);
  });
  it("puts the site that posts least first, and folds a busy one after three", () => {
    const sites = [{ id: "busy", title: "Busy", perWeek: 280 }, { id: "slow", title: "Slow", perWeek: 0.5 }, { id: "none", title: "None", perWeek: 0.1 }, { id: "fresh", title: "Fresh" }];
    const post = (siteId: string, at: number) => ({ siteId, at });
    const posts = [...Array.from({ length: 9 }, (_, i) => post("busy", i)), post("slow", 1), ...Array.from({ length: 4 }, (_, i) => post("fresh", i)), post("gone", 1)];
    const groups = orderQuietFirst(sites, posts);
    expect(groups.map((g) => [g.site.id, g.shown.map((p) => p.at), g.folded.length])).toEqual([["slow", [1], 0], ["fresh", [3, 2, 1, 0], 0], ["busy", [8, 7, 6], 6]]);
  });
});

describe("time to read", () => {
  it("counts words, also where nobody writes spaces", () => {
    expect(countWords("One two, three - four's 5")).toBe(5);
    expect(countWords("今日は良い天気です。")).toBe(5);
    expect(countWords("Mini 是一个 app")).toBe(4);
    expect(countWords("สวัสดีครับ")).toBeGreaterThan(0);
    expect(countWords("")).toBe(0);
    expect(countWords("=".repeat(1_000_000))).toBe(0);
  });
  it("says it", () => {
    expect([0, 20, 230 * 4, 230 * 60, 230 * 75, 230 * 119].map(readingTime)).toEqual(["", "1 min", "4 min", "1 h", "1 h 15 min", "2 h"]);
  });
});

it("counts a very long text in pieces, exactly, so that the worker's memory holds it", () => {
  const match = String.prototype.match;
  let longest = 0;
  String.prototype.match = function (this: string, ...a: Parameters<typeof match>) { const r = match.apply(this, a); longest = Math.max(longest, r?.length ?? 0); return r; } as typeof match;
  try {
    // A page of 300,000 Chinese characters is what one saved page may hold. In one list they were too much for the worker, and it was not saved.
    expect(countWords("海".repeat(300_000))).toBe(150_000);
    expect(countWords("the tide, came - in ".repeat(20_000))).toBe(80_000);
    expect(countWords(`${"潮".repeat(19_999)} tide ${"潮".repeat(20_001)}`)).toBe(20_001);
  } finally { String.prototype.match = match; }
  expect(longest).toBeLessThanOrEqual(20_000);
});
