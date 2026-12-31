// Richer repeats: monthly, yearly, every N, and an end by date or by count. The rules for awkward dates are stated here.
import { describe, expect, it } from "vitest";
import {
  eventProblem, expandEvents, ignoresDayChange, lastDay, repeatSaid, shiftSeries,
  type Person, type ScheduleEvent, type Stored,
} from "../src/model";

const on = (y: number, m: number, d: number, h = 9, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Rent", kind: "meeting", start: on(2024, 1, 31), end: on(2024, 1, 31, 10), host: rico, attendees: [], ...o,
});
const stored = (o: Partial<ScheduleEvent> = {}): Stored => ({ id: "a", value: event(o), private: false, readOnly: false });
const days = (o: Partial<ScheduleEvent>, from: number, to: number) =>
  expandEvents([stored(o)], { start: from, end: to }).map((x) => x.day).sort();
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};

describe("repeats monthly, yearly and every N days/weeks/months, until an end date or count", () => {
  it("repeats monthly on the same day of the month", () => {
    expect(days({ repeat: "monthly", start: on(2024, 1, 15), end: on(2024, 1, 15, 10) }, on(2024, 1, 1, 0), on(2024, 5, 1, 0)))
      .toEqual(["2024-01-15", "2024-02-15", "2024-03-15", "2024-04-15"]);
  });

  it("repeats yearly on the same day of the year", () => {
    expect(days({ repeat: "yearly", start: on(2024, 3, 9), end: on(2024, 3, 9, 10) }, on(2025, 1, 1, 0), on(2026, 12, 31, 0)))
      .toEqual(["2025-03-09", "2026-03-09"]);
  });

  it("repeats every N days, weeks, months and years", () => {
    const first = { start: on(2024, 2, 5), end: on(2024, 2, 5, 10) };
    expect(days({ ...first, repeat: "daily", every: 3 }, on(2024, 2, 5, 0), on(2024, 2, 15, 0))).toEqual(["2024-02-05", "2024-02-08", "2024-02-11", "2024-02-14"]);
    expect(days({ ...first, repeat: "weekly", every: 2 }, on(2024, 2, 5, 0), on(2024, 3, 10, 0))).toEqual(["2024-02-05", "2024-02-19", "2024-03-04"]);
    expect(days({ ...first, repeat: "monthly", every: 3 }, on(2024, 2, 1, 0), on(2024, 12, 1, 0))).toEqual(["2024-02-05", "2024-05-05", "2024-08-05", "2024-11-05"]);
    expect(days({ ...first, repeat: "yearly", every: 2 }, on(2025, 1, 1, 0), on(2026, 12, 1, 0))).toEqual(["2026-02-05"]);
  });

  it("ends on the last day given, which is itself included", () => {
    expect(days({ repeat: "monthly", start: on(2024, 1, 15), end: on(2024, 1, 15, 10), until: "2024-03-15" }, on(2024, 1, 1, 0), on(2024, 8, 1, 0)))
      .toEqual(["2024-01-15", "2024-02-15", "2024-03-15"]);
  });

  it("ends after a number of times, counted from the first one", () => {
    const first = { start: on(2024, 2, 5), end: on(2024, 2, 5, 10) };
    expect(days({ ...first, repeat: "weekly", every: 2, count: 3 }, on(2024, 2, 1, 0), on(2024, 8, 1, 0))).toEqual(["2024-02-05", "2024-02-19", "2024-03-04"]);
    expect(days({ ...first, repeat: "weekdays", count: 7 }, on(2024, 2, 1, 0), on(2024, 3, 1, 0)))
      .toEqual(["2024-02-05", "2024-02-06", "2024-02-07", "2024-02-08", "2024-02-09", "2024-02-12", "2024-02-13"]);
    // A range that starts after the first occurrences still counts them.
    expect(days({ ...first, repeat: "daily", count: 4 }, on(2024, 2, 7, 0), on(2024, 3, 1, 0))).toEqual(["2024-02-07", "2024-02-08"]);
    expect(days({ ...first, repeat: "monthly", count: 2 }, on(2024, 3, 1, 0), on(2024, 8, 1, 0))).toEqual(["2024-03-05"]);
  });

  it("counts a deleted day as one of the times, and ends on whichever of the day and the count comes first", () => {
    const first = { start: on(2024, 2, 5), end: on(2024, 2, 5, 10) };
    expect(days({ ...first, repeat: "daily", count: 3, skipped: ["2024-02-06"] }, on(2024, 2, 1, 0), on(2024, 3, 1, 0))).toEqual(["2024-02-05", "2024-02-07"]);
    expect(days({ ...first, repeat: "daily", count: 5, until: "2024-02-06" }, on(2024, 2, 1, 0), on(2024, 3, 1, 0))).toEqual(["2024-02-05", "2024-02-06"]);
    expect(lastDay(event({ ...first, repeat: "daily", count: 5, until: "2024-02-06" }))).toBe(on(2024, 2, 6, 0));
    expect(lastDay(event({ ...first, repeat: "daily", count: 5 }))).toBe(on(2024, 2, 9, 0));
    expect(lastDay(event({ ...first, repeat: "daily" }))).toBeNull();
  });
});

describe("awkward dates", () => {
  it("monthly on the 31st lands on the last day of shorter months", () => {
    expect(days({ repeat: "monthly" }, on(2024, 1, 1, 0), on(2024, 7, 1, 0)))
      .toEqual(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31", "2024-06-30"]);
    expect(days({ repeat: "monthly" }, on(2025, 2, 1, 0), on(2025, 3, 1, 0))).toEqual(["2025-02-28"]);
  });

  it("monthly on the 30th stays on the 30th where there is one", () => {
    expect(days({ repeat: "monthly", start: on(2024, 1, 30), end: on(2024, 1, 30, 10) }, on(2024, 2, 1, 0), on(2024, 4, 1, 0)))
      .toEqual(["2024-02-29", "2024-03-30"]);
  });

  it("yearly on 29 February lands on 28 February in other years", () => {
    expect(days({ repeat: "yearly", start: on(2024, 2, 29), end: on(2024, 2, 29, 10) }, on(2024, 1, 1, 0), on(2029, 1, 1, 0)))
      .toEqual(["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  });

  it("a monthly series keeps its clock time across a daylight-saving change", () => inZone("America/New_York", () => {
    // Clocks go forward on 10 March 2024 and back on 3 November 2024 in New York.
    const out = expandEvents([stored({ repeat: "monthly", start: on(2024, 1, 31, 9, 30), end: on(2024, 1, 31, 10, 15) })], { start: on(2024, 1, 1, 0), end: on(2025, 1, 1, 0) })
      .sort((a, b) => a.value.start - b.value.start);
    expect(out).toHaveLength(12);
    for (const o of out) {
      const [s, e] = [new Date(o.value.start), new Date(o.value.end)];
      expect([s.getHours(), s.getMinutes(), e.getHours(), e.getMinutes()]).toEqual([9, 30, 10, 15]);
    }
    // The same clock time is a different instant either side of the change: 14:30 UTC in winter, 13:30 UTC in summer.
    expect(new Date(out[1]?.value.start ?? 0).toISOString()).toBe("2024-02-29T14:30:00.000Z");
    expect(new Date(out[2]?.value.start ?? 0).toISOString()).toBe("2024-03-31T13:30:00.000Z");
    expect(new Date(out[10]?.value.start ?? 0).toISOString()).toBe("2024-11-30T14:30:00.000Z");
  }));

  it("an every-two-weeks series stays on its weeks across a daylight-saving change", () => inZone("America/New_York", () => {
    expect(days({ repeat: "weekly", every: 2, start: on(2024, 3, 4), end: on(2024, 3, 4, 10) }, on(2024, 3, 1, 0), on(2024, 4, 20, 0)))
      .toEqual(["2024-03-04", "2024-03-18", "2024-04-01", "2024-04-15"]);
  }));
});

describe("old stored values still read", () => {
  it("reads none, daily, weekdays and weekly as before, with nothing else stored", () => {
    const first = { start: on(2024, 2, 5), end: on(2024, 2, 5, 10) };
    const week: [number, number] = [on(2024, 2, 5, 0), on(2024, 2, 12, 0)];
    for (const repeat of ["none", "daily", "weekdays", "weekly"] as const) expect(eventProblem(event({ ...first, repeat }))).toBeNull();
    expect(eventProblem(event(first))).toBeNull();
    expect(days({ ...first }, ...week)).toEqual(["2024-02-05"]);
    expect(days({ ...first, repeat: "none" }, ...week)).toEqual(["2024-02-05"]);
    expect(days({ ...first, repeat: "daily" }, ...week)).toHaveLength(7);
    expect(days({ ...first, repeat: "weekdays" }, ...week)).toHaveLength(5);
    expect(days({ ...first, repeat: "weekly" }, on(2024, 2, 5, 0), on(2024, 2, 20, 0))).toEqual(["2024-02-05", "2024-02-12", "2024-02-19"]);
  });
});

describe("words, validation and moving of the richer repeats", () => {
  it("says how often in plain words", () => {
    expect(repeatSaid(event({ repeat: "monthly" }))).toBe("Repeats every month");
    expect(repeatSaid(event({ repeat: "yearly" }))).toBe("Repeats every year");
    expect(repeatSaid(event({ repeat: "weekly", every: 2 }))).toBe("Repeats every 2 weeks");
    expect(repeatSaid(event({ repeat: "daily", every: 3 }))).toBe("Repeats every 3 days");
    expect(repeatSaid(event({ repeat: "monthly", every: 6 }))).toBe("Repeats every 6 months");
    expect(repeatSaid(event({ repeat: "weekly", every: 1 }))).toBe("Repeats every week");
  });

  it("refuses an interval or a count that is not a sensible whole number", () => {
    expect(eventProblem(event({ repeat: "monthly", every: 2, count: 12 }))).toBeNull();
    for (const every of [0, -1, 1.5, 100, Number.NaN]) expect(eventProblem(event({ repeat: "daily", every }))).toBe("Repeat every 1 to 99.");
    for (const count of [0, -3, 2.5, 1000]) expect(eventProblem(event({ repeat: "daily", count }))).toBe("Stop after 1 to 999 times.");
    expect(eventProblem({ ...event({ repeat: "daily" }), every: "2" })).toBe("Repeat every 1 to 99.");
    expect(eventProblem(event({ repeat: "weekdays", every: 2, start: on(2024, 2, 5), end: on(2024, 2, 5, 10) }))).toBe("A weekday event repeats every week. Choose Every week to skip weeks.");
  });

  it("moves a monthly series to another day of the month, keeping which times were deleted", () => {
    const series = event({ repeat: "monthly", skipped: ["2024-02-29"] });
    // The March occurrence is dragged one day earlier: the series is now on the 30th, and February is still deleted.
    const moved = shiftSeries(series, { start: on(2024, 3, 31), end: on(2024, 3, 31, 10) }, { start: on(2024, 3, 30), end: on(2024, 3, 30, 10) });
    expect(moved).toMatchObject({ start: on(2024, 1, 30), end: on(2024, 1, 30, 10), skipped: ["2024-02-29"] });
    const mid = shiftSeries(event({ repeat: "monthly", start: on(2024, 1, 15), end: on(2024, 1, 15, 10), skipped: ["2024-02-15"] }),
      { start: on(2024, 3, 15), end: on(2024, 3, 15, 10) }, { start: on(2024, 3, 18), end: on(2024, 3, 18, 10) });
    expect(mid).toMatchObject({ start: on(2024, 1, 18), skipped: ["2024-02-18"] });
  });

  it("keeps the last time of a monthly or a yearly series that ends on a date and moves over the end of a month", () => {
    // The 1st of January to April goes to the 29th of the month before: four times before, and four after.
    const first = { start: on(2027, 1, 1), end: on(2027, 1, 1, 10) }, all = [on(2026, 1, 1, 0), on(2034, 1, 1, 0)] as const;
    const back = shiftSeries(event({ ...first, repeat: "monthly", until: "2027-04-01" }), first, { start: on(2026, 12, 29), end: on(2026, 12, 29, 10) });
    expect(days(back, ...all)).toEqual(["2026-12-29", "2027-01-29", "2027-02-28", "2027-03-29"]);
    const to30 = shiftSeries(event({ repeat: "monthly", until: "2024-02-29" }), { start: on(2024, 1, 31), end: on(2024, 1, 31, 10) }, { start: on(2024, 1, 30), end: on(2024, 1, 30, 10) });
    expect(days(to30, on(2024, 1, 1, 0), on(2025, 1, 1, 0))).toEqual(["2024-01-30", "2024-02-29"]);
    const leap = { start: on(2028, 3, 1), end: on(2028, 3, 1, 10) };
    const yearly = shiftSeries(event({ ...leap, repeat: "yearly", until: "2030-03-01" }), leap, { start: on(2028, 2, 28), end: on(2028, 2, 28, 10) });
    expect(days(yearly, ...all)).toEqual(["2028-02-28", "2029-02-28", "2030-02-28"]);
    // No later time comes in either, and an end on another day than the last time moves along as before.
    const on5 = shiftSeries(event({ ...first, repeat: "monthly", until: "2027-04-20" }), first, { start: on(2027, 1, 4), end: on(2027, 1, 4, 10) });
    expect(on5.until).toBe("2027-04-23");
  });

  it("takes a change of day for a series that skips days, and ignores it only for every single day", () => {
    expect(ignoresDayChange(event({ repeat: "daily", every: 2 }))).toBe(false);
    expect(ignoresDayChange(event({ repeat: "daily", every: 1 }))).toBe(true);
    expect(ignoresDayChange(event({ repeat: "monthly" }))).toBe(false);
    const first = { start: on(2024, 2, 5), end: on(2024, 2, 5, 10) };
    const moved = shiftSeries(event({ ...first, repeat: "daily", every: 2 }), { start: on(2024, 2, 7), end: on(2024, 2, 7, 10) }, { start: on(2024, 2, 8), end: on(2024, 2, 8, 10) });
    expect(moved).toMatchObject({ start: on(2024, 2, 6), end: on(2024, 2, 6, 10) });
  });
});

describe("a repeating event may last a whole calendar day, however many hours that day has", () => {
  const TOO_LONG = "A repeating event has to be shorter than a day.";
  for (const [zone, y, m, d] of [["America/New_York", 2026, 11, 1], ["Europe/Berlin", 2026, 10, 25]] as const) {
    it(`accepts an all-day repeat on the 25-hour day the clocks go back (${zone})`, () => inZone(zone, () => {
      const allDay = { start: on(y, m, d, 0), end: on(y, m, d + 1, 0) };
      expect(allDay.end - allDay.start).toBe(25 * 3_600_000);
      expect(eventProblem(event({ ...allDay, repeat: "yearly" }))).toBeNull();
      expect(eventProblem(event({ ...allDay, repeat: "daily" }))).toBeNull();
      // Its occurrences are whole days that do not overlap.
      const seen = expandEvents([stored({ ...allDay, repeat: "daily" })], { start: on(y, m, d, 0), end: on(y, m, d + 3, 0) }).sort((a, b) => a.value.start - b.value.start);
      expect(seen.map((x) => [x.value.start, x.value.end])).toEqual([0, 1, 2].map((i) => [on(y, m, d + i, 0), on(y, m, d + i + 1, 0)]));
      // One minute past the same clock time on the next day is still too long.
      expect(eventProblem(event({ ...allDay, end: on(y, m, d + 1, 0, 1), repeat: "daily" }))).toBe(TOO_LONG);
      expect(eventProblem(event({ start: on(y, m, d - 1, 12), end: on(y, m, d, 12), repeat: "daily" }))).toBeNull();
      expect(eventProblem(event({ start: on(y, m, d - 1, 12), end: on(y, m, d, 12, 1), repeat: "daily" }))).toBe(TOO_LONG);
    }));
  }

  it("refuses 24 elapsed hours on the 23-hour day the clocks go forward, which would run into the next occurrence", () => inZone("America/New_York", () => {
    const start = on(2026, 3, 8, 0);
    expect(eventProblem(event({ start, end: on(2026, 3, 9, 0), repeat: "daily" }))).toBeNull();
    expect(eventProblem(event({ start, end: start + 24 * 3_600_000, repeat: "daily" }))).toBe(TOO_LONG);
  }));
});

it("happens on the day clocks go forward over its start, as long as on any other day", () => inZone("Europe/London", () => {
  const at = expandEvents([stored({ repeat: "daily", start: on(2025, 3, 28, 1, 45), end: on(2025, 3, 28, 2, 45) })], { start: on(2025, 3, 30, 0), end: on(2025, 3, 31, 0) });
  // 01:45 is 02:45 that day.
  expect(at.map((o) => [o.value.start, o.value.end])).toEqual([[on(2025, 3, 30, 2, 45), on(2025, 3, 30, 3, 45)]]);
}));
