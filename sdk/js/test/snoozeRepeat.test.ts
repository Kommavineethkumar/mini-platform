// A snooze that repeats (@mini/types/snoozeRepeat): reading a rule, the next time it holds for, and the words for it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dayOf, momentOf, nextRepeat, readRepeat, repeatSaid, sameRepeat } from "@mini/types/snoozeRepeat";

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const said = (t: number) => { const d = new Date(t); return `${dayOf(t)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const WEEKDAYS = { at: "09:00", days: [1, 2, 3, 4, 5] };

function inZone(tz: string) {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = tz; });
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
}

describe("reading a rule", () => {
  it("keeps a time with days, a day of the month, or neither", () => {
    expect(readRepeat({ at: "09:00", more: 1 })).toEqual({ at: "09:00" });
    expect(readRepeat({ at: "23:59", days: [5, 1, 1] })).toEqual({ at: "23:59", days: [1, 5] });
    expect(readRepeat({ at: "09:00", days: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ at: "09:00" });
    expect(readRepeat({ at: "09:00", days: null, monthDay: 31 })).toEqual({ at: "09:00", monthDay: 31 });
  });
  it("refuses what is not one", () => {
    for (const bad of [null, undefined, "09:00", [], {}, { at: "9:00" }, { at: "24:00" }, { at: "09:60" }, { at: "09:00", days: [] }, { at: "09:00", days: [7] }, { at: "09:00", days: 1 },
      { at: "09:00", days: [1.5] }, { at: "09:00", monthDay: 0 }, { at: "09:00", monthDay: 32 }, { at: "09:00", days: [1], monthDay: 1 }]) expect(readRepeat(bad), JSON.stringify(bad)).toBeNull();
  });
  it("tells two rules apart", () => {
    expect(sameRepeat(WEEKDAYS, { at: "09:00", days: [1, 2, 3, 4, 5] })).toBe(true);
    expect(sameRepeat(WEEKDAYS, { at: "09:00" })).toBe(false);
    expect(sameRepeat(undefined, undefined)).toBe(true);
    expect(sameRepeat(WEEKDAYS, undefined)).toBe(false);
  });
});

describe("the next time", () => {
  it("is the next day the rule holds for, over a weekend and a year's end", () => {
    expect(said(nextRepeat(WEEKDAYS, at(2026, 12, 24, 8)))).toBe("2026-12-24 09:00"); // Thursday, still ahead
    expect(said(nextRepeat(WEEKDAYS, at(2026, 12, 24, 9)))).toBe("2026-12-25 09:00"); // at the very minute: the one after
    expect(said(nextRepeat(WEEKDAYS, at(2026, 12, 25, 10)))).toBe("2026-12-28 09:00"); // Friday to Monday
    expect(said(nextRepeat({ at: "07:30" }, at(2026, 12, 31, 8)))).toBe("2027-01-01 07:30");
    expect(said(nextRepeat({ at: "09:00", days: [4] }, at(2026, 12, 24, 9)))).toBe("2026-12-31 09:00"); // a week on
  });
  it("is the month's last day where the month is too short", () => {
    const r = { at: "09:00", monthDay: 31 };
    expect(said(nextRepeat(r, at(2027, 1, 31, 10)))).toBe("2027-02-28 09:00");
    expect(said(nextRepeat(r, at(2027, 2, 28, 10)))).toBe("2027-03-31 09:00");
    expect(said(nextRepeat({ at: "09:00", monthDay: 24 }, at(2026, 12, 24, 10)))).toBe("2027-01-24 09:00");
  });
  it("is one time, however many were missed", () => {
    expect(said(nextRepeat(WEEKDAYS, at(2026, 12, 14, 9)))).toBe("2026-12-15 09:00");
    expect(said(nextRepeat(WEEKDAYS, at(2026, 12, 28, 11)))).toBe("2026-12-29 09:00");
  });
});

describe("when the clocks change (New York)", () => {
  inZone("America/New_York");
  it("stays at 9:00 on the wall on both sides", () => {
    const before = nextRepeat({ at: "09:00" }, at(2026, 3, 6, 12)), after = nextRepeat({ at: "09:00" }, before);
    expect([said(before), said(after)]).toEqual(["2026-03-07 09:00", "2026-03-08 09:00"]);
    expect(after - before).toBe(23 * 3_600_000); // March 8 is an hour short
  });
  it("comes an hour later on the day its time is skipped, and never twice on the day it is there twice", () => {
    const r = { at: "02:30" };
    const spring = nextRepeat(r, at(2026, 3, 7, 12));
    expect(said(spring)).toBe("2026-03-08 03:30");
    expect(said(nextRepeat(r, spring))).toBe("2026-03-09 02:30");
    const autumn = nextRepeat({ at: "01:30" }, at(2026, 10, 31, 12));
    expect(said(autumn)).toBe("2026-11-01 01:30");
    expect(said(nextRepeat({ at: "01:30" }, autumn))).toBe("2026-11-02 01:30");
  });
});

describe("a day and a time", () => {
  it("is that moment where the person is, and nothing for a day that is not one", () => {
    expect(momentOf("2026-12-28", "09:00")).toBe(at(2026, 12, 28, 9));
    for (const [d, t] of [["2026-02-30", "09:00"], ["2026-13-01", "09:00"], ["soon", "09:00"], ["2026-12-28", "9:00"]] as const) expect(momentOf(d, t)).toBeNull();
  });
});

it("says a rule in words", () => {
  const nine = new Date(2026, 0, 5, 9).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  expect(repeatSaid({ at: "09:00" })).toBe(`every day at ${nine}`);
  expect(repeatSaid(WEEKDAYS)).toBe(`every weekday at ${nine}`);
  expect(repeatSaid({ at: "09:00", days: [0, 6] })).toBe(`every Saturday and Sunday at ${nine}`);
  expect(repeatSaid({ at: "09:00", monthDay: 24 })).toBe(`every month on day 24 at ${nine}`);
});
