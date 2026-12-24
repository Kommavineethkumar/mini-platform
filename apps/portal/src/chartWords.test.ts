import { expect, it } from "vitest";
import { eventsPerDayLabel, eventsPerHourLabel } from "./chartWords";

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
