import { afterEach, expect, it } from "vitest";
import { eventsPerDayLabel, eventsPerHourLabel } from "./chartWords";
import { activityDays, hourlyBuckets } from "./util";

const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const NOW = new Date(2026, 11, 24, 15, 20).getTime();
const at = (values: number[], last: number, n: number) => { values[values.length - 1 - last] = n; return values; };

it("says what the hourly chart counts, over how long, and its highest hour", () => {
  const hour = new Date(2026, 11, 24, 13).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  expect(eventsPerHourLabel(at(at(new Array(24).fill(0), 2, 12), 0, 3), NOW)).toBe(`Events per hour over the last 24 hours: 15 in all, the most 12 at ${hour}`);
  expect(eventsPerHourLabel(new Array(24).fill(0), NOW)).toBe("Events per hour over the last 24 hours: none");
});

it("says what the daily chart counts, over how many days, its highest day and today", () => {
  const day = new Date(2026, 11, 19).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  expect(eventsPerDayLabel(at(at(new Array(14).fill(1), 5, 40), 0, 3), NOW)).toBe(`Events per day over the last 14 days: the most 40 on ${day}, 3 today`);
  expect(eventsPerDayLabel(at(new Array(14).fill(1), 0, 9), NOW)).toBe("Events per day over the last 14 days: the most 9 today");
  expect(eventsPerDayLabel(new Array(14).fill(0), NOW)).toBe("Events per day over the last 14 days: none");
});

// The Portal counts by the days of UTC: a bar is named by its own day, whatever day it is where the reader is.
it.each([
  ["Asia/Kolkata", "2026-12-24T20:30:00Z", "the most 40 on December 24"], // 02:00 on the 25th there
  ["America/New_York", "2026-12-25T01:00:00Z", "the most 40 on December 24, 0 on December 25"], // 20:00 on the 24th there
])("names the day the events were counted on in %s", (tz, now, said) => {
  process.env.TZ = tz;
  const at = Date.parse(now), days = activityDays([{ day: "2026-12-24", count: 40 }], 2, at);
  expect(eventsPerDayLabel(days, at)).toBe(`Events per day over the last 14 days: ${said}`);
});

it("names the reader's own hour where the clock is half an hour off", () => {
  process.env.TZ = "Asia/Kolkata";
  const clock = (h: number, m: number) => new Date(2026, 11, 24, h, m).getTime();
  // Three events at 11:10, looked at at 13:45: the highest hour is the one from 11:00.
  const hour = new Date(clock(11, 0)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), now = clock(13, 45);
  expect(eventsPerHourLabel(hourlyBuckets([clock(11, 10), clock(11, 10), clock(11, 10), clock(13, 5)], now), now)).toBe(`Events per hour over the last 24 hours: 4 in all, the most 3 at ${hour}`);
});
