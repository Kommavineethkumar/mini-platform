// Time zones that a calendar file describes itself, under a name nobody else knows (src/fileZones.ts).
import { expect, it } from "vitest";
import { parseIcs } from "../src/ics";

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
