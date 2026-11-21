// The event form as text fields, and its way back to an event. Pure: the dialog only holds a Draft and shows what
// these functions say. Dates and times are the viewer's local ones, the way the date and time inputs give them.
import { DAY_MINUTES, MINUTE, addDays, atMinute, minuteOfDay, startOfDay, type EventKind, type Person, type ScheduleEvent } from "./model";

export interface Draft {
  title: string;
  kind: EventKind;
  /** `YYYY-MM-DD`, the day the event starts. */
  date: string;
  /** `HH:MM`, 24-hour, as `<input type="time">` gives it. */
  start: string;
  end: string;
  /** Names separated by commas. */
  people: string;
  link: string;
  notes: string;
}

const two = (n: number) => String(n).padStart(2, "0");

export function dateInput(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function timeInput(ts: number): string {
  const m = minuteOfDay(ts);
  return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
}

/** Start of the local day a date input names, or null when it does not name a real day. */
export function dayOfInput(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(y, mo - 1, d);
  // `new Date(2024, 1, 31)` rolls over to March: a day that does not exist is not a day.
  return at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === d ? at.getTime() : null;
}

/** Minutes after midnight a time input names, or null. */
export function minuteOfInput(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/**
 * The draft of an event. The form holds one end time, so an event longer than a day (which only another client
 * could have written) is shown ending at the same clock time and would be shortened to under a day on save.
 */
export function draftOf(e: ScheduleEvent): Draft {
  return {
    title: e.title, kind: e.kind, date: dateInput(e.start), start: timeInput(e.start), end: timeInput(e.end),
    people: e.attendees.map((p) => p.name).join(", "), link: e.link ?? "", notes: e.notes ?? "",
  };
}

/** An end at or before the start means the event runs past midnight. */
export function endsNextDay(d: Pick<Draft, "start" | "end">): boolean {
  const [a, b] = [minuteOfInput(d.start), minuteOfInput(d.end)];
  return a !== null && b !== null && b <= a;
}

/**
 * The people a comma-separated list names. Someone already known (a teammate here now, a person on another event)
 * keeps their id; a new name gets an id made from the name, so the same name is the same person next time.
 */
export function parsePeople(text: string, known: Person[]): Person[] {
  const byName = new Map(known.map((p) => [p.name.trim().toLowerCase(), p]));
  const out = new Map<string, Person>();
  for (const raw of text.split(",")) {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLowerCase();
    const person = byName.get(key) ?? { id: `name:${key}`, name };
    if (!out.has(person.id)) out.set(person.id, person);
  }
  return [...out.values()];
}

/** The event a draft describes, or null when its date or times cannot be read. It is not validated here. */
export function eventOf(d: Draft, host: Person, known: Person[]): ScheduleEvent | null {
  const [day, from, to] = [dayOfInput(d.date), minuteOfInput(d.start), minuteOfInput(d.end)];
  if (day === null || from === null || to === null) return null;
  const start = atMinute(day, from);
  const end = to > from ? atMinute(day, to) : atMinute(addDays(day, 1), to);
  const [link, notes] = [d.link.trim(), d.notes.trim()];
  return {
    title: d.title.trim(), kind: d.kind, start, end, host,
    attendees: parsePeople(d.people, known).filter((p) => p.id !== host.id),
    ...(notes ? { notes } : {}), ...(link ? { link } : {}),
  };
}

/** A new event's draft: an hour from the next half hour, or the span that was dragged out on the grid. */
export function newDraft(now: number, span?: { start: number; end: number }): Draft {
  const day = startOfDay(now);
  const next = Math.min(DAY_MINUTES - 60, Math.ceil((minuteOfDay(now) + 1) / 30) * 30);
  const start = span?.start ?? atMinute(day, next);
  const end = span?.end ?? start + 60 * MINUTE;
  return { title: "", kind: "meeting", date: dateInput(start), start: timeInput(start), end: timeInput(end), people: "", link: "", notes: "" };
}
