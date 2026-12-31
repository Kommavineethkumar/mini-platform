// A calendar file as other calendars write it, read into countdowns: days, clocks, and how each comes round.
import { afterEach, describe, expect, it } from "vitest";
import { calendarFile } from "../src/calendarFile";
import { readCalendar } from "../src/calendarRead";
import { newCountdown, rowOf, type Fields } from "../src/core";

const was = process.env.TZ, clock = (zone: string) => { process.env.TZ = zone; };
afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
const NOW = () => new Date(2026, 11, 24, 10).getTime();
const file = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const read = (...events: string[][]) => readCalendar(file(...events), NOW());
const one = (...lines: string[]) => read(["SUMMARY:X", ...lines]).found[0];
const day = (...lines: string[]) => { const f = one(...lines); return f && { ...f.fields, name: undefined, ...(f.next ? { next: true } : {}) }; };

describe("the events", () => {
  it("have their name, day, place and notes, folded lines and marks undone", () => {
    expect(read(["UID:1", "SUMMARY:Anna\\, Ben \\; wed", "  ding", "DTSTART;VALUE=DATE:20270606", "DTEND;VALUE=DATE:20270607", "LOCATION:Lake Road\\, 1", "DESCRIPTION:Bring<br>a &amp; b", "BEGIN:VALARM", "DESCRIPTION:Ring", "DTSTART:20200101", "END:VALARM"])).toEqual({ left: 0, found: [{ fields: { name: "Anna, Ben ; wed ding", date: "2027-06-06", note: "Lake Road, 1\nBring\na & b" } }] });
  });
  it("come by their day, and what has no name, no day or was called off is counted", () => {
    const r = read(["SUMMARY:B", "DTSTART;VALUE=DATE:20270606"], ["SUMMARY:A", "DTSTART;VALUE=DATE:20270101"], ["DTSTART;VALUE=DATE:20270101"], ["SUMMARY:C", "DTSTART;VALUE=DATE:20270231"], ["SUMMARY:D", "DTSTART;VALUE=DATE:20270101", "STATUS:CANCELLED"], ["SUMMARY:E"]);
    expect(r.found.map((f) => f.fields.name)).toEqual(["A", "B"]); expect(r.left).toBe(4);
  });
  it("says what is wrong with a file in plain words", () => {
    for (const [text, says] of [["name,date\nA,1", "not a calendar file"], ["", "not a calendar file"], [file(), "no events in this file"]] as const) expect(() => readCalendar(text, NOW())).toThrow(expect.objectContaining({ code: "invalid_input", message: expect.stringContaining(says) }));
    expect(() => readCalendar(`\uFEFF${file(["SUMMARY:X", "DTSTART:x"], ["DTSTART;TZID=\"", "RRULE:;;=", "SUMMARY:X"])}\nBEGIN:VEVENT\nEND:VTIMEZONE`, NOW())).not.toThrow();
  });
});

describe("a time", () => {
  it("is told on this computer's clock, from UTC or a zone, and may be on another day", () => {
    clock("Asia/Kolkata");
    expect(day("DTSTART:20270501T203000Z")).toEqual({ date: "2027-05-02", time: "02:00" });
    expect(day("DTSTART;TZID=Europe/London:20270501T100000")).toEqual({ date: "2027-05-01", time: "14:30" }); expect(day("DTSTART;TZID=/mozilla.org/20050126_1/Europe/London:20270101T100000")).toEqual({ date: "2027-01-01", time: "15:30" });
    expect(day("DTSTART:20270501T100000")).toEqual({ date: "2027-05-01", time: "10:00" }); expect(day("DTSTART;TZID=Nowhere:20270501T100000")).toEqual({ date: "2027-05-01", time: "10:00" });
    // A birthday of someone far away, at a time: a day later here, each year.
    expect(day("DTSTART;TZID=America/New_York:19900109T200000", "RRULE:FREQ=YEARLY")).toEqual({ date: "1990-01-10", time: "06:30", yearly: true });
  });
  it("knows a zone that the file describes itself, on both sides of its changes", () => {
    clock("UTC");
    const zone = ["BEGIN:VTIMEZONE", "TZID:W. Europe Standard Time", "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"];
    const at = (start: string) => readCalendar(file(["SUMMARY:X", `DTSTART;TZID=W. Europe Standard Time:${start}`]).replace("VERSION:2.0", ["VERSION:2.0", ...zone].join("\r\n")), NOW()).found[0]?.fields.time;
    expect([at("20270115T100000"), at("20270327T100000"), at("20270329T100000"), at("20270715T100000"), at("20271030T100000"), at("20271101T100000")]).toEqual(["09:00", "09:00", "08:00", "08:00", "08:00", "09:00"]);
  });
  it("from midnight to midnight is a whole day wherever it is read", () => {
    clock("America/New_York");
    expect(day("DTSTART;TZID=Europe/London:20270501T000000", "DTEND;TZID=Europe/London:20270502T000000")).toEqual({ date: "2027-05-01" }); expect(day("DTSTART;TZID=Europe/London:20270501T000000", "X-MICROSOFT-CDO-ALLDAYEVENT:TRUE")).toEqual({ date: "2027-05-01" });
  });
});

describe("how it comes round", () => {
  const whole = (d: string, rule: string, ...more: string[]) => day(`DTSTART;VALUE=DATE:${d}`, `RRULE:${rule}`, ...more);
  it("stays every year, month or week where a countdown can say so, with the year it began", () => {
    for (const rule of ["FREQ=YEARLY", "FREQ=YEARLY;INTERVAL=1;BYMONTH=2;BYMONTHDAY=3;WKST=MO"]) expect(whole("19600203", rule)).toEqual({ date: "1960-02-03", yearly: true });
    expect(whole("20240229", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1")).toEqual({ date: "2024-02-29", yearly: true }); expect(whole("20240229", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1")).toEqual({ date: "2024-02-29", yearly: true });
    expect(whole("20261231", "FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1")).toEqual({ date: "2026-12-31", every: "month" }); expect(whole("20261229", "FREQ=WEEKLY;BYDAY=TU")).toEqual({ date: "2026-12-29", every: "week" });
    // Without a year, some address books write one long ago.
    expect(whole("16040405", "FREQ=YEARLY")).toEqual({ date: "2025-04-05", yearly: true }); expect(whole("16040229", "FREQ=YEARLY")).toEqual({ date: "2000-02-29", yearly: true });
  });
  it("gives the next time alone where it cannot", () => {
    const next = (d: string, rule: string, ...more: string[]) => { const f = whole(d, rule, ...more); expect(f, rule).toMatchObject({ next: true }); expect(f).not.toHaveProperty("yearly"); return f?.date; };
    expect(next("20200510", "FREQ=YEARLY;BYMONTH=5;BYDAY=2SU")).toBe("2027-05-09"); expect(next("20200101", "FREQ=YEARLY;BYDAY=-1FR")).toBe("2026-12-25");
    expect(next("20260105", "FREQ=WEEKLY;BYDAY=MO,WE,FR")).toBe("2026-12-25"); expect(next("20260105", "FREQ=WEEKLY;INTERVAL=2")).toBe("2027-01-04"); expect(next("20261201", "FREQ=DAILY;INTERVAL=5")).toBe("2026-12-26");
    expect(next("20260131", "FREQ=MONTHLY;BYDAY=-1SA")).toBe("2026-12-26"); expect(next("20260115", "FREQ=MONTHLY;INTERVAL=3")).toBe("2027-01-15"); expect(next("20261220", "FREQ=DAILY;COUNT=6")).toBe("2026-12-24"); expect(next("20200101", "FREQ=YEARLY;UNTIL=20270101")).toBe("2027-01-01");
    expect(next("20260105", "FREQ=WEEKLY;BYDAY=MO,WE,FR", "EXDATE;VALUE=DATE:20261225,20261228")).toBe("2026-12-30");
  });
  it("leaves out a series that is over, or that nobody here can read, and one moved time of a series", () => {
    for (const rule of ["FREQ=DAILY;COUNT=2", "FREQ=WEEKLY;UNTIL=20261101T000000Z", "FREQ=HOURLY", "FREQ=YEARLY;BYWEEKNO=20", "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=2", "nonsense"]) expect(read(["SUMMARY:X", "DTSTART;VALUE=DATE:20261001", `RRULE:${rule}`]), rule).toEqual({ found: [], left: 1 });
    const moved = read(["UID:a", "SUMMARY:X", "DTSTART;VALUE=DATE:20261229", "RRULE:FREQ=WEEKLY"], ["UID:a", "RECURRENCE-ID;VALUE=DATE:20270105", "SUMMARY:X", "DTSTART;VALUE=DATE:20270106"]);
    expect(moved.found).toHaveLength(1); expect(moved.left).toBe(0);
  });
});

describe("the next time of what a countdown cannot repeat", () => {
  const at = (now: Date, ...events: string[][]) => readCalendar(file(...events.map((e) => ["SUMMARY:X", ...e])), now.getTime()).found.map((f) => f.fields.date);
  it("goes by an end and by days left out that are told in UTC", () => {
    clock("Australia/Sydney");
    // The last one is on Monday at 8, which is Sunday in UTC.
    expect(at(new Date(2026, 11, 31, 10), ["DTSTART;TZID=Australia/Sydney:20261207T080000", "RRULE:FREQ=WEEKLY;UNTIL=20270103T210000Z"])).toEqual(["2027-01-04"]);
    clock("America/New_York");
    expect(at(new Date(2027, 0, 5, 9), ["DTSTART;TZID=America/New_York:20261207T200000", "RRULE:FREQ=DAILY;UNTIL=20270105T045959Z"])).toEqual([]);
    expect(at(new Date(2027, 0, 4, 9), ["DTSTART;TZID=America/New_York:20261207T200000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "EXDATE:20270105T010000Z"])).toEqual(["2027-01-06"]);
  });
  it("is today or later here, though it is another day where it is", () => {
    clock("America/Los_Angeles");
    expect(at(new Date(2027, 0, 1, 9), ["DTSTART;TZID=Asia/Tokyo:20270101T080000", "RRULE:FREQ=WEEKLY;INTERVAL=2"])).toEqual(["2027-01-14"]);
    clock("Asia/Kolkata");
    expect(at(new Date(2027, 0, 5, 7), ["DTSTART;TZID=America/New_York:20270104T220000", "RRULE:FREQ=WEEKLY;INTERVAL=2"])).toEqual(["2027-01-05"]);
  });
  it("counts every second week from the day the file's weeks begin on", () => {
    const rule = (more: string) => at(new Date(2026, 11, 31, 9), ["DTSTART;VALUE=DATE:20261202", `RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,WE${more}`]);
    expect([rule(";WKST=SU"), rule(";WKST=MO"), rule("")]).toEqual([["2027-01-10"], ["2027-01-03"], ["2027-01-03"]]);
  });
  it("is the one that was moved, and not one that was called off", () => {
    const series = ["UID:a", "DTSTART;VALUE=DATE:20261222", "RRULE:FREQ=WEEKLY;INTERVAL=2"], now = new Date(2027, 0, 1, 7);
    expect(at(now, series, ["UID:a", "RECURRENCE-ID;VALUE=DATE:20270105", "DTSTART;VALUE=DATE:20270107"])).toEqual(["2027-01-07"]);
    expect(at(now, series, ["UID:a", "RECURRENCE-ID;VALUE=DATE:20270105", "DTSTART;VALUE=DATE:20270105", "STATUS:CANCELLED"])).toEqual(["2027-01-19"]);
  });
  it("leaves out the months without a 31st, as the calendar does", () => {
    expect(at(new Date(2027, 1, 1, 9), ["DTSTART;VALUE=DATE:20261231", "RRULE:FREQ=MONTHLY"])).toEqual(["2027-03-31"]);
    expect(at(new Date(2027, 1, 1, 9), ["DTSTART;VALUE=DATE:20261231", "RRULE:FREQ=MONTHLY;BYMONTHDAY=31"])).toEqual(["2027-03-31"]);
  });
});

it("brings this app's own file back as it was: birthdays with their year, the 31st, steps and times", () => {
  const all: Fields[] = [{ name: "Mum's birthday", date: "1960-02-03", yearly: true }, { name: "Leap", date: "2020-02-29", yearly: true }, { name: "Rent", date: "2026-10-31", every: "month" }, { name: "Bins", date: "2026-12-29", every: "week" }, { name: "Exam", date: "2027-03-14", time: "09:30", note: "Room 4; bring\na pen" },
    { name: "Trip (Lisbon)", date: "2027-05-03", steps: [{ text: "Book, soon", date: "2027-03-01" }, { text: "Pack", date: "2027-05-01" }] }];
  const today = "2026-12-24", rows = all.map((f, n) => rowOf(newCountdown(`id${n}`, f, today), NOW())), { found, left } = readCalendar(calendarFile(rows, NOW()), NOW());
  expect(left).toBe(0);
  const plain = (list: Fields[]) => list.map((f) => { const { id: _i, v: _v, steps, ...c } = newCountdown("x", f, today); return { ...c, ...(steps ? { steps: steps.map((s) => [s.text, s.date]) } : {}) }; }).sort((a, b) => (a.name < b.name ? -1 : 1));
  expect(plain(found.map((f) => f.fields))).toEqual(plain(all));
});

it("does not stand still over a line that is no line of a calendar", () => {
  const from = performance.now(); expect(day("DTSTART;VALUE=DATE:20270101", `see;who=${"a,".repeat(26)}`)).toEqual({ date: "2027-01-01" }); expect(performance.now() - from).toBeLessThan(200);
});
it("reads a calendar of twenty years in a moment", () => {
  const events = Array.from({ length: 5000 }, (_, n) => [`UID:${n}`, `SUMMARY:Meeting ${n}`, `DTSTART;TZID=Europe/London:20${String(7 + (n % 20)).padStart(2, "0")}0${1 + (n % 9)}15T100000`, ...(n % 10 ? [] : [`RRULE:FREQ=WEEKLY;BYDAY=MO,WE${n % 20 ? ";COUNT=500" : ""}`]), "DESCRIPTION:Join the call"]);
  const from = performance.now(); expect(read(...events).found.length).toBeGreaterThan(4000); expect(performance.now() - from).toBeLessThan(4000);
});
