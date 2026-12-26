import { describe, expect, it } from "vitest";
import { dayKey, monthWeeks, type ScheduleEvent, type Stored } from "../src/model";
import { USUAL, daysHidden, hiddenEvents, hourBy, monthShown, readView, weekShown, weekStep, workdayIn, type ViewOptions } from "../src/viewOptions";
import { weekDays } from "../src/model";

const on = (m: number, d: number, h = 0) => new Date(2026, m - 1, d, h).getTime();
const keys = (days: readonly number[]) => days.map((d) => dayKey(d).slice(5));
const work: ViewOptions = { ...USUAL, weekend: false }, few: ViewOptions = { ...USUAL, few: true };
const ev = (id: string, start: number, end: number, more: Partial<ScheduleEvent> = {}): Stored => ({ id, private: false, readOnly: false, value: { title: id, kind: "meeting", start, end, host: { id: "me", name: "Ravi" }, attendees: [], ...more } });

describe("the week as somebody likes it", () => {
  it("goes without the weekend, whichever day the week starts on", () => {
    for (const start of [0, 1] as const) expect(keys(weekShown(on(12, 23), start, work))).toEqual(["12-21", "12-22", "12-23", "12-24", "12-25"]);
    expect(weekShown(on(12, 23), 1, USUAL)).toHaveLength(7);
  });

  it("shows the weekend while it is where the person went, and leaves it again with the next step", () => {
    const saturday = on(12, 26);
    expect(keys(weekShown(saturday, 1, work))).toContain("12-26");
    const next = weekStep(saturday, 1, 1, work);
    expect(keys(weekShown(next, 1, work))).toEqual(["12-28", "12-29", "12-30", "12-31", "01-01"]);
    // Where the week starts on Sunday, the Saturday is its last day.
    expect(dayKey(workdayIn(saturday, 0))).toBe("2026-12-21");
    expect(keys(weekShown(weekStep(saturday, -1, 0, work), 0, work))[0]).toBe("12-14");
  });

  it("goes three days at a time from any day", () => {
    expect(keys(weekShown(on(12, 26, 15), 1, few))).toEqual(["12-26", "12-27", "12-28"]);
    expect(dayKey(weekStep(on(12, 26), 1, 1, few))).toBe("2026-12-29");
    expect(dayKey(weekStep(on(12, 26), -1, 1, few))).toBe("2026-12-23");
  });
});

describe("the month without the weekend", () => {
  it("keeps five days of each week, and today when the person asked for it", () => {
    const weeks = monthWeeks(on(12, 26), 1);
    expect(monthShown(weeks, on(12, 1), on(12, 26), work).every((w) => w.length === 5)).toBe(true);
    expect(monthShown(weeks, on(12, 26), on(12, 26), work)).toBe(weeks);
    expect(monthShown(weeks, on(12, 1), on(12, 26), USUAL)).toBe(weeks);
  });
});

it("counts what is hidden, but not what also shows on a day that is drawn", () => {
  const all = weekDays(on(12, 21), 1), shown = weekShown(on(12, 21), 1, work), hidden = daysHidden(all, shown);
  const stored = [ev("dinner", on(12, 26, 19), on(12, 26, 21)), ev("trip", on(12, 24), on(12, 29)), ev("run", on(12, 1, 7), on(12, 1, 8), { repeat: "daily" }), ev("review", on(12, 23, 9), on(12, 23, 10))];
  expect(keys(hidden)).toEqual(["12-26", "12-27"]);
  expect(hiddenEvents(stored, hidden, shown).map((o) => o.eventId).sort()).toEqual(["dinner", "run", "run"]);
  expect(hiddenEvents(stored, hidden, shown, (o) => o.eventId === "dinner")).toHaveLength(1);
  expect(hiddenEvents(stored, [], shown)).toEqual([]);
});

it("reads what was kept, and anything else as it usually is", () => {
  expect(readView({ weekend: false, few: true, hour: "large", weekNumbers: true, lines: true })).toEqual({ weekend: false, few: true, hour: "large", weekNumbers: true, lines: true });
  for (const odd of [null, 7, "x", {}, { weekend: "no", few: 1, hour: "huge", weekNumbers: null }]) expect(readView(odd)).toEqual(USUAL);
});

it("makes hours taller and shorter until the end", () => {
  expect([hourBy("small", -1), hourBy("small", 1), hourBy("medium", 1), hourBy("large", 1)]).toEqual(["small", "medium", "large", "large"]);
});
