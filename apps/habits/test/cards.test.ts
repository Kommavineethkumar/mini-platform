import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { allDays, habitDays, todayWidget } from "../src/cards";
import { type Habit, habitView, type HabitView, Marks, readPage, tally, withMark, type YearPage } from "../src/core";
import { parseDate, yearOf } from "../src/days";
import { newHabit } from "../src/edits";

const D = (date: string): number => parseDate(date) ?? Number.NaN;
function view(input: Parameters<typeof newHabit>[0], days: string[], today: string): HabitView {
  const pages = new Map<number, YearPage>(), marks = new Marks(), h: Habit = newHabit({ name: "Read", from: "2026-01-01", ...input }, "h1", D(today), 1);
  for (const d of days) { const day = D(d.slice(0, 10)), y = yearOf(day); pages.set(y, withMark(pages.get(y) ?? readPage(null), day, { n: d.endsWith("-") ? 0 : 1, skip: d.endsWith("-") })); }
  for (let y = yearOf(D(today)); y >= 2025; y--) marks.add(y, pages.get(y) ?? readPage(null));
  return habitView(h, marks, D(today));
}

it("takes back in the widget only what its button added, at the most a day holds", () => {
  const today = "2026-12-24", h = newHabit({ name: "Steps", from: "2026-01-01", amount: 100_000 }, "h1", D(today), 1), marks = new Marks();
  marks.add(2026, withMark(readPage(null), D(today), { n: 95_000, skip: false }));
  const v = habitView(h, marks, D(today));
  expect(todayWidget([v], tally([v]), today, [v]).items?.[0]?.action).toMatchObject({ input: { add: 10_000 }, undo: { input: { add: -5_000 } } });
});

describe("the last 7 days", () => {
  it("cross a month and a year", () => {
    expect(habitDays(view({}, ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-03"], "2026-12-03"))).toEqual({ text: "4 of the last 7 days", from: "2026-11-27", marks: ["missed", "missed", "done", "done", "done", "missed", "done"] });
    expect(habitDays(view({}, ["2026-12-31", "2027-01-01"], "2027-01-02"))).toMatchObject({ from: "2026-12-27", marks: ["missed", "missed", "missed", "missed", "done", "done", "today"] });
  });
  it("count only the days it was due, and simply the days for a number of times a week", () => {
    // Thursday 24 December: due on Monday, Wednesday and Friday, and the one on Monday was skipped.
    expect(habitDays(view({ days: ["mon", "wed", "fri"] }, ["2026-12-18", "2026-12-21-", "2026-12-23"], "2026-12-24"))).toMatchObject({ text: "2 of 2 days it was due in the last 7", marks: ["done", "off", "off", "off", "off", "done", "off"] });
    expect(habitDays(view({ times: 3 }, ["2026-12-19", "2026-12-22"], "2026-12-24"))).toMatchObject({ text: "2 of the last 7 days, today still open", marks: ["off", "done", "off", "off", "done", "off", "today"] });
  });
  it("of all habits: a day is done when all it asked for was", () => {
    const a = view({}, ["2026-12-20", "2026-12-23", "2026-12-24"], "2026-12-24"), b = view({ from: "2026-12-22" }, ["2026-12-24"], "2026-12-24");
    expect(allDays([a, b])).toMatchObject({ text: "All habits done on 2 days of the last 7", marks: ["missed", "missed", "done", "missed", "missed", "partly", "done"] });
    expect(allDays([a, view({ from: "2026-12-10" }, [], "2026-12-24")])).toMatchObject({ text: "Some habits done on 2 days of the last 7, today still open" });
    expect([allDays([]), allDays([view({}, ["2026-12-24"], "2026-12-24")])]).toEqual([undefined, undefined]);
  });
  it("stay small with a hundred habits, and Mini can draw them", () => {
    const many = Array.from({ length: 100 }, () => view({}, ["2026-12-23"], "2026-12-24")), w = todayWidget(many, tally(many), "2026-12-24", many);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.filter((i) => i.days)).toHaveLength(20);
  });
});
