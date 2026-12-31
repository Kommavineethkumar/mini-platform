// The event form as text fields, and its way back to an event. Pure: the dialog only holds a Draft and shows what
// these functions say. Dates and times are the viewer's local ones, the way the date and time inputs give them.
import { DAY_MINUTES, LIMITS, MINUTE, REPEAT_UNIT, addDays, atMinute, dayFromKey, dayKey, daysBetween, daysTurned, minuteOfDay, shiftSeries, startOfDay, type EventKind, type Person, type Repeat, type ScheduleEvent } from "./model";
import { onMoved, onOf, daysIn, weekdayOf } from "./onDays";
import { readOrigin, type Origin } from "./origin";
import { cleanWhere, splitWhere } from "./where";
import { isWholeDays, lastDayOf } from "./wholeDays";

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
  /** `YYYY-MM-DD`: whole days, from `date` through this one. Left out for an event with hours, which `start` and `end` then say. */
  lastDay?: string | undefined;
  /** Names separated by commas. */
  people: string;
  link: string;
  /** Where it is (where.ts). */
  where?: string | undefined;
  /** How long the person's own way there and back takes, in minutes (travel.ts). Never part of the event: App.tsx keeps it on this device. */
  there?: number | undefined;
  back?: number | undefined;
  notes: string;
  repeat: Repeat;
  /** The weekdays of a weekly event that is on several, as digits (onDays.ts); empty or left out when it is on the day of its date only. */
  on?: string | undefined;
  /** Every how many days, weeks, months or years, as typed. Empty reads as 1. */
  every: string;
  /** `YYYY-MM-DD`, the last day of a series; empty for one that never ends. */
  until: string;
  /** How many times a series happens, as typed; empty for no limit. */
  count: string;
  /** Held as a live session in Mini. Whether it is kept depends on `visibility`: see `eventOf`. */
  live: boolean;
  /** Where the event is kept. Not part of the event itself: the room it lives in is what makes it private. */
  visibility: Visibility;
  /** Where the event came from, when another app sent it. The person can take it out. */
  from?: Origin | undefined;
  /** When this person is reminded of it, as ownRemind.ts writes it ("none", "10,1440"); left out for the usual. Never on the event itself, which others may see. */
  remind?: string | undefined;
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
  const from = readOrigin(e.from), whole = isWholeDays(e), { where, notes } = splitWhere(e);
  return {
    title: e.title, kind: e.kind, date: dateInput(e.start), start: timeInput(e.start), end: timeInput(e.end),
    people: attendeeNames(e.attendees), link: e.link ?? "", ...(where ? { where } : {}), notes,
    repeat: e.repeat ?? "none", every: String(e.every ?? 1), until: e.until ?? "", count: e.count === undefined ? "" : String(e.count), live: e.live === true, visibility,
    lastDay: whole ? dateInput(lastDayOf(e)) : undefined, ...(from ? { from } : {}),
  };
}

/** The draft as whole days, or with hours again: the usual working hour where it had none of its own. */
export const asWhole = (d: Draft, whole: boolean): Draft => (whole ? { ...d, lastDay: d.date }
  : { ...d, lastDay: undefined, ...(d.start === d.end ? { start: "09:00", end: "10:00" } : {}) });

/** Every weekday a draft is on, as digits: that of its date, and the others chosen for a weekly event. Empty for any other. */
export function weekdaysOf(d: Pick<Draft, "repeat" | "date" | "on">): string {
  const day = dayOfInput(d.date);
  return d.repeat !== "weekly" || day === null ? "" : onOf([...daysIn(d.on ?? ""), weekdayOf(day)]);
}

/** The draft with one weekday more or less. Taking out the one its date is on puts the date on the next one chosen; the last one stays. */
export function withWeekday(d: Pick<Draft, "repeat" | "date" | "on">, weekday: number): Pick<Draft, "date" | "on"> {
  const day = dayOfInput(d.date), on = weekdaysOf(d);
  if (day === null || on === String(weekday)) return { date: d.date, on: d.on };
  if (!on.includes(String(weekday))) return { date: d.date, on: onOf([...daysIn(on), weekday]) };
  const left = on.replace(String(weekday), "");
  let first = day;
  while (!left.includes(String(weekdayOf(first)))) first = addDays(first, 1);
  return { date: dateInput(first), on: left.length < 2 ? "" : left };
}

/** The draft on another date: its last day goes along, and its weekday comes in place of the old one. `from` is the date it had, when that is not what the draft says now. */
export function onDate(d: Draft, date: string, from = d.date): Pick<Draft, "date" | "lastDay" | "on"> {
  const [last, was, to] = [d.lastDay === undefined ? null : dayOfInput(d.lastDay), dayOfInput(from), dayOfInput(date)];
  return {
    date, lastDay: last === null || was === null || to === null ? d.lastDay : dateInput(addDays(last, daysBetween(was, to))),
    ...(d.on && was !== null && to !== null ? { on: onMoved(d.on, weekdayOf(was), weekdayOf(to)) } : {}),
  };
}

/** Why the last of the whole days cannot be used, or undefined. */
export function lastDayProblem(d: Pick<Draft, "date" | "lastDay">): string | undefined {
  if (d.lastDay === undefined) return undefined;
  const [first, last] = [dayOfInput(d.date), dayOfInput(d.lastDay)];
  if (last === null) return "Choose the last day.";
  return first !== null && last < first ? "The last day is before the first one." : undefined;
}

/** Why the day a series ends on cannot be used, or undefined. Only a series has one. */
export function untilProblem(d: Pick<Draft, "repeat" | "date" | "until">): string | undefined {
  if (d.repeat === "none" || !d.until) return undefined;
  const [until, first] = [dayOfInput(d.until), dayOfInput(d.date)];
  if (until === null) return "Choose a real day, or leave it empty.";
  return first !== null && until < first ? "The repeat cannot end before the event starts." : undefined;
}

const wholeNumber = (text: string): number => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);
/** Whether a draft's "every" is asked for at all: only a series that can skip days, weeks, months or years has one. */
const hasEvery = (d: Pick<Draft, "repeat">): boolean => REPEAT_UNIT[d.repeat] !== undefined;

/** Why "every N" cannot be used, or undefined. */
export function everyProblem(d: Pick<Draft, "repeat" | "every">): string | undefined {
  if (!hasEvery(d) || !d.every.trim()) return undefined;
  const n = wholeNumber(d.every);
  return n >= 1 && n <= LIMITS.every ? undefined : `Use a whole number from 1 to ${LIMITS.every}.`;
}

/** Why the number of times a series happens cannot be used, or undefined. */
export function countProblem(d: Pick<Draft, "repeat" | "count">): string | undefined {
  if (d.repeat === "none" || !d.count.trim()) return undefined;
  const n = wholeNumber(d.count);
  return n >= 1 && n <= LIMITS.count ? undefined : `Use a whole number from 1 to ${LIMITS.count}, or leave it empty.`;
}

/** An end at or before the start means the event runs past midnight. */
export function endsNextDay(d: Pick<Draft, "start" | "end">): boolean {
  const [a, b] = [minuteOfInput(d.start), minuteOfInput(d.end)];
  return a !== null && b !== null && b <= a;
}

/** The times once the start moves: the end goes along, so the event keeps its length. `was` is the last start that could be read. */
export function startMoved(d: Pick<Draft, "start" | "end">, start: string, was = d.start): Pick<Draft, "start" | "end"> {
  const [before, to, end] = [minuteOfInput(was), minuteOfInput(start), minuteOfInput(d.end)];
  if (before === null || to === null || end === null) return { start, end: d.end };
  const at = (end + to - before + 2 * DAY_MINUTES) % DAY_MINUTES;
  return { start, end: `${two(Math.floor(at / 60))}:${two(at % 60)}` };
}

/** The end of an event that starts then and lasts this many minutes, or null while the start is half typed. Past midnight it is the next day's. */
export function endAfter(start: string, minutes: number): string | null {
  const from = minuteOfInput(start);
  if (from === null) return null;
  const at = (from + minutes) % DAY_MINUTES;
  return `${two(Math.floor(at / 60))}:${two(at % 60)}`;
}

/**
 * The people a comma-separated list names. Someone already known (a teammate here now, a person on another event)
 * keeps their id, also by a first name that only one of them has; a new name gets an id made from the name, so the same name is the
 * same person next time.
 */
export function parsePeople(text: string, known: Person[]): Person[] {
  const byName = new Map<string, Person>(), byFirst = new Map<string, Person | null>(), typed = (p: Person | undefined) => !p || p.id.startsWith("name:");
  for (const p of known) {
    const name = p.name.trim().toLowerCase(), first = name.split(/\s+/)[0] ?? "", had = byFirst.get(first);
    if (typed(byName.get(name))) byName.set(name, p);
    if (!typed(p)) byFirst.set(first, had === undefined || had?.id === p.id ? p : null);
  }
  const out = new Map<string, Person>();
  for (const raw of text.split(",")) {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLowerCase();
    const same = byName.get(key), person = (typed(same) ? byFirst.get(key) : null) ?? same ?? { id: `name:${key}`, name };
    if (!out.has(person.id)) out.set(person.id, person);
  }
  return [...out.values()];
}

/**
 * The event a draft describes, or null when its date or times cannot be read. It is not validated here. `base` is the
 * event being edited: what the form has no field for (the days of a series that were deleted one at a time, and what the time was
 * set aside for) is kept; App.tsx leaves the last one out of a shared schedule.
 * An "Only me" event is never live: nobody else could join it, and the dialog says so.
 */
export function eventOf(d: Draft, host: Person, known: Person[], base?: ScheduleEvent): ScheduleEvent | null {
  const [day, from, to] = [dayOfInput(d.date), minuteOfInput(d.start), minuteOfInput(d.end)];
  // A series happens on one day at a time, so its last day is its first.
  const last = d.lastDay === undefined ? undefined : d.repeat === "none" ? dayOfInput(d.lastDay) : day;
  if (day === null || last === null || (last === undefined ? from === null || to === null : last < day)) return null;
  const start = atMinute(day, last === undefined ? from ?? 0 : 0);
  const end = last !== undefined ? addDays(last, 1) : (to ?? 0) > (from ?? 0) ? atMinute(day, to ?? 0) : atMinute(addDays(day, 1), to ?? 0);
  const [link, place] = [d.link.trim(), (d.where ?? "").trim()];
  // A place that is still in the notes, and was not touched, stays there: an event that nobody changed is saved as it was.
  const was = base && base.where === undefined ? splitWhere(base) : null, untouched = !!was?.where && was.where === place && was.notes.trim() === d.notes.trim();
  const notes = untouched ? base?.notes : d.notes.trim(), where = untouched ? "" : place.length > LIMITS.where ? place : cleanWhere(place);
  const repeating = d.repeat !== "none";
  // What was typed is kept even when it is not a usable number, so the event is refused rather than quietly changed.
  const every = hasEvery(d) && d.every.trim() && d.every.trim() !== "1" ? wholeNumber(d.every) : undefined;
  const count = repeating && d.count.trim() ? wholeNumber(d.count) : undefined;
  // Another time on the same dates can be on the day before or after where the series keeps its clock: the days it names go along.
  const turned = base && repeating && base.repeat === d.repeat && (base.every ?? 1) === (every ?? 1) && startOfDay(base.start) === day && daysTurned(base, base.start, start) !== 0
    ? shiftSeries(base.repeat === "weekdays" ? { ...base, repeat: "daily" } : base, base, { start, end }) : base;
  const skipped = repeating && turned?.skipped?.length ? turned.skipped : undefined;
  const until = !repeating ? "" : base?.until !== undefined && d.until === base.until ? turned?.until ?? "" : d.until.trim();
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
    ...(notes ? { notes } : {}), ...(link ? { link } : {}), ...(where ? { where } : {}),
    ...(repeating ? { repeat: d.repeat } : {}), ...(every !== undefined ? { every } : {}), ...(until ? { until } : {}), ...(count !== undefined ? { count } : {}), ...(skipped ? { skipped } : {}), ...(repeating && base?.zone ? { zone: base.zone } : {}),
    ...(d.live && d.visibility !== "me" ? { live: true } : {}), ...(base?.about ? { about: base.about } : {}), ...(base?.plan !== undefined ? { plan: base.plan } : {}),
    ...(d.from ? { from: d.from } : {}),
  };
}

/** Where a new event starts on a day that is not today: the clock of the moment says nothing about that day. */
export const DAY_OPENS = 9 * 60;
/** The latest an event of an hour starts on its own day. */
export const LAST_START = DAY_MINUTES - 60;
/** The next hour or half hour of the clock, in minutes after midnight. */
export const nextHalfHour = (now: number): number => Math.ceil((minuteOfDay(now) + 1) / 30) * 30;

/** A new event's draft: today at the next half-hour time, another day at 9, or an exact span drawn on the grid. */
export function newDraft(now: number, span?: { start: number; end: number }, visibility: Visibility = "everyone", day = startOfDay(now)): Draft {
  const next = day === startOfDay(now) ? Math.min(LAST_START, nextHalfHour(now)) : DAY_OPENS;
  const start = span?.start ?? atMinute(day, next);
  const end = span?.end ?? start + 60 * MINUTE;
  return { title: "", kind: "meeting", date: dateInput(start), start: timeInput(start), end: timeInput(end), lastDay: undefined, people: "", link: "", notes: "", repeat: "none", every: "1", until: "", count: "", live: false, visibility };
}
