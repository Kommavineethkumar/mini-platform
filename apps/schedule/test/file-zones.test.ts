// Time zones that a calendar file describes itself, under a name nobody else knows (src/fileZones.ts).
import { expect, it } from "vitest";
import { zoneLines, zonesOf } from "../src/fileZones";
import { parseIcs, toIcs } from "../src/ics";

const host = { id: "me", name: "Me" };
const part = (kind: "STANDARD" | "DAYLIGHT", start: string, from: string, to: string, rule?: string) =>
  [`BEGIN:${kind}`, `DTSTART:16010101T${start}`, `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, ...(rule ? [`RRULE:FREQ=YEARLY;INTERVAL=1;${rule}`] : []), `END:${kind}`];
const zone = (name: string, ...lines: string[]) => ["BEGIN:VTIMEZONE", `TZID:${name}`, ...lines, "END:VTIMEZONE"];
const event = (tzid: string) => ["BEGIN:VEVENT", `UID:${tzid.length}`, `SUMMARY:${tzid.slice(0, 5)}`, `DTSTART;TZID="${tzid}":20270405T090000`, `DTEND;TZID="${tzid}":20270405T100000`, "RRULE:FREQ=WEEKLY", "END:VEVENT"];
const read = (tzid: string, ...lines: string[]) => {
  const r = parseIcs(["BEGIN:VCALENDAR", ...zone(tzid, ...lines), ...event(tzid), "END:VCALENDAR"].join("\r\n"), { host });
  if ("problem" in r) throw new Error(r.problem);
  return r;
};
const starts = (r: ReturnType<typeof read>) => r.events.map((e) => new Date(e.value.start).toISOString());

it("are the zone whose clocks read the same, with its change of clocks", () => {
  const eastern = read("Customized Time Zone", ...part("STANDARD", "020000", "-0400", "-0500", "BYDAY=1SU;BYMONTH=11"), ...part("DAYLIGHT", "020000", "-0500", "-0400", "BYDAY=2SU;BYMONTH=3"));
  expect(starts(eastern)).toEqual(["2027-04-05T13:00:00.000Z"]);
  expect(eastern.events[0]?.value.zone).toBe("America/New_York");
  const berlin = read("Our office", ...part("STANDARD", "030000", "+0200", "+0100", "BYDAY=-1SU;BYMONTH=10"), ...part("DAYLIGHT", "020000", "+0100", "+0200", "BYDAY=-1SU;BYMONTH=3"));
  expect(starts(berlin)).toEqual(["2027-04-05T07:00:00.000Z"]);
  // On 5 April they are on summer time in Sydney no more: it ended the day before.
  expect(starts(read("South", ...part("STANDARD", "030000", "+1100", "+1000", "BYDAY=1SU;BYMONTH=4"), ...part("DAYLIGHT", "020000", "+1000", "+1100", "BYDAY=1SU;BYMONTH=10")))).toEqual(["2027-04-04T23:00:00.000Z"]);
});

it("may have a name with a colon, commas and brackets, as Outlook on the web writes them", () => {
  expect(starts(read("(UTC+05:30) Chennai, Kolkata, Mumbai, New Delhi", ...part("STANDARD", "000000", "+0530", "+0530")))).toEqual(["2027-04-05T03:30:00.000Z"]);
});

it("stay unknown when no zone is like them, and the event says so", () => {
  const r = read("Nowhere", ...part("STANDARD", "000000", "+0117", "+0117"));
  expect(r.events).toEqual([]);
  expect(r.skipped).toEqual([{ title: "Nowhe", reason: "It uses a time zone Schedule does not know (Nowhere)." }]);
});

it("are written into the file for a repeating event, so a calendar that does not know the name reads the hours right", () => {
  const value = { title: "Sync", kind: "meeting" as const, start: Date.UTC(2027, 0, 4, 14), end: Date.UTC(2027, 0, 4, 15), host, attendees: [], repeat: "weekly" as const, zone: "America/New_York" };
  const text = toIcs([{ id: "sync-0001", value }, { id: "sync-0002", value }], { now: 0 });
  expect(text.match(/BEGIN:VTIMEZONE/g)).toHaveLength(1);
  expect(text.replace(/\r\n/g, "\n")).toContain([
    "BEGIN:VTIMEZONE", "TZID:America/New_York",
    "BEGIN:DAYLIGHT", "DTSTART:20260308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:20261101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "END:STANDARD", "END:VTIMEZONE", "BEGIN:VEVENT",
  ].join("\n"));
  // An event that happens once is an instant and needs none.
  expect(toIcs([{ id: "once-0001", value: { ...value, repeat: "none" } }], { now: 0 })).not.toContain("VTIMEZONE");
});

it("are written so that they read as the same clocks again, by a rule only where one holds", () => {
  for (const name of ["America/New_York", "Europe/London", "Asia/Kolkata", "Australia/Sydney", "Pacific/Auckland", "Asia/Kathmandu"]) {
    const mine = zoneLines(name, 2027).map((l) => (l.startsWith("TZID:") ? "TZID:Mine" : l));
    expect(zonesOf(mine, 2028).get("Mine"), name).toBe(name);
  }
  // The Friday before the last Sunday of March is no nth Friday.
  expect(zoneLines("Asia/Jerusalem", 2027).some((l) => l.startsWith("RRULE"))).toBe(false);
});

it("are known by Windows' own names all over the world, also when the file does not describe them", () => {
  // Nine in the morning there on 5 January, as an instant, from the hours Windows gives with each name.
  const nine: [string, string][] = [
    ["Fiji Standard Time", "2027-01-04T21:00"], ["Venezuela Standard Time", "2027-01-05T13:00"], ["Central Pacific Standard Time", "2027-01-04T22:00"],
    ["Ekaterinburg Standard Time", "2027-01-05T04:00"], ["Afghanistan Standard Time", "2027-01-05T04:30"], ["Georgian Standard Time", "2027-01-05T05:00"],
    ["Azores Standard Time", "2027-01-05T10:00"], ["Jordan Standard Time", "2027-01-05T06:00"], ["Pacific Standard Time (Mexico)", "2027-01-05T17:00"],
    ["Tonga Standard Time", "2027-01-04T20:00"], ["Lord Howe Standard Time", "2027-01-04T22:00"], ["tzone://Microsoft/Utc", "2027-01-05T09:00"],
  ];
  for (const [name, at] of nine) {
    const r = parseIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "SUMMARY:x", `DTSTART;TZID="${name}":20270105T090000`, "DURATION:PT1H", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), { host });
    expect([name, "problem" in r ? r.problem : r.skipped.map((s) => s.reason).join() || new Date(r.events[0]?.value.start ?? 0).toISOString().slice(0, 16)]).toEqual([name, at]);
  }
  // A clock no big city has, described under a name nobody knows.
  expect(starts(read("Customized Time Zone", ...part("STANDARD", "000000", "+1200", "+1200")))).toEqual(["2027-04-04T21:00:00.000Z"]);
});
