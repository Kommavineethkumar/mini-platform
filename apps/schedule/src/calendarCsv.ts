// A calendar as a CSV table: what Outlook exports, and the one Google Calendar takes in. The first row names the columns
// (Subject, Start Date, Start Time, End Date, End Time, All day event, Description, Location, and the people). Read by those
// names, never by place; written from memory of both tools' files. A row is one event: Outlook writes each time of a repeating
// event as its own row. Pure.
import { readTable } from "@mini/bring/csv";
import { ICS_LIMITS, hash16, type IcsRead } from "./ics";
import { cleanWhere } from "./where";
import { LIMITS, addDays, eventProblem, isJoinLink, startOfDay, type Person, type ScheduleEvent } from "./model";

export interface CalendarCsv {
  read: IcsRead;
  /** Set when 03/04/2026 can be 3 April or 4 March and nothing in the file says which: one such date, and how it was read. */
  unsure?: { text: string; day: number };
  dayFirst: boolean;
}

type Parts = [number, number, number];
const partsOf = (cell: string): { parts: Parts; yearFirst: boolean; dots: boolean } | null => {
  const m = /^(\d{1,4})([/.-])(\d{1,2})\2(\d{1,4})$/.exec(cell.trim());
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[3]), Number(m[4])];
  return { parts: [a, b, c], yearFirst: (m[1] ?? "").length === 4, dots: m[2] === "." };
};
const realDay = (y: number, mo: number, d: number): number | null => {
  // Two digits: 99 has been.
  const year = y < 100 ? (y >= 70 ? 1900 : 2000) + y : y;
  const date = new Date(year, mo - 1, d);
  return date.getFullYear() === year && date.getMonth() === mo - 1 && date.getDate() === d ? date.getTime() : null;
};
const dayOf = (cell: string, dayFirst: boolean): number | null => {
  const p = partsOf(cell);
  if (!p) return null;
  const [a, b, c] = p.parts;
  return p.yearFirst ? realDay(a, b, c) : dayFirst ? realDay(c, b, a) : realDay(c, a, b);
};

/** "9:00:00 AM", "14:30", "2.30 pm" as minutes of the day; null when it is not a time. */
export function minutesOf(cell: string): number | null {
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*(?:([ap])\.?\s*m\.?)?$/i.exec(cell.replace(/[\u00a0\u202f]/g, " ").trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]), half = m[3]?.toLowerCase();
  if (half ? h < 1 || h > 12 : h > 23) return null;
  if (half) h = (h % 12) + (half === "p" ? 12 : 0);
  return min > 59 ? null : h * 60 + min;
}
/** A clock time on a day, by the calendar, so a day the clocks change keeps it. */
const atClock = (day: number, minutes: number): number => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes).getTime(); };

const YES = /^(true|yes|1|on|x)$/i;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const people = (cell: string): Person[] => cell.split(";").map(oneLine).filter(Boolean).map((name) => ({ id: `name:${name.toLowerCase()}`, name }));

/** Whether the first row looks like a calendar's: it has a title and a start date. */
export const isCalendarCsv = (text: string): boolean => {
  const t = readTable(text.slice(0, 20_000));
  return t.find("Subject", "Title", "Summary") >= 0 && t.find("Start Date") >= 0;
};

export function parseCalendarCsv(text: string, o: { host: Person; dayFirst?: boolean }): CalendarCsv | { problem: string } {
  if (text.length > ICS_LIMITS.bytes) return { problem: `This file is too large to import. The limit is ${ICS_LIMITS.bytes / (1024 * 1024)} MB.` };
  const table = readTable(text);
  const at = {
    title: table.find("Subject", "Title", "Summary"), startDate: table.find("Start Date"), startTime: table.find("Start Time"), endDate: table.find("End Date"), endTime: table.find("End Time"),
    allDay: table.find("All day event", "All Day"), notes: table.find("Description", "Notes"), place: table.find("Location"), must: table.find("Required Attendees"), may: table.find("Optional Attendees"),
  };
  if (at.title < 0 || at.startDate < 0) return { problem: "This is not a calendar. Schedule needs a file with columns for Subject and Start Date." };
  const cell = (cells: string[], where: number): string => (where < 0 ? "" : cells[where] ?? "").trim();

  // The file itself often settles the order of day and month: no month is over 12.
  let first12 = false, second12 = false, dots = false, sample = "";
  for (const { cells } of table.rows) for (const text of [cell(cells, at.startDate), cell(cells, at.endDate)]) {
    const p = partsOf(text);
    if (!p || p.yearFirst) continue;
    if (p.parts[0] > 12) first12 = true;
    if (p.parts[1] > 12) second12 = true;
    if (p.dots) dots = true;
    if (!sample && p.parts[0] !== p.parts[1]) sample = text;
  }
  const open = !!sample && !first12 && !second12 && !dots;
  const dayFirst = open ? o.dayFirst ?? false : first12 || dots;

  const read: IcsRead = { events: [], skipped: [], shortened: 0 };
  const seen = new Set<string>();
  for (const { cells } of table.rows) {
    let title = oneLine(cell(cells, at.title)) || "Untitled event";
    const skip = (reason: string): void => { read.skipped.push({ title: title.slice(0, LIMITS.title), reason }); };
    if (read.events.length >= ICS_LIMITS.events) { skip(`The file has more than ${ICS_LIMITS.events} events. Import the rest from a smaller file.`); continue; }
    const from = dayOf(cell(cells, at.startDate), dayFirst);
    if (from === null) { skip("Its start time cannot be read."); continue; }
    const to = cell(cells, at.endDate) ? dayOf(cell(cells, at.endDate), dayFirst) : from;
    if (to === null) { skip("Its end time cannot be read."); continue; }
    const startsAt = cell(cells, at.startTime), endsAt = cell(cells, at.endTime);
    const allDay = YES.test(cell(cells, at.allDay)) || !startsAt;
    let start = from, end: number;
    if (allDay) {
      // Outlook ends a whole day at midnight of the next one; Google names the last day itself and gives no time.
      end = endsAt && minutesOf(endsAt) === 0 && to > from ? to : addDays(to, 1);
    } else {
      const s = minutesOf(startsAt), e = endsAt ? minutesOf(endsAt) : null;
      if (s === null) { skip("Its start time cannot be read."); continue; }
      if (endsAt && e === null) { skip("Its end time cannot be read."); continue; }
      start = atClock(from, s);
      end = e === null ? start + 3_600_000 : atClock(to, e);
    }
    let shortened = title.length > LIMITS.title;
    title = title.slice(0, LIMITS.title);
    const place = oneLine(cell(cells, at.place)), link = isJoinLink(place) ? place : undefined;
    const where = link ? "" : cleanWhere(place);
    // A place that is longer than its field is whole in the notes.
    let notes = [where.length < place.length && !link ? place : "", cell(cells, at.notes).replace(/\r\n?/g, "\n")].filter(Boolean).join("\n");
    if (notes.length > LIMITS.notes) { notes = notes.slice(0, LIMITS.notes); shortened = true; }
    const guests = new Map([...people(cell(cells, at.must)), ...people(cell(cells, at.may))].map((p) => [p.id, p]));
    const value: ScheduleEvent = {
      title, kind: "meeting", start, end, host: o.host, attendees: [...guests.values()].filter((p) => p.id !== o.host.id && p.name !== o.host.name).slice(0, LIMITS.attendees),
      ...(notes ? { notes } : {}), ...(link ? { link } : {}), ...(where ? { where } : {}),
    };
    const problem = eventProblem(value);
    if (problem) { skip(problem); continue; }
    // No id in the file: the same row read again is the same event.
    const id = `csv-${hash16(`${title}|${start}|${end}|${place}`)}`;
    if (seen.has(id)) { skip("The file lists it more than once."); continue; }
    seen.add(id);
    read.events.push({ id, value });
    if (shortened) read.shortened++;
  }
  if (table.unclosedAt !== undefined) read.skipped.push({ title: "The rest of the file", reason: `It could not be read from line ${table.unclosedAt} on, because a quote there never closes.` });
  const shown = open ? dayOf(sample, dayFirst) : null;
  return { read, dayFirst, ...(shown === null ? {} : { unsure: { text: sample, day: startOfDay(shown) } }) };
}
