// The event form as text fields, and its way back to an event. Pure: the dialog only holds a Draft and shows what
// these functions say. Dates and times are the viewer's local ones, the way the date and time inputs give them.
import { DAY_MINUTES, MINUTE, addDays, atMinute, dayFromKey, dayKey, minuteOfDay, startOfDay, type EventKind, type Person, type Repeat, type ScheduleEvent } from "./model";

/** Who can see an event. "me" is the personal room: it never leaves this device. */
export type Visibility = "everyone" | "me";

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
  repeat: Repeat;
  /** `YYYY-MM-DD`, the last day of a series; empty for one that never ends. */
  until: string;
  /** Held as a live session in Mini. Whether it is kept depends on `visibility`: see `eventOf`. */
  live: boolean;
  /** Where the event is kept. Not part of the event itself: the room it lives in is what makes it private. */
  visibility: Visibility;
}

const two = (n: number) => String(n).padStart(2, "0");

export const dateInput = dayKey;

export function timeInput(ts: number): string {
  const m = minuteOfDay(ts);
  return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
}

/** Start of the local day a date input names, or null when it does not name a real day. */
export const dayOfInput = dayFromKey;

/** Minutes after midnight a time input names, or null. */
export function minuteOfInput(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h < 24 && min < 60 ? h * 60 + min : null;
}

const attendeeNames = (people: Person[]) => people.map((p) => p.name).join(", ");

/**
 * The draft of an event. The form holds one end time, so an event longer than a day (which only another client
 * could have written) is shown ending at the same clock time and would be shortened to under a day on save.
 */
export function draftOf(e: ScheduleEvent, visibility: Visibility = "everyone"): Draft {
  return {
    title: e.title, kind: e.kind, date: dateInput(e.start), start: timeInput(e.start), end: timeInput(e.end),
    people: attendeeNames(e.attendees), link: e.link ?? "", notes: e.notes ?? "",
    repeat: e.repeat ?? "none", until: e.until ?? "", live: e.live === true, visibility,
  };
}

/** Why the day a series ends on cannot be used, or undefined. Only a series has one. */
export function untilProblem(d: Pick<Draft, "repeat" | "date" | "until">): string | undefined {
  if (d.repeat === "none" || !d.until) return undefined;
  const [until, first] = [dayOfInput(d.until), dayOfInput(d.date)];
  if (until === null) return "Choose a real day, or leave it empty.";
  return first !== null && until < first ? "The repeat cannot end before the event starts." : undefined;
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

/**
 * The event a draft describes, or null when its date or times cannot be read. It is not validated here. `base` is the
 * event being edited: what the form has no field for (the days of a series that were deleted one at a time) is kept.
 * An "Only me" event is never live: nobody else could join it, and the dialog says so.
 */
export function eventOf(d: Draft, host: Person, known: Person[], base?: ScheduleEvent): ScheduleEvent | null {
  const [day, from, to] = [dayOfInput(d.date), minuteOfInput(d.start), minuteOfInput(d.end)];
  if (day === null || from === null || to === null) return null;
  const start = atMinute(day, from);
  const end = to > from ? atMinute(day, to) : atMinute(addDays(day, 1), to);
  const [link, notes] = [d.link.trim(), d.notes.trim()];
  const repeating = d.repeat !== "none";
  const until = repeating ? d.until.trim() : "";
  const skipped = repeating && base?.skipped?.length ? base.skipped : undefined;
  // The displayed names are not identities: names can collide or contain a comma.
  // Keep the stored people when only appending to their exact displayed list.
  const originalPeople = base && attendeeNames(base.attendees);
  let attendees: Person[];
  if (base && d.people === originalPeople) attendees = base.attendees;
  else if (base && originalPeople && d.people.startsWith(`${originalPeople},`)) {
    const added = parsePeople(d.people.slice(originalPeople.length + 1), [...known, ...base.attendees]);
    attendees = [...base.attendees, ...added.filter(p => !base.attendees.some(person => person.id === p.id))];
  } else attendees = parsePeople(d.people, known);
  return {
    title: d.title.trim(), kind: d.kind, start, end, host,
    attendees: attendees.filter((p) => p.id !== host.id),
    ...(notes ? { notes } : {}), ...(link ? { link } : {}),
    ...(repeating ? { repeat: d.repeat } : {}), ...(until ? { until } : {}), ...(skipped ? { skipped } : {}),
    ...(d.live && d.visibility !== "me" ? { live: true } : {}),
  };
}

/** A new event's draft: an hour from the next half hour, or the span that was dragged out on the grid. */
export function newDraft(now: number, span?: { start: number; end: number }, visibility: Visibility = "everyone"): Draft {
  const day = startOfDay(now);
  const next = Math.min(DAY_MINUTES - 60, Math.ceil((minuteOfDay(now) + 1) / 30) * 30);
  const start = span?.start ?? atMinute(day, next);
  const end = span?.end ?? start + 60 * MINUTE;
  return { title: "", kind: "meeting", date: dateInput(start), start: timeInput(start), end: timeInput(end), people: "", link: "", notes: "", repeat: "none", until: "", live: false, visibility };
}
