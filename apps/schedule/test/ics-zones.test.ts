// Calendar files and time zones. What is written: a VTIMEZONE block for every zone a time is written in, so a calendar
// that does not know IANA names (Outlook) can read the file. What is read: a TZID that is an IANA name, a name Windows
// uses, or a zone the file itself describes in a VTIMEZONE block.
import { describe, expect, it } from "vitest";
import { parseIcs, planImport, toIcs, type IcsEvent, type IcsRead } from "../src/ics";
import { expandEvents, type Person, type ScheduleEvent } from "../src/model";

const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const rico: Person = { id: "u1", name: "Rico" };
const me: Person = { id: "me", name: "Me" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Standup", kind: "meeting", start: utc(2025, 6, 10, 7), end: utc(2025, 6, 10, 8), host: rico, attendees: [], ...o,
});
const NOW = utc(2025, 6, 1, 12);
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};
const read = (text: string): IcsRead => {
  const out = parseIcs(text, { host: me });
  if ("problem" in out) throw new Error(out.problem);
  return out;
};
const write = (events: IcsEvent[]) => toIcs(events, { now: NOW }).replace(/\r\n /g, "");
const block = (text: string, tzid: string): string[] => {
  const lines = text.split("\r\n");
  const at = lines.indexOf(`TZID:${tzid}`);
  return at < 0 ? [] : lines.slice(at - 1, lines.indexOf("END:VTIMEZONE", at) + 1);
};
const calendar = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", ...lines, "END:VCALENDAR"].join("\r\n");
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
const need = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("Missing value");
  return v;
};
const ZONES = ["America/New_York", "Europe/Berlin", "Asia/Kolkata", "Australia/Lord_Howe"];

describe("export writes a VTIMEZONE block for each zone used", () => {
  const events = (): IcsEvent[] => ZONES.map((zone, i) => ({ id: `e${i}`, value: event({ zone, repeat: "weekly" }) }));

  it("describes each zone's clocks: both changes of the year as yearly rules, or one fixed offset", () => inZone("UTC", () => {
    const t = write(events());
    expect(block(t, "America/New_York")).toEqual([
      "BEGIN:VTIMEZONE", "TZID:America/New_York",
      "BEGIN:DAYLIGHT", "DTSTART:19700308T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
      "BEGIN:STANDARD", "DTSTART:19701101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
      "END:VTIMEZONE",
    ]);
    expect(block(t, "Europe/Berlin")).toEqual([
      "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
      "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
      "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
      "END:VTIMEZONE",
    ]);
    expect(block(t, "Asia/Kolkata")).toEqual([
      "BEGIN:VTIMEZONE", "TZID:Asia/Kolkata",
      "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0530", "TZOFFSETTO:+0530", "END:STANDARD",
      "END:VTIMEZONE",
    ]);
    // Lord Howe moves 30 minutes, and its summer is at the turn of the year.
    expect(block(t, "Australia/Lord_Howe")).toEqual([
      "BEGIN:VTIMEZONE", "TZID:Australia/Lord_Howe",
      "BEGIN:STANDARD", "DTSTART:19700405T020000", "TZOFFSETFROM:+1100", "TZOFFSETTO:+1030", "RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:19701004T020000", "TZOFFSETFROM:+1030", "TZOFFSETTO:+1100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU", "END:DAYLIGHT",
      "END:VTIMEZONE",
    ]);
  }));

  it("writes one block per zone, before the first event, and every TZID used has one", () => inZone("Europe/Berlin", () => {
    const t = write([...events(), { id: "again", value: event({ zone: "Asia/Kolkata" }) }, { id: "old", value: event({ repeat: "daily" }) }]);
    const lines = t.split("\r\n");
    const defined = lines.filter((l) => l.startsWith("TZID:")).map((l) => l.slice(5));
    expect([...defined].sort()).toEqual([...ZONES].sort());
    const used = new Set([...t.matchAll(/;TZID=([^:;]+):/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual([...ZONES].sort());
    expect(lines.lastIndexOf("END:VTIMEZONE")).toBeLessThan(lines.indexOf("BEGIN:VEVENT"));
  }));

  it("writes none when every time is in UTC or a date", () => inZone("America/New_York", () => {
    const t = write([{ id: "a", value: event() }, { id: "b", value: event({ start: new Date(2025, 5, 10).getTime(), end: new Date(2025, 5, 11).getTime() }) }]);
    expect(t).not.toContain("VTIMEZONE");
    expect(t).not.toContain("TZID");
  }));

  it("writes an event's times as clock times in its own zone, wherever it is exported", () => inZone("America/New_York", () => {
    const t = write([{ id: "a", value: event({ zone: "Europe/Berlin", repeat: "weekly", until: "2025-07-01", skipped: ["2025-06-17"] }) }]);
    expect(t).toContain("DTSTART;TZID=Europe/Berlin:20250610T090000\r\nDTEND;TZID=Europe/Berlin:20250610T100000\r\n");
    // The last day is a day in Berlin: its end, 23:59:59 there, is 21:59:59 UTC.
    expect(t).toContain("RRULE:FREQ=WEEKLY;UNTIL=20250701T215959Z\r\n");
    expect(t).toContain("EXDATE;TZID=Europe/Berlin:20250617T090000\r\n");
  }));
});

describe("a file written in one zone reads back the same in another", () => {
  const all = (zone: string | undefined): IcsEvent[] => {
    const z = zone ? { zone } : {};
    const on = (mo: number, d: number, h = 0, mi = 0) => new Date(2025, mo - 1, d, h, mi).getTime();
    return [
      { id: "single", value: event({ ...z, start: on(3, 8, 23), end: on(3, 9, 4) }) },
      { id: "all-day", value: event({ ...z, start: on(3, 9), end: on(3, 10) }) },
      { id: "weekly", value: event({ ...z, start: on(3, 3, 9), end: on(3, 3, 10), repeat: "weekly", until: "2025-11-10", skipped: ["2025-03-10", "2025-11-03"] }) },
      { id: "weekdays", value: event({ ...z, start: on(10, 3, 1, 30), end: on(10, 3, 2, 45), repeat: "weekdays", count: 12 }) },
      { id: "monthly", value: event({ ...z, start: on(1, 31, 0, 15), end: on(1, 31, 1), repeat: "monthly", every: 2 }) },
      { id: "birthday", value: event({ ...z, start: on(4, 6), end: on(4, 7), repeat: "yearly", skipped: ["2026-04-06"] }) },
    ];
  };
  for (const zone of ZONES) for (const reader of ["UTC", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"]) {
    it(`events in ${zone}, written there and read in ${reader}`, () => {
      const events = inZone(zone, () => all(zone));
      const text = inZone(zone, () => toIcs(events, { now: NOW }));
      const back = inZone(reader, () => read(text));
      expect(back.skipped).toEqual([]);
      expect(back.events).toEqual(events);
      // And written again by the reader, it is still the same.
      expect(inZone(zone, () => read(inZone(reader, () => toIcs(back.events, { now: NOW })))).events).toEqual(events);
    });
  }

  it("keeps events without a zone without one, so importing your own export changes nothing", () => {
    for (const zone of [...ZONES, "UTC"]) inZone(zone, () => {
      const events = all(undefined);
      const back = read(toIcs(events, { now: NOW }));
      expect(back.events).toEqual(events);
      expect(planImport(back.events, (id) => events.find((e) => e.id === id)?.value)).toMatchObject({ add: [], same: events.length, changed: [] });
    });
  });

  it("keeps UTC by either of its names", () => inZone("America/New_York", () => {
    const events = [{ id: "u", value: event({ zone: "UTC", repeat: "daily" }) }, { id: "e", value: event({ zone: "Etc/UTC" }) }];
    const text = toIcs(events, { now: NOW });
    expect(text).toContain("DTSTART;TZID=UTC:20250610T070000");
    expect(block(text.replace(/\r\n /g, ""), "UTC")).toEqual(["BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE"]);
    expect(read(text).events).toEqual(events);
  }));

  it("keeps a zone this device does not know", () => inZone("Europe/Berlin", () => {
    const events = [{ id: "odd", value: event({ zone: "Mars/Olympus", repeat: "daily" }) }, { id: "odd-one", value: event({ zone: "Mars/Olympus" }) }];
    expect(read(toIcs(events, { now: NOW })).events).toEqual(events);
  }));
});

describe("import honours TZID and VTIMEZONE", () => {
  it("gives an event the zone its file names, so a series keeps its clock time there", () => inZone("Asia/Kolkata", () => {
    const out = read(calendar(...vevent("UID:a", "DTSTART;TZID=America/New_York:20250303T090000", "DTEND;TZID=America/New_York:20250303T100000", "RRULE:FREQ=WEEKLY", "SUMMARY:Sync")));
    const value = need(out.events[0]).value;
    expect(value).toMatchObject({ start: utc(2025, 3, 3, 14), end: utc(2025, 3, 3, 15), repeat: "weekly", zone: "America/New_York" });
    const starts = expandEvents([{ id: "a", value, private: false, readOnly: false }], { start: utc(2025, 3, 1), end: utc(2025, 3, 20) }).map((o) => o.value.start).sort();
    expect(starts).toEqual([utc(2025, 3, 3, 14), utc(2025, 3, 10, 13), utc(2025, 3, 17, 13)]);
  }));

  it("reads the names Windows and Outlook use", () => inZone("UTC", () => {
    const out = read(calendar(
      "BEGIN:VTIMEZONE", "TZID:Eastern Standard Time",
      "BEGIN:STANDARD", "DTSTART:16011104T020000", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:16010311T020000", "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT",
      "END:VTIMEZONE",
      ...vevent("UID:o1", "DTSTART;TZID=\"Eastern Standard Time\":20250710T090000", "DTEND;TZID=\"Eastern Standard Time\":20250710T093000", "SUMMARY:Outlook"),
      ...vevent("UID:o2", "DTSTART;TZID=W. Europe Standard Time:20250110T090000", "DTEND;TZID=W. Europe Standard Time:20250110T093000", "SUMMARY:Berlin"),
      ...vevent("UID:o3", "DTSTART;TZID=India Standard Time:20250110T090000", "DTEND;TZID=India Standard Time:20250110T093000", "SUMMARY:Kolkata"),
      ...vevent("UID:o4", "DTSTART;TZID=Lord Howe Standard Time:20250110T090000", "DTEND;TZID=Lord Howe Standard Time:20250110T093000", "SUMMARY:Lord Howe"),
    ));
    expect(out.skipped).toEqual([]);
    expect(out.events.map((e) => [e.value.zone, e.value.start])).toEqual([
      ["America/New_York", utc(2025, 7, 10, 13)], ["Europe/Berlin", utc(2025, 1, 10, 8)], ["Asia/Kolkata", utc(2025, 1, 10, 3, 30)], ["Australia/Lord_Howe", utc(2025, 1, 9, 22)],
    ]);
    expect(out.zoneless).toBe(0);
  }));

  it("works a zone out from the file's own VTIMEZONE when it knows no name for it", () => inZone("Europe/Berlin", () => {
    const zone = [
      "BEGIN:VTIMEZONE", "TZID:Customized Time Zone",
      "BEGIN:STANDARD", "DTSTART:16010101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3", "END:DAYLIGHT",
      "END:VTIMEZONE",
    ];
    const at = (stamp: string) => vevent(`UID:${stamp}`, `DTSTART;TZID=Customized Time Zone:${stamp}`, "DURATION:PT1H", `SUMMARY:${stamp}`);
    // The block may come after the events that use it.
    const out = read(calendar(...at("20250115T090000"), ...at("20250308T233000"), ...at("20250309T013000"), ...at("20250309T023000"), ...at("20250309T030000"), ...at("20250715T090000"),
      ...at("20251102T003000"), ...at("20251102T013000"), ...at("20251102T020000"), ...zone));
    expect(out.skipped).toEqual([]);
    expect(out.events.map((e) => e.value.start)).toEqual([
      utc(2025, 1, 15, 14), utc(2025, 3, 9, 4, 30), utc(2025, 3, 9, 6, 30),
      // 02:30 is skipped that night and read as 03:30 summer time; 01:30 in November happens twice and is the first.
      utc(2025, 3, 9, 7, 30), utc(2025, 3, 9, 7), utc(2025, 7, 15, 13),
      utc(2025, 11, 2, 4, 30), utc(2025, 11, 2, 5, 30), utc(2025, 11, 2, 7),
    ]);
    // No name for the zone, so none is kept, and the import says how many that is.
    expect(out.events.every((e) => e.value.zone === undefined)).toBe(true);
    expect(out.zoneless).toBe(9);
  }));

  it("takes a fixed-offset zone and a 30-minute one from their blocks", () => inZone("UTC", () => {
    const out = read(calendar(
      "BEGIN:VTIMEZONE", "TZID:My India", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0530", "TZOFFSETTO:+0530", "END:STANDARD", "END:VTIMEZONE",
      "BEGIN:VTIMEZONE", "TZID:My Island",
      "BEGIN:STANDARD", "DTSTART:19700405T020000", "TZOFFSETFROM:+1100", "TZOFFSETTO:+1030", "RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:19701004T020000", "TZOFFSETFROM:+1030", "TZOFFSETTO:+1100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU", "END:DAYLIGHT",
      "END:VTIMEZONE",
      ...vevent("UID:1", "DTSTART;TZID=My India:20250610T090000", "DURATION:PT1H", "SUMMARY:a"),
      ...vevent("UID:2", "DTSTART;TZID=My Island:20250610T090000", "DURATION:PT1H", "SUMMARY:b"),
      ...vevent("UID:3", "DTSTART;TZID=My Island:20251005T090000", "DURATION:PT1H", "SUMMARY:c"),
      ...vevent("UID:4", "DTSTART;TZID=My Island:20251005T021500", "DURATION:PT1H", "SUMMARY:d"),
    ));
    expect(out.events.map((e) => e.value.start)).toEqual([utc(2025, 6, 10, 3, 30), utc(2025, 6, 9, 22, 30), utc(2025, 10, 4, 22), utc(2025, 10, 4, 15, 45)]);
  }));

  it("prefers the place a block says it is for over its own rules", () => inZone("UTC", () => {
    const out = read(calendar(
      "BEGIN:VTIMEZONE", "TZID:Zone 7", "X-LIC-LOCATION:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE",
      ...vevent("UID:1", "DTSTART;TZID=Zone 7:20250710T090000", "DURATION:PT1H", "SUMMARY:a"),
    ));
    expect(need(out.events[0]).value).toMatchObject({ start: utc(2025, 7, 10, 7), zone: "Europe/Berlin" });
  }));

  it("skips an event whose zone has no name it knows and no block, or a block it cannot follow, and says so", () => {
    const out = read(calendar(
      "BEGIN:VTIMEZONE", "TZID:Odd", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=SU;BYMONTHDAY=25,26,27,28,29,30,31", "END:STANDARD", "END:VTIMEZONE",
      "BEGIN:VTIMEZONE", "TZID:Broken", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE",
      ...vevent("UID:1", "DTSTART;TZID=Odd:20250710T090000", "DURATION:PT1H", "SUMMARY:Odd rules"),
      ...vevent("UID:2", "DTSTART;TZID=Nowhere:20250710T090000", "DURATION:PT1H", "SUMMARY:No block"),
      ...vevent("UID:3", "DTSTART;TZID=Broken:20250710T090000", "DURATION:PT1H", "SUMMARY:Half a block"),
    ));
    expect(out.events).toEqual([]);
    expect(out.skipped).toEqual([
      { title: "Odd rules", reason: "It uses a time zone Schedule does not know (Odd)." },
      { title: "No block", reason: "It uses a time zone Schedule does not know (Nowhere)." },
      { title: "Half a block", reason: "It uses a time zone Schedule does not know (Broken)." },
    ]);
  });

  it("reads a series written in UTC as one that keeps its clock time in UTC", () => inZone("America/New_York", () => {
    const out = read(calendar(...vevent("UID:z", "DTSTART:20250303T140000Z", "DTEND:20250303T150000Z", "RRULE:FREQ=WEEKLY", "SUMMARY:Zulu"), ...vevent("UID:one", "DTSTART:20250303T140000Z", "DTEND:20250303T150000Z", "SUMMARY:Once")));
    expect(out.events[0]?.value.zone).toBe("UTC");
    expect(out.events[1]?.value.zone).toBeUndefined();
  }));

  it("does bounded work on a file with thousands of zone lines", () => {
    const many = Array.from({ length: 4000 }, (_, i) => ["BEGIN:STANDARD", `DTSTART:${1970 + (i % 50)}0101T000000`, "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", `RDATE:${Array.from({ length: 40 }, (_, k) => `19${70 + (k % 30)}0101T000000`).join(",")}`, "END:STANDARD"]).flat();
    const events = Array.from({ length: 500 }, (_, i) => vevent(`UID:${i}`, "DTSTART;TZID=Big:20250710T090000", "DURATION:PT1H", `SUMMARY:${i}`)).flat();
    const started = Date.now();
    const out = read(calendar("BEGIN:VTIMEZONE", "TZID:Big", ...many, "END:VTIMEZONE", ...events));
    expect(out.events.length).toBe(500);
    expect(out.events[0]?.value.start).toBe(utc(2025, 7, 10, 8));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
