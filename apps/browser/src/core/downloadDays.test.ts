import { describe, expect, it } from "vitest";
import { FRESH_FOR_MS, downloadDay, fileSize, groupByDay, isFreshDownload } from "./downloadDays";

const now = new Date(2026, 11, 17, 15, 0).getTime();
const at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();

describe("download days and sizes", () => {
  it("names today and yesterday, then a date", () => {
    expect(downloadDay(at(17, 1), now)).toBe("Today");
    expect(downloadDay(at(16, 23), now)).toBe("Yesterday");
    expect(downloadDay(at(10), now)).not.toMatch(/Today|Yesterday|2026/);
    expect(downloadDay(new Date(2025, 0, 3).getTime(), now)).toMatch(/2025/);
  });

  it("groups rows in list order", () => {
    const groups = groupByDay([{ startedAt: at(17) }, { startedAt: at(17, 2) }, { startedAt: at(16) }], now);
    expect(groups.map(g => [g.day, g.rows.length])).toEqual([["Today", 2], ["Yesterday", 1]]);
  });

  it("reads sizes plainly", () => {
    expect(fileSize(undefined)).toBeUndefined();
    expect(fileSize(0)).toBeUndefined();
    expect(fileSize(940)).toBe("940 B");
    expect(fileSize(12_400)).toBe("12 KB");
    expect(fileSize(2_400_000)).toBe("2.4 MB");
    expect(fileSize(999_900)).toBe("1.0 MB");
    expect(fileSize(1_100_000_000)).toBe("1.1 GB");
  });
});

it("calls a file new for a few minutes after it finishes", () => {
  expect(isFreshDownload({ state: "completed", endedAt: now - 1000 }, now)).toBe(true);
  expect(isFreshDownload({ state: "completed", endedAt: now - FRESH_FOR_MS }, now)).toBe(false);
  expect(isFreshDownload({ state: "failed", endedAt: now }, now)).toBe(false);
  expect(isFreshDownload({ state: "completed", endedAt: now, blocked: true }, now)).toBe(false);
});
