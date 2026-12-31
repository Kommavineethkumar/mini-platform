// Calendars from other tools: made-up files in the shapes Google, Outlook and Apple write, what an import adds, and its way back.
import { zipFile } from "@mini/bring/zip";
import { describe, expect, it } from "vitest";
import { isCalendarCsv, minutesOf, parseCalendarCsv, type CalendarCsv } from "../src/calendarCsv";
import { readCalendars, withDayFirst } from "../src/calendarFiles";
import { ROOM_MAX, addEvents, chosenEvents, isPast, readLastImport, takeBackEvents, takenBackWords, type Calendar, type ImportRoom } from "../src/calendarPlan";
import { parseIcs, planImport, toIcs, type IcsEvent, type IcsRead } from "../src/ics";
import { dayKey, expandEvents, startOfDay, type Person, type ScheduleEvent } from "../src/model";

const me: Person = { id: "me", name: "Me" };
const on = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime();
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: on(2024, 2, 5, 9), end: on(2024, 2, 5, 10), host: me, attendees: [], ...o });
const read = (text: string): IcsRead => { const out = parseIcs(text, { host: me }); if ("problem" in out) throw new Error(out.problem); return out; };
const table = (text: string, dayFirst?: boolean): CalendarCsv => { const out = parseCalendarCsv(text, { host: me, ...(dayFirst === undefined ? {} : { dayFirst }) }); if ("problem" in out) throw new Error(out.problem); return out; };
const calendar = (...lines: string[]): string => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//Calendar//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");
const vevent = (...lines: string[]): string[] => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
const file = (name: string, body: string | Uint8Array<ArrayBuffer>) => ({ file: new File([body], name), path: name });
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("what other calendars write in an .ics file", () => {
  it("reads accents and emoji in a file that folds its lines in the middle of one", async () => {
    const title = "Café à l’été 🎉", bytes = [...new TextEncoder().encode(calendar(...vevent("UID:x", "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z", `SUMMARY:${title}`)))];
    bytes.splice(bytes.indexOf(0xc3) + 1, 0, 13, 10, 32);
    bytes.splice(bytes.indexOf(0xf0) + 2, 0, 10, 9);
    for (const one of [file("a.ics", new Uint8Array(bytes)), file("a.zip", zipFile([["a.ics", new Uint8Array(bytes)]]))]) {
      const { calendars, problems } = await readCalendars([one], me);
      expect(problems).toEqual([]);
      expect(calendars[0]?.read.events[0]?.value.title).toBe(title);
    }
    // The old Windows letters are still read as those.
    const old = Uint8Array.from(calendar(...vevent("UID:x", "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z", "SUMMARY:Caf\u00e9")), (c) => c.charCodeAt(0));
    expect((await readCalendars([file("a.ics", old)], me)).calendars[0]?.read.events[0]?.value.title).toBe("Café");
  });

  it("keeps every Monday and Wednesday as one series for each day", () => {
    const { events, skipped } = read(calendar(...vevent("UID:gym", "DTSTART:20240207T090000", "DTEND:20240207T100000", "RRULE:FREQ=WEEKLY;UNTIL=20240301T000000Z;BYDAY=MO,WE", "EXDATE:20240212T090000", "SUMMARY:Gym")));
    expect(skipped).toEqual([]);
    expect(events.map((e) => [e.id.slice(-3), new Date(e.value.start).getDate(), e.value.repeat, e.value.skipped])).toEqual([["-mo", 12, "weekly", ["2024-02-12"]], ["-we", 7, "weekly", ["2024-02-12"]]]);
  });

  it("counts every other week from the week the first one is in", () => {
    const start = (rule: string) => read(calendar(...vevent("UID:x", "DTSTART:20240207T090000", "DURATION:PT1H", `RRULE:${rule}`, "SUMMARY:x"))).events.map((e) => new Date(e.value.start).getDate());
    // Wednesday the 7th: Friday is two days on, Monday is in the next week that counts.
    expect(start("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR")).toEqual([19, 7, 9]);
    // With weeks that start on Sunday, a Sunday belongs to the week that follows.
    expect(start("FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=WE,SU")).toEqual([7, 18]);
    expect(start("FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=WE,SU")).toEqual([7, 11]);
  });

  it("shares a number of times between the days, the first ones first", () => {
    const days = (rule: string) => {
      const { events, skipped } = read(calendar(...vevent("UID:x", "DTSTART:20240207T090000", "DURATION:PT1H", `RRULE:${rule}`, "SUMMARY:x")));
      return skipped.map((s) => s.reason).concat(expandEvents(events.map((e) => ({ ...e, private: true, readOnly: false })), { start: 0, end: Date.UTC(2025, 0, 1) }).map((o) => o.day).sort());
    };
    expect(days("FREQ=WEEKLY;COUNT=5;BYDAY=MO,WE")).toEqual(["2024-02-07", "2024-02-12", "2024-02-14", "2024-02-19", "2024-02-21"]);
    expect(days("FREQ=WEEKLY;COUNT=2;BYDAY=MO,WE,FR")).toEqual(["2024-02-07", "2024-02-09"]);
    // It begins on a day the rule does not name: calendars do not agree on whether that one counts.
    expect(days("FREQ=WEEKLY;COUNT=5;BYDAY=MO,FR")).toEqual(["It repeats in a way Schedule cannot show."]);
  });

  it("puts a date that was moved or cancelled by itself where it belongs", () => {
    const { events, skipped } = read(calendar(
      ...vevent("UID:s", "RECURRENCE-ID:20240212T090000", "DTSTART:20240213T150000", "DTEND:20240213T160000", "SUMMARY:Standup, moved"),
      ...vevent("UID:s", "DTSTART:20240205T090000", "DTEND:20240205T100000", "RRULE:FREQ=WEEKLY", "SUMMARY:Standup"),
      ...vevent("UID:s", "RECURRENCE-ID:20240219T090000", "DTSTART:20240219T090000", "DTEND:20240219T100000", "STATUS:CANCELLED", "SUMMARY:Standup"),
    ));
    expect(skipped).toEqual([]);
    expect(events.map((e) => [e.value.title, e.value.skipped, e.value.repeat])).toEqual([["Standup", ["2024-02-12", "2024-02-19"], "weekly"], ["Standup, moved", undefined, undefined]]);
    expect(events[1]?.value.start).toBe(on(2024, 2, 13, 15));
  });

  it("reads the notes Google writes as a web page as words, and leaves other notes as they are", () => {
    const notes = (description: string, ...more: string[]) => read(calendar(...vevent("UID:x", "DTSTART:20261231T090000Z", "DTEND:20261231T100000Z", "SUMMARY:x", `DESCRIPTION:${description}`, ...more))).events[0]?.value.notes;
    expect(notes("<b>Agenda</b><br><ul><li>Budget &amp\\; plan</li><li>Q&nbsp\\;A</li></ul><p>See <a href=\"https://example.com/a?x=1&amp\\;y=2\" target=\"_blank\">the page</a></p>")).toBe("Agenda\n\n- Budget & plan\n- Q A\nSee the page (https://example.com/a?x=1&y=2)");
    expect(notes("Join: <a href=\"https://zoom.us/j/1\">https://zoom.us/j/1</a>")).toBe("Join: https://zoom.us/j/1");
    expect(notes("a < b and c > d &amp\\; <ana@example.com>")).toBe("a < b and c > d &amp; <ana@example.com>");
    // Written in Schedule: the words are the person's own.
    expect(notes("Use <b>bold</b>", "X-MINI-KIND:meeting")).toBe("Use <b>bold</b>");
  });

  it("names an event with a rule for dates that are left out, instead of showing those dates", () => {
    const { events, skipped } = read(calendar(...vevent("UID:x", "DTSTART:20261231T090000", "DTEND:20261231T100000", "RRULE:FREQ=DAILY", "EXRULE:FREQ=WEEKLY", "SUMMARY:Shift")));
    expect(events).toEqual([]);
    expect(skipped).toEqual([{ title: "Shift", reason: "It repeats in a way Schedule cannot show." }]);
  });

  it("knows Outlook's names for time zones, and the longer ones of older tools", () => {
    const start = (zone: string) => read(calendar(...vevent("UID:x", `DTSTART;TZID=${zone}:20240205T150000`, `DTEND;TZID=${zone}:20240205T160000`, "SUMMARY:x"))).events[0]?.value.start;
    expect(start("India Standard Time")).toBe(Date.UTC(2024, 1, 5, 9, 30));
    expect(start("W. Europe Standard Time")).toBe(Date.UTC(2024, 1, 5, 14));
    expect(start("/mozilla.org/20050126_1/Europe/Berlin")).toBe(Date.UTC(2024, 1, 5, 14));
    expect(start("constructor")).toBeUndefined();
  });

  it("keeps the day of a weekly event that falls on another day here", () => inZone("America/New_York", () => {
    const { events, skipped } = read(calendar(...vevent("UID:x", "DTSTART;TZID=Asia/Tokyo:20240206T080000", "DTEND;TZID=Asia/Tokyo:20240206T090000", "RRULE:FREQ=WEEKLY;BYDAY=TU", "SUMMARY:Tokyo")));
    expect(skipped).toEqual([]);
    expect(events[0]?.value).toMatchObject({ start: on(2024, 2, 5, 18), repeat: "weekly" });
  }));

  it("finds the video call, and keeps the place in its own field", () => {
    const one = (...lines: string[]) => read(calendar(...vevent("UID:x", "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", "SUMMARY:x", ...lines))).events[0]?.value;
    expect(one("LOCATION:Room 4", "X-GOOGLE-CONFERENCE:https://meet.google.com/abc", "DESCRIPTION:Hi")).toMatchObject({ link: "https://meet.google.com/abc", where: "Room 4", notes: "Hi" });
    expect(one("LOCATION:Microsoft Teams Meeting", "X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/19")).toMatchObject({ link: "https://teams.microsoft.com/l/meetup-join/19", where: "Microsoft Teams Meeting" });
    expect(one("LOCATION:https://zoom.us/j/1")).toMatchObject({ link: "https://zoom.us/j/1" });
    expect(one("LOCATION:https://zoom.us/j/1")?.notes).toBeUndefined();
    expect(one("LOCATION:javascript:alert(1)")).toMatchObject({ where: "javascript:alert(1)" });
    expect(one("LOCATION:javascript:alert(1)")?.link).toBeUndefined();
  });

  it("does not take a name every object has for an id", () => {
    const ids = read(calendar(...["__proto__", "constructor", "mine"].flatMap((u) => vevent(`UID:${u}@schedule.mini`, "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", `SUMMARY:${u}`)))).events.map((e) => e.id);
    expect(ids[0]).toMatch(/^ics-/);
    expect(ids[1]).toMatch(/^ics-/);
    expect(ids[2]).toBe("mine");
  });
});

describe("a calendar as a table", () => {
  const outlook = '"Subject","Start Date","Start Time","End Date","End Time","All day event","Reminder on/off","Meeting Organizer","Required Attendees","Optional Attendees","Categories","Description","Location","Private"\r\n';

  it("reads Outlook's export: times with AM and PM, whole days that end at midnight, people and places", () => {
    const { read: r, unsure } = table(`\uFEFF${outlook}"Budget","2/15/2024","2:30:00 PM","2/15/2024","3:00:00 PM","False","True","Me","Me;Nova Hill","Kai","","Bring, the\r\nnumbers","Room 4","False"\r\n"Holiday","2/19/2024","12:00:00 AM","2/20/2024","12:00:00 AM","True","False","","","","","","","False"\r\n`);
    expect(unsure).toBeUndefined();
    expect(r.skipped).toEqual([]);
    expect(r.events.map((e) => e.value)).toEqual([
      event({ title: "Budget", start: on(2024, 2, 15, 14, 30), end: on(2024, 2, 15, 15), attendees: [{ id: "name:nova hill", name: "Nova Hill" }, { id: "name:kai", name: "Kai" }], where: "Room 4", notes: "Bring, the\nnumbers" }),
      event({ title: "Holiday", start: on(2024, 2, 19), end: on(2024, 2, 20) }),
    ]);
  });

  it("reads Google's table, whose whole days end on the last day itself", () => {
    const { read: r } = table("Subject,Start Date,Start Time,End Date,End Time,All Day Event,Description,Location,Private\nTrip,05/30/2024,,06/01/2024,,True,,https://meet.example.com/x,True\nCall,05/30/2024,10:00 AM,05/30/2024,,False,,,\n");
    expect(r.events.map((e) => e.value)).toEqual([
      event({ title: "Trip", start: on(2024, 5, 30), end: on(2024, 6, 2), link: "https://meet.example.com/x" }),
      event({ title: "Call", start: on(2024, 5, 30, 10), end: on(2024, 5, 30, 11) }),
    ]);
  });

  it("reads the order of day and month from the file, and says when the file does not settle it", () => {
    const day = (rows: string, dayFirst?: boolean) => { const t = table(`Subject;Start Date;Start Time\n${rows}`, dayFirst); return [t.dayFirst, t.unsure?.text, t.read.events.map((e) => new Date(e.value.start).toDateString())]; };
    expect(day("a;03/04/2024;9:00\nb;25/04/2024;9:00\n")).toEqual([true, undefined, ["Wed Apr 03 2024", "Thu Apr 25 2024"]]);
    expect(day("a;03.04.2024;9:00\n")).toEqual([true, undefined, ["Wed Apr 03 2024"]]);
    expect(day("a;2024-04-03;9:00\n")).toEqual([false, undefined, ["Wed Apr 03 2024"]]);
    expect(day("a;03/04/2024;9:00\n")).toEqual([false, "03/04/2024", ["Mon Mar 04 2024"]]);
    expect(day("a;03/04/2024;9:00\n", true)).toEqual([true, "03/04/2024", ["Wed Apr 03 2024"]]);
    // The same day either way is no question.
    expect(day("a;04/04/2024;9:00\n")).toEqual([false, undefined, ["Thu Apr 04 2024"]]);
  });

  it("reads clock times as people write them", () => {
    expect(["9:00:00 AM", "12:00 AM", "12:15 pm", "14.30", "2:30\u202fPM", "2:30 p.m."].map(minutesOf)).toEqual([540, 0, 735, 870, 870, 870]);
    expect(["25:00", "13:00 PM", "9", "09:75", ""].map(minutesOf)).toEqual([null, null, null, null, null]);
  });

  it("says why a row is left out, and gives the same row the same id each time", () => {
    const text = 'Subject,Start Date,Start Time,End Date,End Time\nFine,2/15/2024,9:00,2/15/2024,10:00\nFine,2/15/2024,9:00,2/15/2024,10:00\nNo day,soon,9:00,,\nBad day,2/31/2024,9:00,,\nBad time,2/15/2024,noon,,\nBackwards,2/15/2024,9:00,2/15/2024,8:00\n__proto__,2/16/2024,9:00,2/16/2024,10:00\n"=1+1<script>",2/17/2024,9:00,2/17/2024,"10:00\n';
    const { read: r } = table(text);
    expect(r.events.map((e) => e.value.title)).toEqual(["Fine", "__proto__"]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["The file lists it more than once.", "Its start time cannot be read.", "Its start time cannot be read.", "Its start time cannot be read.", "An event lasts at least 5 minutes.", "It could not be read from line 9 on, because a quote there never closes."]);
    expect(table(text).read.events.map((e) => e.id)).toEqual(r.events.map((e) => e.id));
    expect(isCalendarCsv("name,url\nBank,https://bank.example")).toBe(false);
    expect(parseCalendarCsv("name,url\n", { host: me })).toHaveProperty("problem");
  });
});

describe("the files a person chooses", () => {
  const ics = (title: string, name?: string): string => calendar(...(name ? [`X-WR-CALNAME:${name}`] : []), ...vevent(`UID:${title}`, "DTSTART:20240205T090000Z", "DTEND:20240205T100000Z", `SUMMARY:${title}`));

  it("become calendars, named by the calendar itself or by the file, from a ZIP too", async () => {
    const zip = zipFile([["Takeout/Calendar/Work.ics", ics("a", "My work")], ["Takeout/Calendar/Kids_x1y2@group.calendar.google.com.ics", ics("b")], ["Takeout/Mail/all.mbox", "x"], ["../../evil.ics", ics("c")]]);
    const out = await readCalendars([file("takeout.zip", zip), file("extra.ics", ics("d")), file("outlook.csv", "Subject,Start Date\nX,2/15/2024\n")], me);
    expect(out.problems).toEqual([]);
    expect(out.calendars.map((c) => c.name)).toEqual(["My work", "Kids", "extra", "outlook"]);
    expect(new Set(out.calendars.map((c) => c.key)).size).toBe(4);
  });

  it("are refused one by one, in words, and do not cost the others", async () => {
    const damaged = new Uint8Array(zipFile([["a.ics", ics("a")]]).slice(0, 40));
    const out = await readCalendars([file("good.ics", ics("a")), file("photo.ics", new Uint8Array([0, 1, 2, 0])), file("broken.zip", damaged), file("photos.zip", zipFile([["a.jpg", "x"]])), file("empty.ics", "")], me);
    expect(out.calendars.map((c) => c.name)).toEqual(["good"]);
    expect(out.problems).toEqual([
      "photo.ics: This is not a text file.", "broken.zip: This file is damaged, so it could not be opened.",
      "photos.zip: There is no calendar in this ZIP file. A calendar's file ends in .ics.", "empty.ics: This file is empty.",
    ]);
    expect((await readCalendars(Array.from({ length: 201 }, (_, i) => file(`${i}.ics`, "x")), me)).problems).toEqual(["Choose at most 200 files at a time."]);
  });

  it("can have the dates of a table turned round", async () => {
    const { calendars } = await readCalendars([file("o.csv", "Subject,Start Date\nX,03/04/2024\n"), file("a.ics", ics("a"))], me);
    const turned = withDayFirst(calendars, true, me);
    expect(turned[0]?.read.events[0]?.value.start).toBe(on(2024, 4, 3));
    expect(turned[1]).toBe(calendars[1]);
  });
});

describe("what would be added", () => {
  const cal = (key: string, events: IcsEvent[]): Calendar => ({ key, name: key, read: { events, skipped: [], shortened: 0 } });
  const today = startOfDay(on(2024, 2, 5));

  it("leaves out what is over, but not a series that goes on", () => {
    expect(isPast(event({ start: on(2024, 2, 4, 9), end: on(2024, 2, 4, 10) }), today)).toBe(true);
    expect(isPast(event({ start: on(2024, 2, 4, 23), end: on(2024, 2, 5, 1) }), today)).toBe(false);
    expect(isPast(event({ start: on(2020, 1, 6, 9), end: on(2020, 1, 6, 10), repeat: "weekly" }), today)).toBe(false);
    expect(isPast(event({ start: on(2020, 1, 6, 9), end: on(2020, 1, 6, 10), repeat: "weekly", until: "2024-02-04" }), today)).toBe(true);
    expect(isPast(event({ start: on(2020, 1, 6, 9), end: on(2020, 1, 6, 10), repeat: "weekly", count: 3 }), today)).toBe(true);
  });

  it("takes an event that is in two calendars once", () => {
    const a = { id: "a", value: event() }, old = { id: "old", value: event({ start: on(2023, 1, 1, 9), end: on(2023, 1, 1, 10) }) };
    expect(chosenEvents([cal("1", [a, old]), cal("2", [a])], { fromToday: true, today })).toMatchObject({ events: [a], past: 1, twice: 1 });
    expect(chosenEvents([cal("1", [a, old])], { fromToday: false, today }).events).toEqual([a, old]);
  });
});

/** A room that numbers its writes and refuses one made on another version, as a personal room does. */
function fakeRoom(): ImportRoom & { held: Map<string, { value: ScheduleEvent; seq: number }>; sizes: number[] } {
  const held = new Map<string, { value: ScheduleEvent; seq: number }>(), sizes: number[] = [];
  let head = 0;
  return {
    held, sizes,
    get: (id) => held.get(id),
    batch: async (ops) => {
      sizes.push(ops.length);
      for (const op of ops) if (op.ifSeq !== undefined && op.ifSeq !== (held.get(op.id)?.seq ?? 0)) throw new Error("conflict");
      for (const op of ops) if (op.op === "del") held.delete(op.id); else held.set(op.id, { value: op.value, seq: ++head });
    },
  };
}
const goOn = (): boolean => true;

describe("adding and taking back", () => {
  const many = (n: number): IcsEvent[] => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, value: event({ title: `E${i}` }) }));

  it("adds in parts, and takes back only what nobody changed since", async () => {
    const room = fakeRoom();
    const steps: number[] = [];
    const { items, failure } = await addEvents(room, many(120), { goOn, onAdded: (_items, done) => steps.push(done) });
    expect([failure, items.length, steps, room.sizes]).toEqual([undefined, 120, [50, 100, 120], [50, 50, 20]]);
    await room.batch([{ op: "set", id: "e3", value: event({ title: "Renamed" }) }, { op: "del", id: "e4" }, { op: "set", id: "mine", value: event() }]);
    const back = await takeBackEvents(room, items, { goOn });
    expect(back).toEqual({ gone: 118, changed: 1 });
    expect([...room.held.keys()].sort()).toEqual(["e3", "mine"]);
    expect(takenBackWords(back)).toBe("Took back 118 events. 1 event stays, because it changed since the import.");
  });

  it("never writes over an event that appeared meanwhile, and does not count it as its own", async () => {
    const room = fakeRoom();
    await room.batch([{ op: "set", id: "e1", value: event({ title: "Here first" }) }]);
    const { items } = await addEvents(room, many(3), { goOn });
    expect(items.map(([id]) => id)).toEqual(["e0", "e2"]);
    expect(room.held.get("e1")?.value.title).toBe("Here first");
  });

  it("stops when the person goes elsewhere or a write fails, and knows what was added until then", async () => {
    const room = fakeRoom();
    let asked = 0;
    const left = await addEvents(room, many(120), { goOn: () => ++asked < 2 });
    expect(left.items).toHaveLength(50);
    expect(left.failure).toBeInstanceOf(Error);
    const { batch } = room;
    let n = 0;
    room.batch = async (ops) => { if (++n === 2) throw new Error("full"); await batch(ops); };
    const back = await takeBackEvents(room, left.items, { goOn });
    expect(back.gone).toBe(50);
    const failed = await addEvents(room, many(120), { goOn });
    expect([failed.items.length, (failed.failure as Error).message]).toEqual([0, "full"]);
  });

  it("reads its record back from storage, and ignores anything else", () => {
    const last = { name: "Work", at: 1_700_000_000_000, private: true, items: [["a", 1]] as [string, number][] };
    expect(readLastImport(JSON.parse(JSON.stringify(last)))).toEqual(last);
    for (const bad of [null, 1, {}, { ...last, items: [] }, { ...last, items: [[1, 2]] }, { ...last, private: "yes" }, { ...last, at: Number.NaN }]) expect(readLastImport(bad)).toBeNull();
    const full = { ...last, items: Array.from({ length: ROOM_MAX }, (_, i) => [`ics-${"0".repeat(16)}-mo`, i]) };
    expect(JSON.stringify(full).length).toBeLessThan(200_000);
  });
});

describe("out and in again", () => {
  it("brings repeats, whole days and series in a time zone back as they were, wherever they are", () => {
    for (const zone of ["Asia/Kolkata", "America/New_York", "Europe/Berlin", "Australia/Lord_Howe"]) inZone(zone, () => {
      const events: IcsEvent[] = [
        { id: "one", value: event({ notes: "a,b;c\\d\nnext", link: "https://meet.example.com/x" }) },
        { id: "day", value: event({ start: on(2024, 3, 10), end: on(2024, 3, 11) }) },
        { id: "days", value: event({ start: on(2024, 10, 26), end: on(2024, 10, 29) }) },
        { id: "birthday", value: event({ start: on(2024, 2, 29), end: on(2024, 3, 1), repeat: "yearly" }) },
        { id: "weekly", value: event({ start: on(2024, 3, 4, 2, 30), end: on(2024, 3, 4, 3, 30), repeat: "weekly", every: 2, until: "2024-12-30", skipped: ["2024-03-18"] }) },
        { id: "rent", value: event({ start: on(2024, 1, 31, 8), end: on(2024, 1, 31, 9), repeat: "monthly", count: 12 }) },
        { id: "weekdays", value: event({ repeat: "weekdays" }) },
      ];
      const back = read(toIcs(events, { now: 0 }));
      expect(back).toEqual({ events, skipped: [], shortened: 0 });
      expect(planImport(back.events, (id) => events.find((e) => e.id === id)?.value)).toEqual({ add: [], same: events.length, changed: [] });
    });
  });
});

describe("the last time of a series from a file", () => {
  const days = (...lines: string[]) => read(calendar(...vevent("UID:x", ...lines, "SUMMARY:x"))).events
    .flatMap((e) => expandEvents([{ id: e.id, value: e.value, private: true, readOnly: false }], { start: new Date(2024, 1, 1).getTime(), end: new Date(2024, 2, 1).getTime() }))
    .map((o) => dayKey(o.value.start)).sort();
  const daily = ["DTSTART;TZID=America/New_York:20240205T090000", "DTEND;TZID=America/New_York:20240205T093000"];

  it("leaves out a time that starts after UNTIL on its last day", () => {
    // Apple Calendar ends a series that was split a second before the first time it no longer has.
    for (const zone of ["America/New_York", "Asia/Kolkata", "Asia/Kathmandu"]) {
      expect(inZone(zone, () => days(...daily, "RRULE:FREQ=DAILY;UNTIL=20240208T135959Z")), zone).toEqual(["2024-02-05", "2024-02-06", "2024-02-07"]);
      expect(inZone(zone, () => days(...daily, "RRULE:FREQ=DAILY;UNTIL=20240208T140000Z")), zone).toEqual(["2024-02-05", "2024-02-06", "2024-02-07", "2024-02-08"]);
      // The end of 7 February in New York is the morning of the 8th further east.
      expect(inZone(zone, () => days(...daily, "RRULE:FREQ=DAILY;UNTIL=20240208T045959Z")), zone).toEqual(["2024-02-05", "2024-02-06", "2024-02-07"]);
    }
  });

  it("keeps the last time when it is on the next day here", () => {
    const evening = ["DTSTART;TZID=America/New_York:20240205T210000", "DTEND;TZID=America/New_York:20240205T220000"];
    expect(inZone("Asia/Kolkata", () => days(...evening, "RRULE:FREQ=WEEKLY;UNTIL=20240212"))).toEqual(["2024-02-06", "2024-02-13"]);
  });

  it("does not move weekdays that are other days here to Monday to Friday", () => {
    const tokyo = ["DTSTART;TZID=Asia/Tokyo:20240206T080000", "DTEND;TZID=Asia/Tokyo:20240206T090000", "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"];
    // Monday to Friday at 8 AM in Tokyo is Sunday to Thursday at 6 PM in New York.
    expect(inZone("America/New_York", () => days(...tokyo)).slice(0, 9)).toEqual(["05", "06", "07", "08", "11", "12", "13", "14", "15"].map((d) => `2024-02-${d}`));
    expect(inZone("Asia/Kolkata", () => days(...tokyo))[0]).toBe("2024-02-06");
  });
});
