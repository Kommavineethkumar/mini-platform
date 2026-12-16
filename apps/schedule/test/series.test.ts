import { describe, expect, it } from "vitest";
import {
  LIMITS, addDays, dayFromKey, dayKey, daysBetween, eventProblem, expandEvents, ignoresDayChange, isWeekend, repeatSaid, shiftSeries, skipDay,
  type Person, type ScheduleEvent, type Stored,
} from "../src/model";

// February 2024, in the local time of whoever runs the tests: the 5th is a Monday, the 10th a Saturday.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };

const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Standup", kind: "meeting", start: at(5, 9), end: at(5, 10), host: rico, attendees: [], ...o,
});
const stored = (id: string, o: Partial<ScheduleEvent> = {}, where: Partial<Stored> = {}): Stored => ({
  id, value: event(o), private: false, readOnly: false, ...where,
});
/** Monday the 5th up to, and not including, Monday the 12th. */
const week = { start: at(5, 0), end: at(12, 0) };
const days = (events: Stored[], range = week) => expandEvents(events, range).map((o) => o.day).sort();

describe("calendar days", () => {
  it("names a day and reads the name back", () => {
    expect(dayKey(at(5, 9))).toBe("2024-02-05");
    expect(dayFromKey("2024-02-05")).toBe(at(5, 0));
  });

  it("refuses a day that does not exist or is not written as one", () => {
    expect(dayFromKey("2024-02-31")).toBeNull();
    expect(dayFromKey("2024-13-01")).toBeNull();
    expect(dayFromKey("5/2/2024")).toBeNull();
    expect(dayFromKey("")).toBeNull();
  });

  it("counts whole days between two moments, whatever their times", () => {
    expect(daysBetween(at(5, 23), at(6, 1))).toBe(1);
    expect(daysBetween(at(5, 9), at(5, 22))).toBe(0);
    expect(daysBetween(at(12, 0), at(5, 0))).toBe(-7);
  });

  it("counts days across a daylight-saving change", () => {
    // The 10th of March 2024 is 23 hours long where the clocks change that day.
    expect(daysBetween(new Date(2024, 2, 9, 12).getTime(), new Date(2024, 2, 11, 12).getTime())).toBe(2);
  });

  it("knows a weekend", () => {
    expect(isWeekend(at(10, 12))).toBe(true);
    expect(isWeekend(at(11, 12))).toBe(true);
    expect(isWeekend(at(12, 12))).toBe(false);
  });
});

describe("expandEvents", () => {
  it("gives a single event one occurrence, carrying where it lives", () => {
    const [o, ...rest] = expandEvents([stored("a", {}, { readOnly: true })], week);
    expect(rest).toEqual([]);
    expect(o).toMatchObject({ id: "a", eventId: "a", day: "2024-02-05", repeating: false, private: false, readOnly: true });
    expect(o!.value).toMatchObject({ start: at(5, 9), end: at(5, 10) });
  });

  it("leaves out a single event that does not touch the range, whose end is exclusive", () => {
    expect(days([stored("a", { start: at(13, 9), end: at(13, 10) })])).toEqual([]);
    expect(days([stored("a", { start: at(12, 0), end: at(12, 1) })])).toEqual([]);
    expect(days([stored("a", { start: at(4, 23), end: at(5, 0) })])).toEqual([]);
    expect(days([stored("a", { start: at(4, 23), end: at(5, 1) })])).toEqual(["2024-02-04"]);
  });

  it("keeps an Only me event apart from a shared one with the same id", () => {
    const out = expandEvents([stored("a"), stored("a", {}, { private: true })], week);
    expect(out.map((o) => o.id).sort()).toEqual(["a", "me:a"]);
    expect(out.find((o) => o.id === "me:a")!.private).toBe(true);
  });

  it("repeats a daily event on every day of the range, each at the same time", () => {
    const out = expandEvents([stored("a", { repeat: "daily" })], week).sort((x, y) => x.value.start - y.value.start);
    expect(out.map((o) => o.day)).toEqual(["2024-02-05", "2024-02-06", "2024-02-07", "2024-02-08", "2024-02-09", "2024-02-10", "2024-02-11"]);
    expect(out[2]).toMatchObject({ id: "a@2024-02-07", eventId: "a", repeating: true });
    expect(out[2]!.value).toMatchObject({ title: "Standup", start: at(7, 9), end: at(7, 10) });
  });

  it("does not start a series before its first day", () => {
    expect(days([stored("a", { repeat: "daily", start: at(8, 9), end: at(8, 10) })])).toEqual(["2024-02-08", "2024-02-09", "2024-02-10", "2024-02-11"]);
    expect(days([stored("a", { repeat: "daily" })], { start: at(1, 0), end: at(5, 0) })).toEqual([]);
  });

  it("keeps a weekday series off the weekend", () => {
    expect(days([stored("a", { repeat: "weekdays" })])).toEqual(["2024-02-05", "2024-02-06", "2024-02-07", "2024-02-08", "2024-02-09"]);
  });

  it("repeats a weekly event on its own day of the week", () => {
    const wed = stored("a", { repeat: "weekly", start: at(7, 9), end: at(7, 10) });
    expect(days([wed], { start: at(5, 0), end: new Date(2024, 2, 4).getTime() })).toEqual(["2024-02-07", "2024-02-14", "2024-02-21", "2024-02-28"]);
  });

  it("stops after the last day of a series, which is itself included", () => {
    expect(days([stored("a", { repeat: "daily", until: "2024-02-07" })])).toEqual(["2024-02-05", "2024-02-06", "2024-02-07"]);
  });

  it("leaves out the days deleted from a series", () => {
    expect(days([stored("a", { repeat: "daily", until: "2024-02-08", skipped: ["2024-02-06", "2024-02-08"] })])).toEqual(["2024-02-05", "2024-02-07"]);
  });

  it("finds a late occurrence that started the day before the range", () => {
    const late = stored("a", { repeat: "daily", start: at(5, 23), end: at(6, 1) });
    const out = expandEvents([late], { start: at(7, 0), end: at(8, 0) }).sort((x, y) => x.value.start - y.value.start);
    expect(out.map((o) => o.day)).toEqual(["2024-02-06", "2024-02-07"]);
    expect(out[0]!.value).toMatchObject({ start: at(6, 23), end: at(7, 1) });
  });

  it("stays at the same time of day across a daylight-saving change", () => {
    const first = new Date(2024, 2, 8, 9, 30).getTime();
    const out = expandEvents([stored("a", { repeat: "daily", start: first, end: first + 30 * 60_000 })], { start: new Date(2024, 2, 9).getTime(), end: new Date(2024, 2, 13).getTime() });
    expect(out).toHaveLength(4);
    for (const o of out) {
      expect([new Date(o.value.start).getHours(), new Date(o.value.start).getMinutes()]).toEqual([9, 30]);
      expect([new Date(o.value.end).getHours(), new Date(o.value.end).getMinutes()]).toEqual([10, 0]);
    }
  });
});

describe("shiftSeries", () => {
  it("moves a single event to where it was dropped", () => {
    expect(shiftSeries(event(), { start: at(5, 9), end: at(5, 10) }, { start: at(7, 14), end: at(7, 15) })).toMatchObject({ start: at(7, 14), end: at(7, 15) });
  });

  it("changes the time of every day of a daily series, from whichever day was dragged", () => {
    const moved = shiftSeries(event({ repeat: "daily" }), { start: at(7, 9), end: at(7, 10) }, { start: at(7, 9, 30), end: at(7, 10, 30) });
    expect(moved).toMatchObject({ repeat: "daily", start: at(5, 9, 30), end: at(5, 10, 30) });
  });

  it("ignores a change of day for a series that occurs every day anyway", () => {
    const moved = shiftSeries(event({ repeat: "daily" }), { start: at(5, 9), end: at(5, 10) }, { start: at(7, 11), end: at(7, 12) });
    expect(moved).toMatchObject({ start: at(5, 11), end: at(5, 12) });
    expect(ignoresDayChange(event({ repeat: "daily" }))).toBe(true);
    expect(ignoresDayChange(event({ repeat: "weekdays" }))).toBe(true);
    expect(ignoresDayChange(event({ repeat: "weekly" }))).toBe(false);
    expect(ignoresDayChange(event())).toBe(false);
  });

  it("moves a weekly series to another day, with its last day and its deleted days", () => {
    const series = event({ repeat: "weekly", until: "2024-02-26", skipped: ["2024-02-12"] });
    const moved = shiftSeries(series, { start: at(19, 9), end: at(19, 10) }, { start: at(21, 9), end: at(21, 10) });
    expect(moved).toMatchObject({ start: at(7, 9), end: at(7, 10), until: "2024-02-28", skipped: ["2024-02-14"] });
  });

  it("resizes every occurrence of a series", () => {
    const moved = shiftSeries(event({ repeat: "weekly" }), { start: at(12, 9), end: at(12, 10) }, { start: at(12, 9), end: at(12, 11, 30) });
    expect(moved).toMatchObject({ start: at(5, 9), end: at(5, 11, 30) });
    expect(moved.until).toBeUndefined();
    expect(moved.skipped).toBeUndefined();
  });
});

describe("skipDay", () => {
  it("deletes one day, keeping the list in order and without repeats", () => {
    const once = skipDay(event({ repeat: "daily", skipped: ["2024-02-09"] }), "2024-02-06")!;
    expect(once.skipped).toEqual(["2024-02-06", "2024-02-09"]);
    expect(skipDay(once, "2024-02-06")!.skipped).toEqual(["2024-02-06", "2024-02-09"]);
  });

  it("says when there is no room left for another deleted day", () => {
    const full = event({ repeat: "daily", skipped: Array.from({ length: LIMITS.skipped }, (_, i) => dayKey(addDays(at(5, 0), i + 1))) });
    expect(skipDay(full, "2024-02-05")).toBeNull();
    expect(skipDay(full, full.skipped![0]!)).not.toBeNull();
  });
});

describe("words and validation of a series", () => {
  it("says how an event repeats, and nothing for one that does not", () => {
    expect(repeatSaid(event())).toBeNull();
    expect(repeatSaid(event({ repeat: "none" }))).toBeNull();
    expect(repeatSaid(event({ repeat: "daily" }))).toBe("Repeats every day");
    expect(repeatSaid(event({ repeat: "weekdays" }))).toBe("Repeats every weekday");
    expect(repeatSaid(event({ repeat: "weekly" }))).toBe("Repeats every week");
  });

  it("accepts a well-formed series and a live event", () => {
    expect(eventProblem(event({ repeat: "weekly", until: "2024-03-04", skipped: ["2024-02-12"], live: true }))).toBeNull();
    expect(eventProblem(event({ repeat: "weekdays" }))).toBeNull();
  });

  it("refuses a series that cannot be drawn", () => {
    expect(eventProblem({ ...event(), repeat: "hourly" })).toBe("Choose how the event repeats.");
    expect(eventProblem(event({ repeat: "daily", until: "2024-02-31" }))).toBe("The day the repeat ends is not a real day.");
    expect(eventProblem(event({ repeat: "daily", until: "2024-02-01" }))).toBe("The repeat ends before the event starts.");
    expect(eventProblem(event({ repeat: "daily", skipped: ["soon"] }))).toBe("The list of skipped days is not valid.");
    expect(eventProblem(event({ repeat: "daily", start: at(5, 9), end: at(6, 9, 5) }))).toBe("A repeating event has to be shorter than a day.");
    expect(eventProblem(event({ repeat: "weekdays", start: at(10, 9), end: at(10, 10) }))).toBe("A weekday event has to start on a weekday.");
    expect(eventProblem({ ...event(), live: "yes" })).toBe("Live must be on or off.");
  });
});
