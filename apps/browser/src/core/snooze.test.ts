import { describe, expect, it } from "vitest";
import { isPreset, snoozeLabel, snoozeTime, validSnoozeUntil } from "./snooze";

const at = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const parts = (ms: number) => { const d = new Date(ms); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]; };

describe("snooze presets", () => {
  it("tonight is 19:00 today in the morning and afternoon", () => {
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 9)))).toEqual([2026, 11, 4, 19, 0]);
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 16, 59)))).toEqual([2026, 11, 4, 19, 0]);
  });
  it("tonight, asked in the evening, is a few hours from now, and past 21:00 it means tomorrow morning", () => {
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 18)))).toEqual([2026, 11, 4, 21, 0]);
    expect(parts(snoozeTime("tonight", at(2026, 11, 4, 22)))).toEqual([2026, 11, 5, 9, 0]);
  });
  it("tomorrow is 09:00 the next day, across a month end", () => {
    expect(parts(snoozeTime("tomorrow", at(2026, 11, 30, 23, 30)))).toEqual([2026, 12, 1, 9, 0]);
  });
  it("next week is the coming Monday at 09:00 (a Monday asks for the Monday after)", () => {
    expect(parts(snoozeTime("nextweek", at(2026, 11, 4, 10)))).toEqual([2026, 11, 9, 9, 0]); // Wed -> Mon
    expect(parts(snoozeTime("nextweek", at(2026, 11, 8, 10)))).toEqual([2026, 11, 9, 9, 0]); // Sun -> Mon
    expect(parts(snoozeTime("nextweek", at(2026, 11, 9, 10)))).toEqual([2026, 11, 16, 9, 0]); // Mon -> next Mon
  });
  it("every preset is in the future", () => {
    const now = at(2026, 11, 4, 23, 59);
    for (const p of ["tonight", "tomorrow", "nextweek"] as const) expect(snoozeTime(p, now)).toBeGreaterThan(now);
  });
});

describe("snooze input checks", () => {
  const now = at(2026, 11, 4, 10);
  it("accepts a time in the future within a year, rejects the rest", () => {
    expect(validSnoozeUntil(now + 3_600_000, now)).toBe(now + 3_600_000);
    for (const bad of [now - 1, now, now + 500, now + 400 * 86_400_000, NaN, Infinity, "soon", null, undefined, {}]) expect(validSnoozeUntil(bad, now)).toBeNull();
  });
  it("knows its presets", () => { expect(isPreset("tonight")).toBe(true); expect(isPreset("never")).toBe(false); });
  it("labels when a tab returns", () => {
    expect(snoozeLabel(at(2026, 11, 4, 19), now)).toMatch(/^Tonight /);
    expect(snoozeLabel(at(2026, 11, 5, 9), now)).toMatch(/^Tomorrow /);
    expect(snoozeLabel(at(2026, 11, 9, 9), now)).toMatch(/^Mon /);
  });
});
