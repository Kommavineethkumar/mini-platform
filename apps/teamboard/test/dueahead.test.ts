// Due dates ahead (Labs), the pure part: fourteen days on the calendar, across clock changes, months and years, and the words.
import { afterEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { AHEAD_DAYS, aheadOf, applyDue, dayLabel, dayNumber, dayTop, dueWords, onStrip, pastLabel, standsOut, untilTomorrow } from "../src/dueAhead";

const t = (due: string | null, column = "todo") => ({ due, column }) as Task;
const many = (due: string, n: number) => Array.from({ length: n }, () => t(due));
afterEach(() => { vi.unstubAllEnvs(); });

it("counts open tasks by day: today, thirteen more, and those past their date", () => {
  const a = aheadOf([t("2026-12-24"), t("2026-12-24", "done"), t("2027-01-06"), t("2027-01-07"), t("2026-12-23"), t("2020-01-01"), t(null), t("soon")], "2026-12-24", "done");
  expect([a.past, a.total, a.days.length, a.days[0]?.count, a.days[13]?.day, a.days[13]?.count]).toEqual([2, 4, AHEAD_DAYS, 1, "2027-01-06", 1]);
  expect(a.days.filter((d) => d.weekend).map((d) => d.day)).toEqual(["2026-12-26", "2026-12-27", "2027-01-02", "2027-01-03"]);
  expect(a.days.filter((d) => d.week).map((d) => d.day)).toEqual(["2026-12-28", "2027-01-04"]);
});

it("has every day once in the weeks the clocks change and over a leap day", () => {
  for (const [from, to] of [["2026-03-05", "2026-03-18"], ["2026-03-26", "2026-04-08"], ["2026-10-20", "2026-11-02"], ["2028-02-20", "2028-03-04"]]) {
    const days = aheadOf([], from ?? "", undefined).days.map((d) => d.day);
    expect([new Set(days).size, days.at(-1)]).toEqual([AHEAD_DAYS, to]);
  }
});

it("keeps one day, or all past their date, and drops a day that left the strip", () => {
  const list = [t("2026-12-24"), t("2026-12-25"), t("2026-12-25", "done"), t("2026-12-01"), t(null)];
  expect([applyDue(list, "2026-12-25", "2026-12-24", "done").length, applyDue(list, "past", "2026-12-24", "done").length]).toEqual([1, 1]);
  expect(applyDue(list, null, "2026-12-24", "done")).toBe(list);
  const next = aheadOf(list, "2026-12-25", "done");
  expect([onStrip("2026-12-24", next), onStrip("2026-12-25", next), onStrip("past", next)]).toEqual([false, true, true]);
});

it("says each day in words", () => {
  const { days } = aheadOf([t("2026-12-24"), ...many("2027-01-01", 2)], "2026-12-24", undefined);
  const [first, second] = days, jan = days.find((d) => d.day === "2027-01-01");
  if (!first || !second || !jan) throw new Error("no days");
  expect([dayLabel(first), dayLabel(second), dayLabel(jan)]).toEqual(["Thursday, December 24, today: 1 task due", "Friday, December 25: nothing due", "Friday, January 1: 2 tasks due"]);
  expect([dayTop(first), dayNumber(first), dayTop(jan), dayNumber(jan)]).toEqual(["Today", "24", "Fri", "Jan 1"]);
  expect([pastLabel(1), pastLabel(4), dueWords("past"), dueWords("2027-01-01")]).toEqual(["1 task past its date", "4 tasks past their date", "Past their date", "Due Jan 1"]);
});

it("points out a day only when it clearly stands out", () => {
  const say = (tasks: Task[], part = false) => standsOut(aheadOf(tasks, "2026-12-24", undefined), part);
  expect([say(many("2026-12-29", 5)), say(many("2026-12-24", 3)), say(many("2026-12-25", 3), true), say(many("2026-12-31", 4))])
    .toEqual(["5 tasks are due on Tuesday.", "3 tasks are due today.", "3 of the tasks shown are due tomorrow.", "4 tasks are due on Thursday, December 31."]);
  expect([say([]), say(many("2026-12-29", 2)), say([...many("2026-12-29", 5), ...many("2026-12-30", 3)]), say(many("2026-12-01", 9))]).toEqual(["", "", "", ""]);
});

it("finds the next local midnight on days of 23, 24 and 25 hours", () => {
  const hours = (d: Date) => untilTomorrow(d) / 3_600_000;
  vi.stubEnv("TZ", "Europe/Berlin");
  if (new Date(2026, 6, 1).getTimezoneOffset() === -120) expect([hours(new Date(2026, 2, 29)), hours(new Date(2026, 5, 1)), hours(new Date(2026, 9, 25))]).toEqual([23, 24, 25]);
  const late = new Date(2026, 11, 24, 23, 59, 59);
  expect(untilTomorrow(late)).toBe(1000);
});
