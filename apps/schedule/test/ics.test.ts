// Calendar files (.ics, RFC 5545): what Schedule writes, what it reads back, and what it says about the rest.
import { describe, expect, it } from "vitest";
import { ICS_LIMITS, foldLine, parseIcs, planImport, skippedSaid, toIcs, type IcsEvent, type IcsRead } from "../src/ics";
import { LIMITS, expandEvents, type Person, type ScheduleEvent } from "../src/model";

const on = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const me: Person = { id: "me", name: "Me" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Standup", kind: "meeting", start: on(2024, 2, 5, 9), end: on(2024, 2, 5, 10), host: rico, attendees: [], ...o,
});
const NOW = Date.UTC(2024, 1, 1, 12);
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};
const read = (text: string, host = me): IcsRead => {
  const out = parseIcs(text, { host });
  if ("problem" in out) throw new Error(out.problem);
  return out;
};
const need = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("Missing value");
  return v;
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const calendar = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//Calendar//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];

/** One of everything Schedule can store that a calendar file can carry. Built inside a zone, so local times are that zone's. */
const everything = (): IcsEvent[] => [
  { id: "single", value: event({ title: "Budget, plan; review \\ notes", kind: "review", notes: `Line one\nLine two, with a comma; a semicolon and a back\\slash.\n${"Ünïcödé — 日本語のテキスト ".repeat(12).trim()}`, link: "https://meet.example.com/room?x=1,2;3", attendees: [{ id: "u2", name: "Nova \"N\" O'Hara" }, { id: "name:kai, jr.", name: "Kai, Jr." }] }) },
  { id: "all-day", value: event({ title: "Offsite", start: on(2024, 2, 7), end: on(2024, 2, 8) }) },
  { id: "three-days", value: event({ title: "Conference", start: on(2024, 2, 12), end: on(2024, 2, 15) }) },
  { id: "weekly", value: event({ title: "Weekly", repeat: "weekly", until: "2024-04-29", skipped: ["2024-02-12", "2024-03-11"] }) },
  { id: "weekdays", value: event({ title: "Daily standup", repeat: "weekdays", count: 20 }) },
  { id: "every-third-day", value: event({ title: "Water the plants", repeat: "daily", every: 3 }) },
  { id: "fortnight", value: event({ title: "Sprint review", repeat: "weekly", every: 2, kind: "review" }) },
  { id: "rent", value: event({ title: "Rent", start: on(2024, 1, 31, 8), end: on(2024, 1, 31, 8, 30), repeat: "monthly", every: 2, count: 5 }) },
  { id: "monthly-15", value: event({ title: "Payroll", start: on(2024, 1, 15, 8), end: on(2024, 1, 15, 9), repeat: "monthly", skipped: ["2024-03-15"] }) },
  { id: "leap", value: event({ title: "Leap day", start: on(2024, 2, 29, 12), end: on(2024, 2, 29, 13), repeat: "yearly" }) },
  { id: "birthday", value: event({ title: "Birthday", start: on(2024, 3, 9), end: on(2024, 3, 10), repeat: "yearly", skipped: ["2025-03-09"] }) },
  { id: "late", value: event({ title: "Night shift", start: on(2024, 3, 9, 23), end: on(2024, 3, 10, 3), repeat: "daily", until: "2024-03-12" }) },
];

describe("exports events to .ics and reads them back unchanged", () => {
  for (const zone of ["UTC", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"]) {
    it(`round-trips every kind of event in ${zone}`, () => inZone(zone, () => {
      const events = everything();
      const back = read(toIcs(events, { now: NOW }));
      expect(back.skipped).toEqual([]);
      expect(back.shortened).toBe(0);
      expect(back.events).toEqual(events);
    }));
  }

  it("keeps the days a series ends on when it has both a last day and a count", () => {
    const both = event({ repeat: "daily", count: 10, until: "2024-02-08" });
    const [back] = read(toIcs([{ id: "a", value: both }], { now: NOW })).events;
    const range = { start: on(2024, 1, 1), end: on(2025, 1, 1) };
    const days = (e: ScheduleEvent) => expandEvents([{ id: "a", value: e, private: false, readOnly: false }], range).map((o) => o.day);
    expect(days(need(back).value)).toEqual(days(both));
    expect(days(both)).toHaveLength(4);
  });

  it("does not write whether an event is a live session in Mini: a calendar file has no word for it", () => {
    const [back] = read(toIcs([{ id: "a", value: event({ live: true }) }], { now: NOW })).events;
    expect(back?.value).toEqual(event());
  });
});

describe("what the file looks like", () => {
  const text = () => toIcs(everything(), { now: NOW });

  it("is a VCALENDAR of VEVENTs with CRLF line ends, a UID and a DTSTAMP each", () => {
    const t = text();
    expect(t.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:")).toBe(true);
    expect(t.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(t.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(t.match(/BEGIN:VEVENT/g)).toHaveLength(everything().length);
    expect(t.match(/END:VEVENT/g)).toHaveLength(everything().length);
    expect(t).toContain("UID:single@schedule.mini\r\n");
    expect(t.match(/DTSTAMP:20240201T120000Z/g)).toHaveLength(everything().length);
  });

  it("folds every line at 75 bytes without cutting a character in two", () => {
    for (const line of text().split("\r\n")) expect(bytes(line)).toBeLessThanOrEqual(75);
    const long = `DESCRIPTION:${"日本語".repeat(40)}`;
    const folded = foldLine(long);
    expect(folded.split("\r\n").length).toBeGreaterThan(1);
    for (const line of folded.split("\r\n")) expect(bytes(line)).toBeLessThanOrEqual(75);
    expect(folded.split("\r\n").slice(1).every((l) => l.startsWith(" "))).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
    expect(foldLine("SUMMARY:short")).toBe("SUMMARY:short");
  });

  it("escapes commas, semicolons, backslashes and new lines in text", () => {
    const t = text().replace(/\r\n /g, "");
    expect(t).toContain("SUMMARY:Budget\\, plan\\; review \\\\ notes\r\n");
    expect(t).toContain("DESCRIPTION:Line one\\nLine two\\, with a comma\\; a semicolon and a back\\\\slash.\\n");
    expect(t).toContain("URL:https://meet.example.com/room?x=1,2;3\r\n");
  });

  it("writes a single event in UTC, an all-day event as dates, and a series in its time zone", () => inZone("America/New_York", () => {
    const t = toIcs(everything(), { now: NOW }).replace(/\r\n /g, "");
    expect(t).toContain("DTSTART:20240205T140000Z\r\nDTEND:20240205T150000Z\r\n");
    expect(t).toContain("DTSTART;VALUE=DATE:20240207\r\nDTEND;VALUE=DATE:20240208\r\n");
    expect(t).toContain("DTSTART;VALUE=DATE:20240212\r\nDTEND;VALUE=DATE:20240215\r\n");
    expect(t).toContain("DTSTART;TZID=America/New_York:20240205T090000\r\nDTEND;TZID=America/New_York:20240205T100000\r\n");
    expect(t).toContain("EXDATE;TZID=America/New_York:20240212T090000,20240311T090000\r\n");
    expect(t).toContain("EXDATE;VALUE=DATE:20250309\r\n");
  }));

  it("writes each repeat as an RRULE another calendar reads the same way", () => inZone("America/New_York", () => {
    // Before the events stand the rules of the zone's own clocks.
    const t = toIcs(everything(), { now: NOW }).replace(/\r\n /g, "").split("BEGIN:VEVENT").slice(1).join("");
    const rules = t.split("\r\n").filter((l) => l.startsWith("RRULE:"));
    expect(rules).toEqual([
      // The last day is written as the last second of that day, in UTC.
      "RRULE:FREQ=WEEKLY;UNTIL=20240430T035959Z",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=20",
      "RRULE:FREQ=DAILY;INTERVAL=3",
      "RRULE:FREQ=WEEKLY;INTERVAL=2",
      // "The 31st, or the last day of a shorter month" in RFC 5545 words: the last of the days 28 to 31 that the month has.
      "RRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28,29,30,31;BYSETPOS=-1;COUNT=5",
      "RRULE:FREQ=MONTHLY",
      "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1",
      "RRULE:FREQ=YEARLY",
      "RRULE:FREQ=DAILY;UNTIL=20240313T035959Z",
    ]);
  }));
});

describe("imports an .ics file, skips what it cannot read and says so", () => {
  it("reads another calendar's file: a byte-order mark, bare line feeds, folded lines, time zones, alarms and people", () => inZone("America/New_York", () => {
    const text = [
      "\uFEFFBEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "CALSCALE:GREGORIAN",
      "BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "DTSTART;TZID=Europe/Berlin:20240205T150000", "DTEND;TZID=Europe/Berlin:20240205T160000",
      "RRULE:FREQ=WEEKLY;WKST=MO;UNTIL=20240304T225959Z;BYDAY=MO",
      "EXDATE;TZID=Europe/Berlin:20240219T150000",
      "UID:abc123@google.com", "SUMMARY:Team sync\\, weekly", "DESCRIPTION:Bring the numbers\\nand the", "  slides", "LOCATION:Room 4",
      "ORGANIZER;CN=Boss:mailto:boss@example.com", "ATTENDEE;CN=\"Lee, Ana\";ROLE=REQ-PARTICIPANT:mailto:ana@example.com", "ATTENDEE:mailto:sam@example.com",
      "URL:https://example.com/sync",
      "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:This is an event reminder", "TRIGGER:-P0DT0H10M0S", "END:VALARM",
      "END:VEVENT",
      "BEGIN:VEVENT", "UID:day@example.com", "DTSTART;VALUE=DATE:20240214", "SUMMARY:Holiday", "END:VEVENT",
      "BEGIN:VEVENT", "UID:dur@example.com", "DTSTART:20240215T100000Z", "DURATION:PT1H30M", "SUMMARY:Call", "END:VEVENT",
      "BEGIN:VEVENT", "UID:float@example.com", "DTSTART:20240216T080000", "DTEND:20240216T084500", "END:VEVENT",
      "BEGIN:VTODO", "UID:todo@example.com", "SUMMARY:Not an event", "END:VTODO",
      "END:VCALENDAR",
    ].join("\n");
    const out = read(text);
    expect(out.skipped).toEqual([]);
    expect(out.events.map((e) => e.value.title)).toEqual(["Team sync, weekly", "Holiday", "Call", "Untitled event"]);
    const [sync, holiday, call, floating] = out.events.map((e) => e.value);
    // 15:00 in Berlin is 9:00 in New York. The person importing hosts it; the people keep their names. The series stays on the clock in Berlin.
    expect(sync).toEqual({
      title: "Team sync, weekly", kind: "meeting", start: on(2024, 2, 5, 9), end: on(2024, 2, 5, 10), host: me,
      attendees: [{ id: "name:lee, ana", name: "Lee, Ana" }, { id: "name:sam@example.com", name: "sam@example.com" }],
      where: "Room 4", notes: "Bring the numbers\nand the slides", link: "https://example.com/sync", repeat: "weekly", zone: "Europe/Berlin", until: "2024-03-04", skipped: ["2024-02-19"],
    });
    expect(holiday).toMatchObject({ start: on(2024, 2, 14), end: on(2024, 2, 15) });
    expect(call).toMatchObject({ start: Date.UTC(2024, 1, 15, 10), end: Date.UTC(2024, 1, 15, 11, 30) });
    // A time with no zone is the clock time wherever it is read.
    expect(floating).toMatchObject({ start: on(2024, 2, 16, 8), end: on(2024, 2, 16, 8, 45) });
    expect(out.events[0]?.id).toMatch(/^ics-[0-9a-f]{16}$/);
    expect(read(text).events.map((e) => e.id)).toEqual(out.events.map((e) => e.id));
    expect(new Set(out.events.map((e) => e.id)).size).toBe(4);
  }));

  it("skips what it cannot keep, with the event's name and the reason", () => {
    const out = read(calendar(
      ...vevent("UID:ok", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "SUMMARY:Fine"),
      ...vevent("UID:second-tuesday", "DTSTART:20240213T090000Z", "DTEND:20240213T100000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU;BYHOUR=9,15", "SUMMARY:Second Tuesday"),
      ...vevent("UID:two-days", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "SUMMARY:Twice a week"),
      ...vevent("UID:hourly", "DTSTART:20240205T090000Z", "DTEND:20240205T093000Z", "RRULE:FREQ=HOURLY", "SUMMARY:Every hour"),
      ...vevent("UID:ok", "RECURRENCE-ID:20240212T090000Z", "DTSTART:20240212T110000Z", "DTEND:20240212T120000Z", "SUMMARY:Moved once"),
      ...vevent("UID:gone", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "STATUS:CANCELLED", "SUMMARY:Called off"),
      ...vevent("UID:no-start", "SUMMARY:No start"),
      ...vevent("UID:bad-start", "DTSTART:20240231T090000Z", "DTEND:20240231T100000Z", "SUMMARY:February 31st"),
      ...vevent("UID:no-end", "DTSTART:20240205T090000Z", "SUMMARY:No end"),
      ...vevent("UID:zone", "DTSTART;TZID=Mars/Olympus:20240205T090000", "DTEND;TZID=Mars/Olympus:20240205T100000", "SUMMARY:On Mars"),
      ...vevent("UID:long", "DTSTART;VALUE=DATE:20240201", "DTEND;VALUE=DATE:20240301", "SUMMARY:A month away"),
      ...vevent("UID:short", "DTSTART:20240205T090000Z", "DTEND:20240205T090100Z", "SUMMARY:One minute"),
      ...vevent("UID:backwards", "DTSTART:20240205T090000Z", "DTEND:20240205T080000Z", "SUMMARY:Ends first"),
      ...vevent("UID:ok", "DTSTART:20240206T090000Z", "DTEND:20240206T100000Z", "SUMMARY:Same id again"),
    ));
    expect(out.events.map((e) => e.value.title)).toEqual(["Fine", "Twice a week", "Twice a week", "Moved once"]);
    expect(out.skipped).toEqual([
      { title: "Second Tuesday", reason: "It repeats in a way Schedule cannot show." },
      { title: "Every hour", reason: "It repeats in a way Schedule cannot show." },
      { title: "Called off", reason: "It was cancelled." },
      { title: "No start", reason: "Its start time cannot be read." },
      { title: "February 31st", reason: "Its start time cannot be read." },
      { title: "No end", reason: "It has no end time." },
      { title: "On Mars", reason: "It uses a time zone Schedule does not know (Mars/Olympus)." },
      { title: "A month away", reason: "An event lasts at most 14 days." },
      { title: "One minute", reason: "An event lasts at least 5 minutes." },
      { title: "Ends first", reason: "An event lasts at least 5 minutes." },
      { title: "Same id again", reason: "The file lists it more than once." },
    ]);
    expect(skippedSaid(out.skipped)).toBe("11 were skipped: It repeats in a way Schedule cannot show. (2) Its start time cannot be read. (2) An event lasts at least 5 minutes. (2) And 5 more for other reasons.");
    expect(skippedSaid(out.skipped.slice(2, 3))).toBe("1 was skipped: It was cancelled.");
    expect(skippedSaid([])).toBe("");
  });

  it("reads the repeats other calendars write for the same rules", () => {
    const rule = (start: string, rrule: string) => read(calendar(...vevent("UID:x", `DTSTART:${start}`, "DURATION:PT1H", `RRULE:${rrule}`, "SUMMARY:x"))).events[0]?.value;
    expect(rule("20240205T090000Z", "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR")).toMatchObject({ repeat: "weekdays" });
    expect(rule("20240205T090000Z", "FREQ=WEEKLY;BYDAY=FR,MO,TH,TU,WE")).toMatchObject({ repeat: "weekdays" });
    expect(rule("20240205T090000Z", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=6")).toMatchObject({ repeat: "weekly", every: 2, count: 6 });
    expect(rule("20240131T090000Z", "FREQ=MONTHLY;BYMONTHDAY=-1")).toMatchObject({ repeat: "monthly" });
    expect(rule("20240115T090000Z", "FREQ=MONTHLY;BYMONTHDAY=15")).toMatchObject({ repeat: "monthly" });
    expect(rule("20240309T090000Z", "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=9")).toMatchObject({ repeat: "yearly" });
    expect(rule("20240115T090000Z", "FREQ=MONTHLY;BYMONTHDAY=20")).toBeUndefined();
    expect(rule("20240115T090000Z", "FREQ=MONTHLY;BYMONTHDAY=-1")).toBeUndefined();
    expect(rule("20240205T090000Z", "FREQ=WEEKLY;BYDAY=TU")).toBeUndefined();
    expect(rule("20240205T090000Z", "FREQ=DAILY;BYHOUR=9,15")).toBeUndefined();
    expect(rule("20240205T090000Z", "FREQ=DAILY;INTERVAL=0")).toBeUndefined();
    const until = rule("20240205T090000Z", "FREQ=DAILY;UNTIL=20240210");
    expect(until).toMatchObject({ repeat: "daily", until: "2024-02-10" });
  });

  it("shortens a title or notes that are too long and counts them, and keeps a link it cannot use in the notes", () => {
    const out = read(calendar(
      ...vevent("UID:a", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", `SUMMARY:${"T".repeat(300)}`, `DESCRIPTION:${"n".repeat(5000)}`),
      ...vevent("UID:b", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "SUMMARY:Link", "URL:http://plain.example.com/x", "DESCRIPTION:See"),
    ));
    expect(out.skipped).toEqual([]);
    expect(out.shortened).toBe(1);
    expect(out.events[0]?.value.title).toHaveLength(120);
    expect(out.events[0]?.value.notes).toHaveLength(2000);
    expect(out.events[1]?.value).toMatchObject({ notes: "See\nhttp://plain.example.com/x" });
    expect(out.events[1]?.value.link).toBeUndefined();
  });

  it("keeps a meeting with more people than Schedule lists, with the first of them, and counts it as shortened", () => {
    const people = Array.from({ length: LIMITS.attendees + 6 }, (_, i) => `ATTENDEE;CN=Person ${i}:mailto:p${i}@example.com`);
    const out = read(calendar(...vevent("UID:a", "SUMMARY:All hands", "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z", ...people)));
    expect(out.skipped).toEqual([]);
    expect(out.shortened).toBe(1);
    expect(out.events[0]?.value.attendees.map((p) => p.name)).toEqual(Array.from({ length: LIMITS.attendees }, (_, i) => `Person ${i}`));
  });

  it("does not cut a title in the middle of an emoji", () => {
    const out = read(calendar(...vevent("UID:a", `SUMMARY:${"x".repeat(LIMITS.title - 1)}🎉 party`, "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z")));
    expect(out.events[0]?.value.title).toBe("x".repeat(LIMITS.title - 1));
  });

  it("refuses a file that is not a calendar, is empty, or is too large, without reading events from it", () => {
    expect(parseIcs("", { host: me })).toEqual({ problem: "This file is empty." });
    expect(parseIcs("  \r\n\r\n", { host: me })).toEqual({ problem: "This file is empty." });
    expect(parseIcs("title,start\r\nStandup,2024-02-05", { host: me })).toEqual({ problem: "This is not a calendar file. Choose a file that ends in .ics." });
    expect(parseIcs("BEGIN:VEVENT\r\nSUMMARY:x\r\nEND:VEVENT", { host: me })).toEqual({ problem: "This is not a calendar file. Choose a file that ends in .ics." });
    const huge = calendar(...vevent("UID:a", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", `DESCRIPTION:${"x".repeat(ICS_LIMITS.bytes)}`));
    expect(parseIcs(huge, { host: me })).toEqual({ problem: "This file is too large to import. The limit is 20 MB." });
    expect(read(calendar())).toEqual({ events: [], skipped: [], shortened: 0 });
  });

  it("says so when the file stops in the middle of an event, and keeps the events before it", () => {
    const out = read(["BEGIN:VCALENDAR", ...vevent("UID:a", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "SUMMARY:Whole"), "BEGIN:VEVENT", "UID:b", "SUMMARY:Cut off", "DTSTART:20240205T09"].join("\r\n"));
    expect(out.events.map((e) => e.value.title)).toEqual(["Whole"]);
    expect(out.skipped).toEqual([{ title: "Cut off", reason: "The file ends in the middle of it." }]);
  });

  it("keeps the events after one whose end is missing, and names that one", () => {
    const times = ["DTSTART:20261231T090000Z", "DTEND:20261231T100000Z"];
    const out = read(calendar("BEGIN:VEVENT", "UID:a", "SUMMARY:No end line", ...times, ...vevent("UID:b", "SUMMARY:Second", ...times), ...vevent("UID:c", "SUMMARY:Third", ...times)));
    expect(out.events.map((e) => e.value.title)).toEqual(["Second", "Third"]);
    expect(out.skipped).toEqual([{ title: "No end line", reason: "Part of it is missing in the file." }]);
    // Only the end of its alarm: the event itself is whole.
    const alarm = read(calendar("BEGIN:VEVENT", "UID:a", "SUMMARY:Alarm", ...times, "BEGIN:VALARM", "TRIGGER:-PT5M", "END:VEVENT", ...vevent("UID:b", "SUMMARY:Second", ...times)));
    expect(alarm.events.map((e) => [e.value.title, e.remind?.times])).toEqual([["Alarm", [5]], ["Second", undefined]]);
    expect(alarm.skipped).toEqual([]);
  });

  it("reads all of a folded line in a file that was saved with an empty line after every line", () => {
    const out = read(calendar(...vevent("UID:a", "SUMMARY:A long title that\r\n  goes on", "DESCRIPTION:Bring the\r\n  keys", "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z")).replace(/\r\n/g, "\r\r\n"));
    expect(out.events[0]?.value).toMatchObject({ title: "A long title that goes on", notes: "Bring the keys" });
  });

  it("names an event on several weekdays that ends before the first of them", () => {
    const out = read(calendar(...vevent("UID:a", "SUMMARY:Gym", "DTSTART:20261231T090000", "DTEND:20261231T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO,TU;UNTIL=20270102T090000")));
    expect(out.events).toEqual([]);
    expect(out.skipped).toEqual([{ title: "Gym", reason: "The repeat ends before the event starts." }]);
  });

  it("takes no more events from one file than its limit, and says how many it left", () => {
    const many = Array.from({ length: ICS_LIMITS.events + 3 }, (_, i) => vevent(`UID:e${i}`, "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", `SUMMARY:Event ${i}`)).flat();
    const out = read(calendar(...many));
    expect(out.events).toHaveLength(ICS_LIMITS.events);
    expect(out.skipped).toHaveLength(3);
    expect(out.skipped[0]?.reason).toBe(`The file has more than ${ICS_LIMITS.events} events. Import the rest from a smaller file.`);
  });
});

describe("what an import would add", () => {
  it("adds what is new, leaves alone what is already here, and never overwrites one that changed", () => {
    const events = everything().slice(0, 3);
    const file = read(toIcs(events, { now: NOW })).events;
    const here = new Map<string, ScheduleEvent>();
    const first = planImport(file, (id) => here.get(id));
    expect(first).toEqual({ add: file, same: 0, changed: [] });
    for (const e of first.add) here.set(e.id, e.value);
    // Importing the same file twice adds nothing.
    expect(planImport(file, (id) => here.get(id))).toEqual({ add: [], same: 3, changed: [] });
    here.set("single", { ...need(here.get("single")), title: "Renamed here" });
    const third = planImport(file, (id) => here.get(id));
    expect(third.add).toEqual([]);
    expect(third.same).toBe(2);
    expect(third.changed.map((e) => e.id)).toEqual(["single"]);
  });

  it("knows an event of its own file again, whichever way it is kept here", () => {
    const kept: ScheduleEvent[] = [
      event({ plan: on(2024, 2, 5, 9) }), event({ repeat: "none" }), event({ notes: "Where: Room 4\nBring the keys" }),
      event({ repeat: "weekly", every: 1, skipped: ["2024-02-26", "2024-02-12"] }),
    ];
    for (const value of kept) expect(planImport(read(toIcs([{ id: "e", value }], { now: NOW })).events, () => value), JSON.stringify(value)).toEqual({ add: [], same: 1, changed: [] });
    // Another place, or another day left out, is a difference.
    for (const [a, b] of [[event({ where: "Room 4" }), event({ where: "Room 5" })], [event({ repeat: "weekly", skipped: ["2024-02-12"] }), event({ repeat: "weekly" })]] as const) {
      expect(planImport([{ id: "e", value: a }], () => b).changed).toHaveLength(1);
    }
  });

  it("reads an all-day repeating event that starts on the day the clocks go back", () => {
    for (const [zone, day, next] of [["America/New_York", "20261101", "20261102"], ["Europe/Berlin", "20261025", "20261026"]] as const) {
      inZone(zone, () => {
        const out = read(calendar(...vevent("UID:fall", `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`, "RRULE:FREQ=YEARLY", "SUMMARY:Clocks go back")));
        expect(out.skipped).toEqual([]);
        expect(out.events.map((e) => e.value)).toMatchObject([{ title: "Clocks go back", repeat: "yearly" }]);
      });
    }
  });
});
