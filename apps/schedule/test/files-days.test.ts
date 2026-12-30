// The days of an imported series are the days the file means, also when it was written in another time zone, and a series that is
// moved lands on the day it was moved to.
import { describe, expect, it } from "vitest";
import { parseCalendarCsv } from "../src/calendarCsv";
import { parseIcs, toIcs, type IcsEvent } from "../src/ics";
import { expandEvents, indexOfDay, nthDay, shiftSeries, startOfDay, type Person, type ScheduleEvent } from "../src/model";

const me: Person = { id: "me", name: "Me" };
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};
const event = (...lines: string[]) => ["BEGIN:VEVENT", "UID:x", "SUMMARY:Call", ...lines, "END:VEVENT"];
const read = (...events: string[][]) => {
  const out = parseIcs(["BEGIN:VCALENDAR", ...events.flat(), "END:VCALENDAR"].join("\r\n"), { host: me });
  if ("problem" in out) throw new Error(out.problem);
  return out;
};
const on = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
/** The days the events happen on, as `YYYY-MM-DD`. */
const days = (events: IcsEvent[], from: number, to: number) => expandEvents(events.map((e) => ({ ...e, private: false, readOnly: false })), { start: from, end: to }).map((o) => o.day).sort();

describe("a date taken out of a series written in another zone", () => {
  // 13:30 in New York is 23:00 in Kolkata in summer; the same time of the series in winter is past midnight there.
  const weekly = ["DTSTART;TZID=America/New_York:20261015T140000", "DTEND;TZID=America/New_York:20261015T143000", "RRULE:FREQ=WEEKLY;COUNT=6"];
  const all = ["2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05", "2026-11-12", "2026-11-19"];

  it("leaves out the date the file means after the clocks change there", () => inZone("Asia/Kolkata", () => {
    const without = all.filter((d) => d !== "2026-11-12");
    for (const ex of ["EXDATE;TZID=America/New_York:20261112T140000", "EXDATE:20261112T190000Z", "EXDATE;VALUE=DATE:20261112"]) {
      expect(days(read(event(...weekly, ex)).events, on(2026, 10, 1), on(2027, 1, 1)), ex).toEqual(without);
    }
  }));

  it("does not show a moved or cancelled date twice", () => inZone("Asia/Kolkata", () => {
    const moved = read(event(...weekly), event("RECURRENCE-ID;TZID=America/New_York:20261112T140000", "DTSTART;TZID=America/New_York:20261113T090000", "DTEND;TZID=America/New_York:20261113T093000"));
    expect(days(moved.events, on(2026, 10, 1), on(2027, 1, 1))).toEqual(["2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05", "2026-11-13", "2026-11-19"]);
    const cancelled = read(event(...weekly), event("RECURRENCE-ID:20261112T190000Z", "DTSTART:20261112T190000Z", "DTEND:20261112T193000Z", "STATUS:CANCELLED"));
    expect(days(cancelled.events, on(2026, 10, 1), on(2027, 1, 1))).toEqual(all.filter((d) => d !== "2026-11-12"));
  }));
});

describe("whole days with an end or an exception written as a time", () => {
  for (const zone of ["America/New_York", "Asia/Kolkata", "UTC"]) {
    it(`keep the last day and leave out the right one in ${zone}`, () => inZone(zone, () => {
      const whole = ["DTSTART;VALUE=DATE:20261228", "DTEND;VALUE=DATE:20261229"];
      const four = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
      for (const until of ["20261231", "20261231T000000Z", "20261231T235959Z", "20261231T000000"]) {
        expect(days(read(event(...whole, `RRULE:FREQ=DAILY;UNTIL=${until}`)).events, on(2026, 12, 1), on(2027, 2, 1)), until).toEqual(four);
      }
      for (const ex of ["EXDATE;VALUE=DATE:20261230", "EXDATE:20261230T000000Z", "EXDATE:20261230T000000"]) {
        expect(days(read(event(...whole, "RRULE:FREQ=DAILY;COUNT=4", ex)).events, on(2026, 12, 1), on(2027, 2, 1)), ex).toEqual(four.filter((d) => d !== "2026-12-30"));
      }
    }));
  }
});

describe("a monthly series that starts on another day here", () => {
  it("is on the days of the file", () => inZone("Asia/Kolkata", () => {
    const starts = (events: IcsEvent[]) => expandEvents(events.map((e) => ({ ...e, private: false, readOnly: false })), { start: on(2026, 1, 1), end: on(2026, 5, 1) }).map((o) => new Date(o.value.start).toISOString().slice(0, 16));
    // 28 February in New York is 1 March here, and the next one, 28 March, is 29 March here, an hour earlier.
    const end = read(event("DTSTART;TZID=America/New_York:20260228T200000", "DTEND;TZID=America/New_York:20260228T210000", "RRULE:FREQ=MONTHLY"));
    expect(end.skipped).toEqual([]);
    expect(starts(end.events)).toEqual(["2026-03-01T01:00", "2026-03-29T00:00", "2026-04-29T00:00"]);
    const middle = read(event("DTSTART;TZID=America/New_York:20260214T200000", "DTEND;TZID=America/New_York:20260214T210000", "RRULE:FREQ=MONTHLY;COUNT=3"));
    expect(starts(middle.events)).toEqual(["2026-02-15T01:00", "2026-03-15T00:00", "2026-04-15T00:00"]);
  }));
});

describe("awkward events come back as they were", () => {
  const e = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "x", kind: "meeting", start: on(2027, 12, 31, 23, 30), end: on(2028, 1, 1, 1), host: me, attendees: [], ...o });
  for (const zone of ["Asia/Kolkata", "America/New_York", "Europe/London", "Pacific/Auckland"]) {
    it(`in ${zone}`, () => inZone(zone, () => {
      const events: IcsEvent[] = [
        e({ title: "=SUM(A1), \"quoted\"; back\\slash \\n नमस्ते 🎉", notes: "+1\n-2\n@you\n\n\\, end" }), e({ repeat: "yearly", skipped: ["2028-12-31"] }), e({ start: on(2028, 2, 29), end: on(2028, 3, 1), repeat: "yearly" }),
        e({ start: on(2028, 1, 31), end: on(2028, 2, 1), repeat: "monthly", skipped: ["2028-02-29"], until: "2028-12-31" }), e({ start: on(2026, 3, 1), end: on(2026, 3, 15) }),
        e({ start: on(2026, 3, 7, 0), end: on(2026, 3, 7, 1), repeat: "daily", until: "2026-11-30", skipped: ["2026-03-08", "2026-03-29", "2026-11-01"] }), e({ start: on(2026, 3, 7, 23), end: on(2026, 3, 8), repeat: "weekly", every: 2, count: 30 }),
        e({ start: on(2026, 6, 1, 12), end: on(2026, 6, 1, 13), attendees: [{ id: "a:b/ü", name: "O\"Neil, ^A; B" }] }),
      ].map((value, i) => ({ id: `e${i}`, value }));
      const back = read(toIcs(events, { now: 0 }).split("\r\n").slice(1, -2));
      expect(back.skipped).toEqual([]);
      expect(back.events).toEqual(events);
    }));
  }
});

describe("a calendar as a table", () => {
  it("reads two digits of a year as the years there have been", () => {
    const out = parseCalendarCsv("Subject,Start Date,Start Time,End Date,End Time\nParty,12/31/99,9:00 PM,1/1/00,1:00 AM\nToday,12/24/26,9:00 AM,12/24/26,10:00 AM\n", { host: me });
    if ("problem" in out) throw new Error(out.problem);
    expect(out.read.events.map((e) => [e.value.start, e.value.end])).toEqual([[on(1999, 12, 31, 21), on(2000, 1, 1, 1)], [on(2026, 12, 24, 9), on(2026, 12, 24, 10)]]);
  });
});

describe("moving one time of a monthly or yearly series", () => {
  const series = (y: number, m: number, d: number, repeat: "monthly" | "yearly"): ScheduleEvent => ({ title: "Rent", kind: "meeting", start: on(y, m, d, 9), end: on(y, m, d, 10), host: me, attendees: [], repeat });
  const move = (s: ScheduleEvent, from: number, to: number) => {
    const k = indexOfDay(s, startOfDay(from));
    const next = shiftSeries(s, { start: from, end: from + 3_600_000 }, { start: to, end: to + 3_600_000 });
    return new Date(nthDay(next, k ?? 0)).toDateString();
  };
  it("lands on the day it was moved to, also in a month of another length", () => {
    expect(move(series(2028, 1, 31, "monthly"), on(2028, 2, 29, 9), on(2028, 2, 28, 9))).toBe("Mon Feb 28 2028");
    expect(move(series(2028, 1, 30, "monthly"), on(2028, 4, 30, 9), on(2028, 5, 2, 9))).toBe("Tue May 02 2028");
    expect(move(series(2028, 2, 29, "yearly"), on(2029, 2, 28, 9), on(2029, 2, 27, 9))).toBe("Tue Feb 27 2029");
    expect(move(series(2028, 1, 31, "monthly"), on(2028, 3, 31, 9), on(2028, 4, 1, 9))).toBe("Sat Apr 01 2028");
    expect(move(series(2028, 1, 10, "monthly"), on(2028, 2, 10, 9), on(2028, 2, 14, 9))).toBe("Mon Feb 14 2028");
  });
});

it("a monthly event that began in a short month can go to the 31st", () => {
  // It lands where it was let go, not on the 1st of the month after, and the months before it stay as they were in number.
  const s: ScheduleEvent = { title: "Rent", kind: "meeting", start: on(2026, 9, 30, 9), end: on(2026, 9, 30, 10), host: me, attendees: [], repeat: "monthly", count: 8, skipped: ["2026-12-30"] };
  const next = shiftSeries(s, { start: on(2027, 3, 30, 9), end: on(2027, 3, 30, 10) }, { start: on(2027, 3, 31, 9), end: on(2027, 3, 31, 10) });
  expect(days([{ id: "x", value: next }], on(2026, 1, 1), on(2028, 1, 1))).toEqual(["2026-09-30", "2026-10-31", "2026-11-30", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
});
