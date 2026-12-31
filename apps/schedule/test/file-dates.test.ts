// Repeats of a calendar file that Schedule has none for: which days they are on (fileDates.ts), and the events they become (ics.ts).
import { describe, expect, it } from "vitest";
import { chosenEvents } from "../src/calendarPlan";
import { datesOfRule } from "../src/fileDates";
import { datedSaid, parseIcs, planImport } from "../src/ics";
import { wallIn } from "../src/zoneTime";

const day = (key: string) => Date.parse(`${key}T00:00:00Z`);
const dates = (rule: string, first: string, from = first) => datesOfRule(rule, day(first), day(from))?.map((d) => new Date(d).toISOString().slice(0, 10)) ?? null;

describe("the days of a rule", () => {
  it("finds a weekday of the month, from either end", () => {
    expect(dates("FREQ=MONTHLY;BYDAY=2TU", "2026-10-13", "2026-12-31")?.slice(0, 3)).toEqual(["2027-01-12", "2027-02-09", "2027-03-09"]);
    expect(dates("FREQ=MONTHLY;BYDAY=2TU", "2026-10-13", "2026-12-31")).toHaveLength(12);
    expect(dates("FREQ=MONTHLY;BYDAY=-1FR;COUNT=4", "2026-11-27")).toEqual(["2026-11-27", "2026-12-25", "2027-01-29", "2027-02-26"]);
    expect(dates("FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2;COUNT=2", "2026-12-08")).toEqual(["2026-12-08", "2027-01-12"]);
    // The last working day, over the end of the year and a short month.
    expect(dates("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3", "2026-12-31")).toEqual(["2026-12-31", "2027-01-29", "2027-02-26"]);
    expect(dates("FREQ=MONTHLY;BYDAY=5MO;COUNT=3", "2026-11-30")).toEqual(["2026-11-30", "2027-03-29", "2027-05-31"]);
    expect(dates("FREQ=MONTHLY;INTERVAL=3;BYDAY=1MO;COUNT=3", "2026-10-05")).toEqual(["2026-10-05", "2027-01-04", "2027-04-05"]);
  });
  it("finds dates of the month, and one day of a year", () => {
    expect(dates("FREQ=MONTHLY;BYMONTHDAY=1,15;COUNT=4", "2026-12-15")).toEqual(["2026-12-15", "2027-01-01", "2027-01-15", "2027-02-01"]);
    expect(dates("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3", "2026-11-30")).toEqual(["2026-11-30", "2026-12-31", "2027-01-31"]);
    expect(dates("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "2020-11-26", "2026-12-31")).toEqual(["2027-11-25", "2028-11-23", "2029-11-22"]);
  });
  it("counts from the first time, also the ones that are over", () => {
    expect(dates("FREQ=MONTHLY;BYDAY=2TU;COUNT=4", "2026-10-13", "2026-12-31")).toEqual(["2027-01-12"]);
    expect(dates("FREQ=MONTHLY;BYDAY=2TU;COUNT=2", "2026-10-13", "2026-12-31")).toEqual([]);
  });
  it("leaves alone what it cannot be sure of", () => {
    for (const [rule, first] of [["FREQ=MONTHLY;BYDAY=2TU", "2026-10-14"], ["FREQ=MONTHLY;BYMONTHDAY=20", "2026-10-15"], ["FREQ=MONTHLY;BYMONTHDAY=5", "2026-10-15"], ["FREQ=MONTHLY;BYDAY=2TU;BYHOUR=9", "2026-10-13"],
      ["FREQ=HOURLY", "2026-10-13"], ["FREQ=YEARLY;BYDAY=2TU", "2026-10-13"], ["FREQ=MONTHLY;BYDAY=TWO", "2026-10-13"], ["FREQ=MONTHLY;INTERVAL=0;BYDAY=2TU", "2026-10-13"]] as const) expect(dates(rule, first), rule).toBeNull();
  });
});

describe("an import", () => {
  const now = new Date(2026, 11, 31, 20).getTime(), host = { id: "u1", name: "Ana" };
  const file = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  const read = (text: string, at = now) => { const out = parseIcs(text, { host, now: at }); if ("problem" in out) throw new Error(out.problem); return out; };
  const lunch = ["UID:lunch", "DTSTART;TZID=America/New_York:20261013T090000", "DTEND;TZID=America/New_York:20261013T100000", "RRULE:FREQ=MONTHLY;BYDAY=2TU", "SUMMARY:Team lunch"];

  it("brings in the coming dates, each at the clock time of its own zone", () => {
    const out = read(file(lunch));
    expect(out.skipped).toEqual([]);
    expect(out.dated).toEqual([{ title: "Team lunch", dates: 12 }]);
    expect(out.events.map((e) => new Date(wallIn("America/New_York", e.value.start)).toISOString().slice(0, 16)).slice(0, 3)).toEqual(["2027-01-12T09:00", "2027-02-09T09:00", "2027-03-09T09:00"]);
    expect(out.events.every((e) => e.value.repeat === undefined && e.value.end - e.value.start === 3_600_000)).toBe(true);
    expect(new Set(out.events.map((e) => e.id)).size).toBe(12);
    expect(datedSaid(chosenEvents([{ key: "a", name: "a", read: out }], { fromToday: false, today: now }).dated)).toBe("“Team lunch” is on days Schedule cannot repeat on, so its next 12 dates come in as single events. Import the file again later for the ones after that.");
  });
  it("adds only the new dates when the file is read again later", () => {
    const had = new Map(read(file(lunch)).events.map((e) => [e.id, e.value])), later = read(file(lunch), new Date(2027, 2, 20).getTime());
    const plan = planImport(later.events, (id) => had.get(id));
    expect([plan.same, plan.changed.length, plan.add.length]).toEqual([9, 0, 3]);
  });
  it("leaves out deleted dates and those after the end, and takes one that was moved where it went", () => {
    const zone = "TZID=America/New_York";
    const out = read(file([...lunch.slice(0, 3), "RRULE:FREQ=MONTHLY;BYDAY=2TU;UNTIL=20270513T035959Z", `EXDATE;${zone}:20270209T090000`, "SUMMARY:Team lunch"],
      ["UID:lunch", `RECURRENCE-ID;${zone}:20270309T090000`, `DTSTART;${zone}:20270310T120000`, `DTEND;${zone}:20270310T130000`, "SUMMARY:Lunch out"]));
    expect(out.events.map((e) => `${new Date(wallIn("America/New_York", e.value.start)).toISOString().slice(0, 13)} ${e.value.title}`)).toEqual(["2027-01-12T09 Team lunch", "2027-04-13T09 Team lunch", "2027-05-11T09 Team lunch", "2027-03-10T12 Lunch out"]);
  });
  it("keeps whole days whole, and says why nothing comes of a repeat that is over", () => {
    const out = read(file(["UID:pay", "DTSTART;VALUE=DATE:20261130", "DTEND;VALUE=DATE:20261201", "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270228", "SUMMARY:Payday"],
      ["UID:old", "DTSTART:20200114T090000Z", "DTEND:20200114T100000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3", "SUMMARY:Old club"]));
    expect(out.events.map((e) => [e.value.start, e.value.end])).toEqual([[11, 31], [12, 31], [13, 28]].map(([m = 0, d = 0]) => [new Date(2026, m, d).getTime(), new Date(2026, m, d + 1).getTime()]));
    expect(out.skipped).toEqual([{ title: "Old club", reason: "It repeats in a way Schedule cannot show." }]);
  });
});
