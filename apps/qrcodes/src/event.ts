// An event in a code, as the calendar text phones read: written from what a person fills in, and read back into it. Pure.
// A time goes into the code in UTC: every phone reads that, and shows it on its own clock. Many skip the name of a time zone, and one
// that does would be hours off.
import { addDays, dayParts, isDay, padDay, SHORT_MONTHS, sayDate } from "@mini/sdk/days";
import { canonicalZone } from "@mini/types/zones";
import { problem } from "./problem";

export interface EventFields { title?: string; /** YYYY-MM-DD */ day?: string; /** The last day of one that takes whole days. */ lastDay?: string; allDay?: boolean; /** HH:MM */ starts?: string; /** HH:MM; earlier than the start, it is on the next day. */ ends?: string; /** The time zone the times are in. */ zone?: string; place?: string }

const HOUR = 3_600_000, TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** This computer's time zone, by its name. */
export const zoneHere = (): string => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

/** One per zone: making one is slow, and a list of codes asks for the same one again and again. */
const formats = new Map<string, Intl.DateTimeFormat>();
function formatIn(zone: string): Intl.DateTimeFormat {
  const format = formats.get(zone) ?? new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  formats.set(zone, format);
  return format;
}
/** What the clocks of a zone read at an instant, as the milliseconds that reading would be in UTC. */
function wallIn(zone: string, at: number): number {
  const p = new Map(formatIn(zone).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  const part = (name: Intl.DateTimeFormatPartTypes) => p.get(name) ?? 0;
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour") % 24, part("minute"), part("second"));
}
/** The instant the clocks of a zone read this. A time that clocks skip moves on by as much; of one they show twice it is the first. */
function instantOf(zone: string, wall: number): number {
  // From well before that day to well after it: on most days both are the same.
  const offset = (at: number) => wallIn(zone, at) - at, day = wall - (wall % (24 * HOUR)), before = offset(day - 24 * HOUR), after = offset(day + 48 * HOUR);
  if (before === after) return wall - before;
  return offset(wall - before) !== before && offset(wall - after) === after ? wall - after : wall - before;
}
const wallOf = (day: string, time: string): number => Date.parse(`${day}T${time}:00Z`);
const inUtc = (at: number): string => new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");

/** `fits` says whether a text still goes into a code: a long one goes without the calendar around the event, which phones read as well. */
export function eventText(f: EventFields, escaped: (words: string) => string, fits: (text: string) => boolean): string {
  if (!f.title) throw problem("Enter what the event is called.");
  if (!f.day) throw problem("Choose the day of the event.");
  if (!isDay(f.day)) throw problem("Write the day of the event as year, month and day, like 2027-05-01.");
  const at: string[] = [];
  if (f.allDay) {
    const last = f.lastDay ?? f.day;
    if (!isDay(last)) throw problem("Write the last day as year, month and day, like 2027-05-02.");
    if (last < f.day) throw problem("The last day is before the day it starts.");
    // The end of whole days is the day after the last one, which is not part of it.
    at.push(`DTSTART;VALUE=DATE:${f.day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${addDays(last, 1).replace(/-/g, "")}`);
  } else {
    if (!f.starts) throw problem("Enter when it starts, or choose “All day”.");
    if (!TIME.test(f.starts)) throw problem("Write the start as hours and minutes, like 09:30 or 18:00.");
    if (f.ends && !TIME.test(f.ends)) throw problem("Write the end as hours and minutes, like 11:00 or 20:30.");
    if (f.ends === f.starts) throw problem("It ends when it starts. Change the end, or leave it empty.");
    const zone = canonicalZone(f.zone || zoneHere());
    if (!zone) throw problem("That time zone is not known. Give its name, like Europe/London.");
    at.push(`DTSTART:${inUtc(instantOf(zone, wallOf(f.day, f.starts)))}`);
    if (f.ends) at.push(`DTEND:${inUtc(instantOf(zone, wallOf(f.ends < f.starts ? addDays(f.day, 1) : f.day, f.ends)))}`);
  }
  const event = ["BEGIN:VEVENT", `SUMMARY:${escaped(f.title)}`, ...at, ...(f.place ? [`LOCATION:${escaped(f.place)}`] : []), "END:VEVENT"].join("\r\n");
  const whole = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${event}\r\nEND:VCALENDAR`;
  return fits(whole) ? whole : event;
}

export interface Moment { /** The day it names. */ day: string; /** None for whole days. */ time?: string; at?: number }
/** "20270501T100000Z" on the clocks of a zone, and as an instant; a time that names no zone is taken to be in it. */
export function momentOf(value: string | undefined, named: string | undefined, zone: string): Moment | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(?:00)?(Z)?)?$/.exec(value ?? "");
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isDay(day)) return null;
  if (!m[4]) return { day };
  const time = `${m[4]}:${m[5]}`, from = m[6] ? "UTC" : canonicalZone(named || zone);
  if (!TIME.test(time) || !from) return null;
  const at = instantOf(from, wallOf(day, time)), here = new Date(wallIn(zone, at)).toISOString();
  return { day: here.slice(0, 10), time: here.slice(11, 16), at };
}

/** The days and times of an event as the form has them, or null when the form cannot say the same. */
export function daysOf(starts: { value?: string; zone?: string }, ends: { value?: string; zone?: string }): EventFields | null {
  const zone = canonicalZone(starts.zone ?? "") ?? zoneHere(), from = momentOf(starts.value, starts.zone, zone), to = ends.value ? momentOf(ends.value, ends.zone ?? starts.zone, zone) : undefined;
  if (!from || to === null) return null;
  if (!from.time) {
    if (to?.time) return null;
    const last = to && to.day > from.day ? addDays(to.day, -1) : from.day;
    return { day: from.day, allDay: true, ...(last > from.day ? { lastDay: last } : {}) };
  }
  if (to && (to.at === undefined || from.at === undefined || to.at < from.at || to.at - from.at >= 24 * HOUR)) return null;
  // On a night the clocks change, the same words can stand for another moment.
  const says = (day: string, time?: string): number | undefined => (time ? instantOf(zone, wallOf(day, time)) : undefined);
  if (says(from.day, from.time) !== from.at || (to?.time && says(to.time < from.time ? addDays(from.day, 1) : from.day, to.time) !== to.at)) return null;
  return { day: from.day, starts: from.time, ...(to && to.at !== from.at ? { ends: to.time } : {}), zone };
}

/** "1 May 2027", in the person's order. */
export function sayDay(day: string): string { const [y, m, d] = dayParts(day); return sayDate(d, SHORT_MONTHS[m - 1] ?? padDay(m), y); }
