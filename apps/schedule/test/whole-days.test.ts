// An event that is whole days in its own zone (midnight to midnight there: there is no all-day flag) is drawn on those same
// calendar days for everyone, wherever they look from. Christmas Day made in New York is 25 December in London and in
// Tokyo, not 05:00 on the 25th to 05:00 on the 26th. Pinned in fixed zones, for the week and day grids (`layoutDay`), the
// month (the days an occurrence touches) and the calendar file.
import { describe, expect, it } from "vitest";
import { parseIcs, toIcs } from "../src/ics";
import { addDays, dayKey, expandEvents, layoutDay, plannedSpan, shiftSeries, startOfDay, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { instantOf } from "../src/zones";

const rico: Person = { id: "u1", name: "Rico" };
const NY = "America/New_York";
/** Midnight in a zone on a day. */
const midnight = (zone: string, y: number, mo: number, d: number) => instantOf(Date.UTC(y, mo - 1, d), zone);
const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Christmas Day", kind: "meeting", start: midnight(NY, 2026, 12, 25), end: midnight(NY, 2026, 12, 26), host: rico, attendees: [], zone: NY, ...o,
});
const stored = (value: ScheduleEvent): Stored => ({ id: "a", value, private: false, readOnly: false });
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};
const VIEWERS = ["Europe/London", "Asia/Tokyo", "America/Los_Angeles", "Asia/Kolkata", "Pacific/Auckland", "UTC", NY];
/** The days of a range an occurrence is drawn on, as the month and the agenda group them. */
const daysOf = (value: ScheduleEvent, from: number, to: number) => {
  const occ = expandEvents([stored(value)], { start: from, end: to });
  const days: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) if (occ.some((o) => o.value.start < addDays(d, 1) && o.value.end > d)) days.push(dayKey(d));
  return days;
};

describe("an event that is whole days in its own zone", () => {
  it("is drawn on the same calendar day by every viewer: the whole of that day, and nothing on the days around it", () => {
    for (const viewer of VIEWERS) inZone(viewer, () => {
      const week = { start: local(2026, 12, 21), end: local(2026, 12, 28) };
      const [occ, ...rest] = expandEvents([stored(event())], week);
      expect(rest, viewer).toEqual([]);
      expect([occ?.value.start, occ?.value.end], viewer).toEqual([local(2026, 12, 25), local(2026, 12, 26)]);
      // week and day grids: one block over the whole day, not two halves over two days
      const blocks = (day: number) => layoutDay(occ ? [occ] : [], day).map((b) => [b.from, b.to, b.continuesBefore, b.continuesAfter]);
      expect(blocks(local(2026, 12, 25)), viewer).toEqual([[0, 1440, false, false]]);
      expect(blocks(local(2026, 12, 24)), viewer).toEqual([]);
      expect(blocks(local(2026, 12, 26)), viewer).toEqual([]);
      // the day view of the 26th does not hold it at all
      expect(expandEvents([stored(event())], { start: local(2026, 12, 26), end: local(2026, 12, 27) }), viewer).toEqual([]);
      // month
      expect(daysOf(event(), local(2026, 12, 1), local(2027, 1, 1)), viewer).toEqual(["2026-12-25"]);
      // what is stored is not touched: the occurrence still names its event and its day
      expect([occ?.eventId, occ?.day, occ?.value.zone], viewer).toEqual(["a", "2026-12-25", NY]);
    });
  });

  it("several whole days stay those days", () => {
    const trip = event({ title: "Trip", start: midnight(NY, 2026, 12, 25), end: midnight(NY, 2026, 12, 28) });
    for (const viewer of VIEWERS) inZone(viewer, () => {
      expect(daysOf(trip, local(2026, 12, 1), local(2027, 1, 1)), viewer).toEqual(["2026-12-25", "2026-12-26", "2026-12-27"]);
    });
  });

  it("a whole-day series falls on its own zone's days for every viewer, through a change of the clocks", () => {
    // Every Sunday in New York, across the night its clocks go forward (8 March 2026) and London's (29 March).
    const weekly = event({ title: "Day off", start: midnight(NY, 2026, 3, 1), end: midnight(NY, 2026, 3, 2), repeat: "weekly" });
    const yearly = event({ repeat: "yearly" });
    for (const viewer of VIEWERS) inZone(viewer, () => {
      expect(daysOf(weekly, local(2026, 3, 1), local(2026, 4, 6)), viewer).toEqual(["2026-03-01", "2026-03-08", "2026-03-15", "2026-03-22", "2026-03-29", "2026-04-05"]);
      const occ = expandEvents([stored(weekly)], { start: local(2026, 3, 1), end: local(2026, 4, 6) }).sort((a, b) => a.value.start - b.value.start);
      expect(occ.map((o) => [o.value.start === startOfDay(o.value.start), o.value.end === addDays(o.value.start, 1), o.day === dayKey(o.value.start)]), viewer).toEqual(occ.map(() => [true, true, true]));
      expect(daysOf(yearly, local(2027, 12, 20), local(2027, 12, 30)), viewer).toEqual(["2027-12-25"]);
    });
  });

  it("an event with clock times, one with no zone and one whose zone this device does not know are instants as before", () => {
    inZone("Europe/London", () => {
      const timed = event({ start: midnight(NY, 2026, 12, 25) + 9 * 3_600_000, end: midnight(NY, 2026, 12, 25) + 10 * 3_600_000 });
      const span = (e: ScheduleEvent) => expandEvents([stored(e)], { start: local(2026, 12, 20), end: local(2026, 12, 30) }).map((o) => [o.value.start, o.value.end]);
      expect(span(timed)).toEqual([[timed.start, timed.end]]);
      const { zone: _none, ...zoneless } = event();
      expect(span(zoneless)).toEqual([[zoneless.start, zoneless.end]]);
      const unknown = event({ zone: "Mars/Olympus" });
      expect(span(unknown)).toEqual([[unknown.start, unknown.end]]);
    });
  });

  it("dragged to another day it is still whole days in its own zone; dragged to a clock time it is where it was dropped", () => {
    inZone("Europe/London", () => {
      const e = event();
      const [occ] = expandEvents([stored(e)], { start: local(2026, 12, 21), end: local(2026, 12, 28) });
      if (!occ) throw new Error("missing occurrence");
      // to the 27th, as the grid gives it: local midnight to local midnight
      const day = { start: local(2026, 12, 27), end: local(2026, 12, 28) };
      const moved = shiftSeries(e, plannedSpan(e, occ.value), plannedSpan(e, day));
      expect([moved.start, moved.end]).toEqual([midnight(NY, 2026, 12, 27), midnight(NY, 2026, 12, 28)]);
      // to 01:00 on the 25th: what was dropped is what is kept
      const hour = { start: local(2026, 12, 25, 1), end: local(2026, 12, 26, 1) };
      const timed = shiftSeries(e, plannedSpan(e, occ.value), plannedSpan(e, hour));
      expect([timed.start, timed.end]).toEqual([hour.start, hour.end]);
      // a series moved a day on
      const weekly = event({ repeat: "weekly" });
      const [first] = expandEvents([stored(weekly)], { start: local(2026, 12, 21), end: local(2026, 12, 28) });
      if (!first) throw new Error("missing occurrence");
      const later = shiftSeries(weekly, plannedSpan(weekly, first.value), plannedSpan(weekly, { start: local(2026, 12, 26), end: local(2026, 12, 27) }));
      expect([later.start, later.end]).toEqual([midnight(NY, 2026, 12, 26), midnight(NY, 2026, 12, 27)]);
    });
  });
});

describe("a whole-day event in a calendar file", () => {
  it("is written as its own zone's dates whoever exports it, and read back to the same days", () => {
    for (const viewer of VIEWERS) inZone(viewer, () => {
      const text = toIcs([{ id: "a", value: event() }], { now: Date.UTC(2026, 11, 1) }).replace(/\r\n /g, "");
      expect(text, viewer).toContain("DTSTART;VALUE=DATE:20261225\r\n");
      expect(text, viewer).toContain("DTEND;VALUE=DATE:20261226\r\n");
      const read = parseIcs(text, { host: rico });
      if ("problem" in read) throw new Error(read.problem);
      const back = read.events[0]?.value;
      if (!back) throw new Error("missing event");
      // New York itself needs no note of the zone: the dates are this device's own days there
      if (viewer !== NY) expect([back.start, back.end, back.zone], viewer).toEqual([event().start, event().end, NY]);
      expect(daysOf(back, local(2026, 12, 1), local(2027, 1, 1)), viewer).toEqual(["2026-12-25"]);
    });
  });
});
