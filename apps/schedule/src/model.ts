// Schedule model. An event is the value of one entry in the collab room "schedule", so a team workspace or project
// shares its events and a personal workspace keeps them on this device. Everything here is pure: the week grid, the
// "up next" strip and the worker all draw from these functions.
//
// Times are epoch milliseconds. Day and week boundaries are taken in the viewer's local time and built from calendar
// fields (never by adding 24 hours), so a daylight-saving day still starts and ends at midnight.

import type { Origin } from "./origin";
import { instantOf, knowsZone, wallIn } from "./zoneTime";

export const SCHEDULE_ROOM = "schedule";
/** "Only me" events: a second room opened with personal scope, so what is in it never leaves this device. A person can let others see when they are busy: the times alone, in a room of their own (busy.ts). */
export const PRIVATE_ROOM = "schedule-private";

/** What people are meeting to do. A live session in Mini is any of these while it is running. */
export const KINDS = ["meeting", "brainstorm", "build", "review"] as const;
export type EventKind = (typeof KINDS)[number];

/** How a series repeats. An event stored without `repeat` (written before series existed) is a single event. */
export const REPEATS = ["none", "daily", "weekdays", "weekly", "monthly", "yearly"] as const;
export type Repeat = (typeof REPEATS)[number];
export const REPEAT_LABEL: Record<Repeat, string> = { none: "Does not repeat", daily: "Every day", weekdays: "Every weekday", weekly: "Every week", monthly: "Every month", yearly: "Every year" };
/** What "every 2 …" counts in, for the repeats that can skip: a weekday series cannot. */
export const REPEAT_UNIT: Partial<Record<Repeat, string>> = { daily: "day", weekly: "week", monthly: "month", yearly: "year" };

export const KIND_ICON: Record<EventKind, string> = { meeting: "users", brainstorm: "zap", build: "code", review: "eye" };
export const KIND_LABEL: Record<EventKind, string> = { meeting: "Meeting", brainstorm: "Brainstorm", build: "Build session", review: "Review" };

export interface Person { id: string; name: string }

export interface ScheduleEvent {
  title: string;
  kind: EventKind;
  /** `end` is exclusive and always after `start`. For a series these are its first occurrence. */
  start: number;
  end: number;
  host: Person;
  attendees: Person[];
  notes?: string;
  /** An https link to join somewhere outside Mini. */
  link?: string;
  /** Where it is, in the person's own words: a room or an address (where.ts). How long the way there takes is never here (travel.ts). The
   *  form of a version from before it writes an event without it, so on a shared schedule it stands on the host too (`onHost`, daysHere.ts). */
  where?: string;
  /**
   * Absent means "none". A monthly series falls on the day of the month it starts on, or on the last day of a month
   * that is too short for it (the 31st becomes 30 April, 28 or 29 February). A yearly one keeps its month and day the
   * same way, so 29 February becomes 28 February in other years.
   */
  repeat?: Repeat;
  /**
   * The time zone (an IANA name) whose clock a series keeps: 10:00 in Kolkata stays 10:00 there, and is the same instant for
   * everyone, whoever's clocks change. `until` and `skipped` are days of that zone too. Absent, as in a series from before this and in
   * one for this person alone: the clock of whoever reads it. Read with `clockZone`, so a zone nobody here knows is as good as none.
   */
  zone?: string;
  /** Every how many days, weeks, months or years; absent means 1 (how series were stored before this existed). */
  every?: number;
  /** How many times the series happens, counted from the first and including days deleted one at a time. */
  count?: number;
  /**
   * The last day a series may occur on, as `YYYY-MM-DD`. Days are kept as calendar days, not instants: those of `zone`,
   * and without one "until the 12th" means the 12th for whoever reads it.
   */
  until?: string;
  /** Days (`YYYY-MM-DD`) of a series that were deleted one at a time. */
  skipped?: string[];
  /** Held as a live session inside Mini (never set on an "Only me" event: nobody else could join). */
  live?: boolean;
  /**
   * What this time was set aside for, in another app. Kept only on events this person alone sees: it is taken off when an
   * event moves to a shared schedule, and never read from one. A version from before it leaves it as it is.
   */
  about?: EventAbout;
  /**
   * The start a day plan gave this time (dayPlan.ts). Only on events this person alone sees, and taken off with `about`. While `start`
   * is still the same, Mini chose it; another `start` means that the person moved it. A version from before it leaves it as it is.
   */
  plan?: number;
  /** Where it was made from, when another app sent it here ("From Notes: Launch plan"), on an event only this person sees (origin.ts).
   *  On a shared one it is there only as `sharedOrigin` allows: a shape on this place's own Canvas board, which everyone can open.
   *  Never refused for what it holds: it is read with `readOrigin` wherever it is shown, and an event without it is as before. */
  from?: Origin;
}

/**
 * The thing in another app an event sets time aside for: the app's id, that app's own id for the task, and its title when it was
 * planned. A to-do in Notes has no id of its own that lasts (its line moves), so there `task` is the note and `title` the to-do's
 * words. `also`: more things of the same app that share the time. Read it with `thingsOf` (about.ts), which leaves out what is not
 * one: a mistake in it, or a newer version's idea of it, never makes the event unreadable. Versions from before it keep it as it is.
 * `day`: for a date that another app offers, the day it was on (`YYYY-MM-DD`), read and checked in dateTime.ts alone.
 * `project`: the project of the Board a task is on, "" for the workspace's own board; not kept by older blocks. Read with `taskPlace` (about.ts).
 */
export interface EventAbout { app: string; task: string; title: string; project?: string; also?: { task: string; title: string }[]; day?: string }

export interface Span { start: number; end: number }
export interface Entry<T> { id: string; value: T }

export const MINUTE = 60_000;
export const DAY_MINUTES = 1440;
export const LIMITS = { title: 120, notes: 2000, link: 2048, where: 200, attendees: 64, minMinutes: 5, maxDays: 14, skipped: 400, every: 99, count: 999 } as const;

// ------------------------------------------------------------------ validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const wholeUpTo = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= max;
const isPerson = (x: unknown): x is Person => isRecord(x) && typeof x.id === "string" && x.id.length > 0 && typeof x.name === "string";

export function isJoinLink(x: unknown): x is string {
  if (typeof x !== "string" || x.length > LIMITS.link) return false;
  // Mini's workers have no URL. Without this an event with a link counted as damaged there, and was missing from every list, widget
  // and reminder.
  if (typeof URL === "undefined") return /^https:\/\/(?:[^\s/?#\\@]*@)?[\p{L}\p{N}[][^\s/?#\\@]*(?:[/?#]\S*)?$/iu.test(x);
  try { return new URL(x).protocol === "https:"; } catch { return false; }
}

const APP_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;
const ABOUT_ID_MAX = 200;
/** Whether a value says what an event is for: an app's id, an id of that app on one line, and a short title. */
export function isAbout(x: unknown): x is EventAbout {
  return isRecord(x) && typeof x.app === "string" && x.app.length <= 100 && APP_ID.test(x.app)
    && typeof x.task === "string" && x.task.length > 0 && x.task.length <= ABOUT_ID_MAX && !/[\p{Cc}\s]/u.test(x.task)
    && typeof x.title === "string" && x.title.trim().length > 0 && x.title.length <= LIMITS.title;
}

/** The event as a shared schedule may hold it: without what the person set the time aside for. */
export function withoutAbout(e: ScheduleEvent): ScheduleEvent {
  if (e.about === undefined && e.plan === undefined) return e;
  const { about: _about, plan: _plan, ...rest } = e;
  return rest;
}

/** Why a value cannot be stored as an event, in words for the person; null when it can. */
export function eventProblem(value: unknown): string | null {
  if (!isRecord(value)) return "An event must be an object.";
  const { title, kind, start, end, host, attendees, notes, link, where, repeat, every, count, until, skipped, live, about, zone } = value;
  if (typeof title !== "string" || !title.trim()) return "Give the event a title.";
  if (title.length > LIMITS.title) return `Keep the title under ${LIMITS.title} characters.`;
  if (typeof kind !== "string" || !(KINDS as readonly string[]).includes(kind)) return "Choose what kind of event this is.";
  if (typeof start !== "number" || typeof end !== "number" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return "An event needs a start and an end time.";
  if (end - start < LIMITS.minMinutes * MINUTE) return `An event lasts at least ${LIMITS.minMinutes} minutes.`;
  if (end - start > LIMITS.maxDays * DAY_MINUTES * MINUTE) return `An event lasts at most ${LIMITS.maxDays} days.`;
  if (!isPerson(host)) return "An event needs a host.";
  if (!Array.isArray(attendees) || !attendees.every(isPerson)) return "The list of people is not valid.";
  if (attendees.length > LIMITS.attendees) return `Invite at most ${LIMITS.attendees} people.`;
  if (notes !== undefined && (typeof notes !== "string" || notes.length > LIMITS.notes)) return `Keep the notes under ${LIMITS.notes} characters.`;
  if (link !== undefined && !isJoinLink(link)) return "The join link must start with https://.";
  if (where !== undefined && (typeof where !== "string" || where.length > LIMITS.where)) return `Keep the place under ${LIMITS.where} characters.`;
  if (repeat !== undefined && !(REPEATS as readonly unknown[]).includes(repeat)) return "Choose how the event repeats.";
  if (every !== undefined && !wholeUpTo(every, LIMITS.every)) return `Repeat every 1 to ${LIMITS.every}.`;
  if (count !== undefined && !wholeUpTo(count, LIMITS.count)) return `Stop after 1 to ${LIMITS.count} times.`;
  if (until !== undefined && (typeof until !== "string" || dayFromKey(until) === null)) return "The day the repeat ends is not a real day.";
  if (skipped !== undefined && (!Array.isArray(skipped) || !skipped.every((d) => typeof d === "string" && dayFromKey(d) !== null))) return "The list of skipped days is not valid.";
  if (Array.isArray(skipped) && skipped.length > LIMITS.skipped) return `At most ${LIMITS.skipped} days can be skipped. Delete the whole series instead.`;
  if (live !== undefined && typeof live !== "boolean") return "Live must be on or off.";
  if (about !== undefined && !isAbout(about)) return "What this event is for is not valid.";
  // Saved in an older Schedule, it says its zone on its host alone (daysHere.ts): it is right when it is on that clock.
  const onHost = (host as Person & { zone?: unknown }).zone;
  if (repeat !== undefined && repeat !== "none" && !(zone === undefined && knowsZone(onHost) && eventProblem({ ...value, zone: onHost }) === null)) {
    // Occurrences of one series must not overlap each other, and "weekdays" has no meaning for a Saturday.
    // "A day" is to the same clock time on the next calendar day: 25 hours when clocks go back, 23 when they go forward.
    // All of it on the clock the series keeps: Monday morning in Sydney is still Sunday in New York, and is a weekday there too.
    const zoned = { start, end, zone } as Pick<ScheduleEvent, "start" | "end" | "zone">, first = dayOn(zoned, start);
    if (end > atClock(zoned, addDays(first, 1), minuteOn(zoned, start)) + (start % MINUTE)) return "A repeating event has to be shorter than a day.";
    if (repeat === "weekdays" && isWeekend(first)) return "A weekday event has to start on a weekday.";
    if (repeat === "weekdays" && every !== undefined && every !== 1) return "A weekday event repeats every week. Choose Every week to skip weeks.";
    if (typeof until === "string" && dayFromKey(until)! < first) return "The repeat ends before the event starts.";
  }
  return null;
}

/** The room's `validate` option: refuses a local or remote value that is not an event. */
export const validEvent = (_id: string, value: unknown): string | null => eventProblem(value);

// ------------------------------------------------------------------ days and weeks

/** 0 starts the week on Sunday, 1 on Monday. */
export type WeekStart = 0 | 1;

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function addDays(dayStart: number, n: number): number {
  const d = new Date(dayStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export function startOfWeek(ts: number, weekStart: WeekStart = 1): number {
  const d = new Date(ts);
  const back = (d.getDay() - weekStart + 7) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

/** The midnights of the week holding `ts`. `count` is 5 for a work week. */
export function weekDays(ts: number, weekStart: WeekStart = 1, count = 7): number[] {
  const first = startOfWeek(ts, weekStart);
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

export function startOfMonth(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** The first day of the month `n` months from the one holding `ts`. */
export function addMonths(ts: number, n: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
}

/** The whole weeks that cover the month holding `ts`: four to six rows of seven midnights, with the days of the months either side. */
export function monthWeeks(ts: number, weekStart: WeekStart = 1): number[][] {
  const next = addMonths(ts, 1);
  const weeks: number[][] = [];
  for (let first = startOfWeek(startOfMonth(ts), weekStart); first < next; first = addDays(first, 7)) weeks.push(weekDays(first, weekStart));
  return weeks;
}

export function minuteOfDay(ts: number): number {
  const d = new Date(ts);
  return d.getHours() * 60 + d.getMinutes();
}

/** The instant `minute` minutes of clock time into a day; 1440 is the next midnight. */
export function atMinute(dayStart: number, minute: number): number {
  const d = new Date(dayStart);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime();
}

/** The part of an event that falls on one day, in minutes of that day; null when none does. */
export function spanInDay(e: Span, dayStart: number): { from: number; to: number } | null {
  const next = addDays(dayStart, 1);
  if (e.end <= dayStart || e.start >= next) return null;
  const from = e.start <= dayStart ? 0 : minuteOfDay(e.start);
  const to = e.end >= next ? DAY_MINUTES : minuteOfDay(e.end);
  // When clocks go back an hour repeats, and an end can read earlier than its start.
  return { from, to: Math.max(to, from + 1) };
}

const DAY_MS = DAY_MINUTES * MINUTE;
const two = (n: number) => String(n).padStart(2, "0");

/** The local calendar day of an instant as `YYYY-MM-DD`: how `until` and `skipped` name days. */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Start of the local day a `YYYY-MM-DD` names, or null when it is not a real day (`2024-02-31` is not February 31st). */
export function dayFromKey(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(y, mo - 1, d);
  return at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === d ? at.getTime() : null;
}

/** Whole calendar days from the day of `a` to the day of `b`. A daylight-saving day is 23 or 25 hours long: round, never divide exactly. */
export function daysBetween(a: number, b: number): number {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS);
}

export function isWeekend(ts: number): boolean {
  const dow = new Date(ts).getDay();
  return dow === 0 || dow === 6;
}

// ------------------------------------------------------------------ the clock of a series
//
// A calendar day is written as the start of that day here, also when it is a day of another zone: "the 5th in Kolkata" is midnight of
// the 5th on this device. So days can be counted and named the same way for every series; `atClock` makes the instant of one.

/** The zone whose clock a series keeps, or null for the clock of this device. */
export const clockZone = (e: Pick<ScheduleEvent, "zone">): string | null => (e.zone !== undefined && knowsZone(e.zone) ? e.zone : null);

/** The calendar day an instant is on where the series keeps its clock. */
export function dayOn(e: Pick<ScheduleEvent, "zone">, ts: number): number {
  const zone = clockZone(e);
  if (zone === null) return startOfDay(ts);
  const d = new Date(wallIn(zone, ts));
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
}

/** That day as `YYYY-MM-DD`: the name of one time of a series, the same for everyone. */
export const dayKeyOn = (e: Pick<ScheduleEvent, "zone">, ts: number): string => dayKey(dayOn(e, ts));

/** The minute of the day an instant is at on the clock of the series. */
export function minuteOn(e: Pick<ScheduleEvent, "zone">, ts: number): number {
  const zone = clockZone(e);
  if (zone === null) return minuteOfDay(ts);
  const d = new Date(wallIn(zone, ts));
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** The instant the clock of the series reads `minute` minutes into a calendar day. */
export function atClock(e: Pick<ScheduleEvent, "zone">, day: number, minute: number): number {
  const zone = clockZone(e);
  if (zone === null) return atMinute(day, minute);
  const d = new Date(day);
  return instantOf(zone, Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute));
}

/**
 * How many days the calendar of a series goes on from `a` to `b` beyond those that go by here: 1 PM to 2 PM in New York is the same day
 * there, and the next one for a series that keeps the clock of Kolkata. The days it names (`until`, `skipped`) go along by as many.
 */
export const daysTurned = (e: Pick<ScheduleEvent, "zone">, a: number, b: number): number =>
  clockZone(e) === null ? 0 : daysBetween(dayOn(e, a), dayOn(e, b)) - daysBetween(a, b);

/** The start and the end of the time of a series that falls on a calendar day of its own. */
export const timeOn = (e: ScheduleEvent, day: number): Span =>
  lasting(e, atClock(e, day, minuteOn(e, e.start)), atClock(e, addDays(day, daysBetween(dayOn(e, e.start), dayOn(e, e.end))), minuteOn(e, e.end)));

/** Clocks that go forward over the start of a short event put it at its end, or after it: that day it is as long as its first time. */
const lasting = (e: Span, start: number, end: number): Span => ({ start, end: end > start ? end : start + (e.end - e.start) });

// ------------------------------------------------------------------ series

/** A stored event with what the app knows about where it lives. */
export interface Stored { id: string; value: ScheduleEvent; /** Kept in the personal room, never shared. */ private: boolean; /** The room it lives in does not let this person change it. */ readOnly: boolean }

/** One time an event happens. A single event has exactly one; a series has one per day it occurs on. */
export interface Occurrence extends Entry<ScheduleEvent> {
  /** The stored event it belongs to. `id` is unique per occurrence (and per room); this is the id in the room. */
  eventId: string;
  /** The day it starts on, `YYYY-MM-DD`: here, or where its series keeps its clock (`zone`). It names this time of the series. */
  day: string;
  repeating: boolean;
  private: boolean;
  readOnly: boolean;
}

const daysInMonth = (year: number, month: number): number => new Date(year, month + 1, 0).getDate();
/** The day of a month a series started on the `dom`th falls on: that day, or the month's last when it is shorter. */
const dayInMonth = (year: number, month: number, dom: number): number => new Date(year, month, Math.min(dom, daysInMonth(year, month))).getTime();
const everyOf = (e: ScheduleEvent): number => e.every ?? 1;

/** Start of the day of the `k`th time (from 0) a series happens, before `until`, `count` and deleted days are applied. */
export function nthDay(e: ScheduleEvent, k: number): number {
  const first = dayOn(e, e.start);
  const n = everyOf(e);
  const f = new Date(first);
  switch (e.repeat) {
    case "daily": return addDays(first, k * n);
    case "weekly": return addDays(first, k * n * 7);
    case "weekdays": {
      let d = addDays(first, Math.floor(k / 5) * 7);
      for (let left = k % 5; left > 0;) { d = addDays(d, 1); if (!isWeekend(d)) left--; }
      return d;
    }
    case "monthly": {
      const months = f.getMonth() + k * n;
      return dayInMonth(f.getFullYear() + Math.floor(months / 12), months % 12, f.getDate());
    }
    case "yearly": return dayInMonth(f.getFullYear() + k * n, f.getMonth(), f.getDate());
    default: return first;
  }
}

/** Which time (from 0) of a series falls on the day starting at `day`, or null when none does. The reverse of `nthDay`. */
export function indexOfDay(e: ScheduleEvent, day: number): number | null {
  const first = dayOn(e, e.start);
  const diff = daysBetween(first, day);
  if (diff < 0) return null;
  const n = everyOf(e);
  const whole = (x: number) => (Number.isInteger(x) ? x : null);
  const [f, d] = [new Date(first), new Date(day)];
  switch (e.repeat) {
    case "daily": return whole(diff / n);
    case "weekly": return whole(diff / (7 * n));
    case "weekdays": {
      if (isWeekend(day)) return null;
      let k = Math.floor(diff / 7) * 5;
      for (let at = addDays(first, Math.floor(diff / 7) * 7); at < day;) { at = addDays(at, 1); if (!isWeekend(at)) k++; }
      return k;
    }
    case "monthly": {
      const k = whole(((d.getFullYear() - f.getFullYear()) * 12 + d.getMonth() - f.getMonth()) / n);
      return k !== null && dayInMonth(d.getFullYear(), d.getMonth(), f.getDate()) === day ? k : null;
    }
    case "yearly": {
      const k = whole((d.getFullYear() - f.getFullYear()) / n);
      return k !== null && d.getMonth() === f.getMonth() && dayInMonth(d.getFullYear(), d.getMonth(), f.getDate()) === day ? k : null;
    }
    default: return diff === 0 ? 0 : null;
  }
}

/** Start of the last day a series can happen on: its `until`, or its `count`th time, whichever is first. Null when it never ends. */
export function lastDay(e: ScheduleEvent): number | null {
  if ((e.repeat ?? "none") === "none") return null;
  const until = e.until !== undefined ? dayFromKey(e.until) : null;
  const counted = e.count !== undefined ? nthDay(e, e.count - 1) : null;
  return until !== null && counted !== null ? Math.min(until, counted) : until ?? counted;
}

/** No series gives more occurrences than this to one range: a guard against a range that was never meant to be expanded. */
const MAX_OCCURRENCES = 800;

/** The first time (from 0) of a series that falls on or after `day`, a day of its own calendar (`dayOn`). `nthDay` only grows, by at least a day each time. */
export function firstIndexFrom(e: ScheduleEvent, day: number): number {
  let [lo, hi] = [0, Math.max(0, daysBetween(dayOn(e, e.start), day))];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nthDay(e, mid) < day) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * The occurrences of `events` that overlap `range` (`end` exclusive), in no particular order. Each carries the event with
 * `start` and `end` of that occurrence. A series is expanded by calendar fields, never by adding 24 hours, so it
 * stays at the same time of its own clock across a daylight-saving change; skipped days and days after its last (`lastDay`) are left out.
 */
export function expandEvents(events: Stored[], range: Span): Occurrence[] {
  const out: Occurrence[] = [];
  for (const s of events) {
    const e = s.value;
    const room = s.private ? "me:" : "";
    const rep = e.repeat ?? "none";
    const base = { eventId: s.id, private: s.private, readOnly: s.readOnly };
    if (rep === "none") {
      if (e.end > range.start && e.start < range.end) out.push({ ...base, id: `${room}${s.id}`, value: e, day: dayKey(e.start), repeating: false });
      continue;
    }
    const [startMinute, endMinute] = [minuteOn(e, e.start), minuteOn(e, e.end)];
    const spill = daysBetween(dayOn(e, e.start), dayOn(e, e.end));
    const skipped = new Set(e.skipped);
    const last = lastDay(e);
    // An occurrence that starts `spill` days before the range can still reach into it.
    const stop = Math.min(dayOn(e, range.end), last ?? Infinity);
    let k = firstIndexFrom(e, addDays(dayOn(e, range.start), -spill));
    for (let i = 0; i < MAX_OCCURRENCES; i++, k++) {
      const d = nthDay(e, k);
      if (d > stop) break;
      const key = dayKey(d);
      if (skipped.has(key)) continue;
      const { start, end } = lasting(e, atClock(e, d, startMinute), atClock(e, addDays(d, spill), endMinute));
      if (end <= range.start || start >= range.end) continue;
      out.push({ ...base, id: `${room}${s.id}@${key}`, value: { ...e, start, end }, day: key, repeating: true });
    }
  }
  return out;
}

/** The time of an event that a day names (`Occurrence.day`), or undefined when it does not happen then. */
export function occurrenceNamed(s: Stored, day: string): Occurrence | undefined {
  const at = dayFromKey(day);
  // That day can be the one before or after it here, for a series that keeps the clock of another zone.
  return at === null ? undefined : expandEvents([s], { start: addDays(at, -1), end: addDays(at, 2) }).find((o) => o.day === day);
}

/**
 * The time of a series somebody else means by a day: the one with that name. Another app may only know the day it starts on for the
 * person who reads it, so a day the series has no time on is read as that one. A named time that was deleted stays gone.
 */
export function occurrenceMeant(s: Stored, day: string): Occurrence | undefined {
  const at = dayFromKey(day), named = occurrenceNamed(s, day);
  if (named || at === null || clockZone(s.value) === null || indexOfDay(s.value, at) !== null) return named;
  return expandEvents([s], { start: at, end: addDays(at, 1) }).find((o) => o.value.start >= at);
}

/** The start of the time an event happens on a day (`YYYY-MM-DD`, as an occurrence names it), or null when it does not happen then. A single event has only its own. */
export function startOnDay(e: ScheduleEvent, day: string): number | null {
  if ((e.repeat ?? "none") === "none") return e.start;
  const at = dayFromKey(day);
  if (at === null || e.skipped?.includes(day) || at > (lastDay(e) ?? Infinity) || indexOfDay(e, at) === null) return null;
  return timeOn(e, at).start;
}

/** The day of the time this event happens nearest to an instant, when that is at most `within` milliseconds away; null when none is, or it was deleted. */
export function dayNear(e: ScheduleEvent, at: number, within: number): string | null {
  if ((e.repeat ?? "none") === "none") return Math.abs(e.start - at) <= within ? dayKey(e.start) : null;
  const k = firstIndexFrom(e, dayOn(e, at));
  const off = (day: number) => Math.abs(timeOn(e, day).start - at);
  const near = [k - 1, k, k + 1].filter((i) => i >= 0).map((i) => nthDay(e, i)).sort((a, b) => off(a) - off(b))[0];
  if (near === undefined || off(near) > within) return null;
  const day = dayKey(near);
  return startOnDay(e, day) === null ? null : day;
}

/**
 * The series after one of its occurrences was moved or resized from `from` to `to`: the whole series shifts by the same
 * amount of time on its own clock. A series that skips days (weekly, monthly, yearly, every few days) also takes the change of day. One
 * on every day or every weekday occurs on the new day anyway, so a change of day means nothing to it and only the times change
 * (the caller says so); one on every day still goes to the next day of its own clock when that alone is past midnight.
 * A single event is simply `to`.
 */
export function shiftSeries(series: ScheduleEvent, from: Span, to: Span): ScheduleEvent {
  if ((series.repeat ?? "none") === "none") return { ...series, start: to.start, end: to.end };
  const on = (ts: number) => dayOn(series, ts), first = on(series.start);
  const dayShift = !ignoresDayChange(series) ? daysBetween(on(from.start), on(to.start)) : series.repeat === "daily" ? daysTurned(series, from.start, to.start) : 0;
  let day = addDays(first, dayShift), before = 0;
  // Months differ in length, so the same number of days on from the first time can miss the day this one went to: moved from the
  // 29th, where a series on the 31st stands in a short month, to the 28th, it is on the 28th.
  if (series.repeat === "monthly" || series.repeat === "yearly") {
    const k = indexOfDay(series, on(from.start)), went = new Date(on(to.start)), was = new Date(on(from.start)), began = new Date(first);
    if (k !== null && nthDay({ ...series, start: atClock(series, day, minuteOn(series, series.start)) }, k) !== went.getTime()) {
      const months = (went.getFullYear() - was.getFullYear()) * 12 + went.getMonth() - was.getMonth();
      const there = new Date(began.getFullYear(), began.getMonth() + months, went.getDate());
      if (there.getDate() === went.getDate()) day = there.getTime();
      // A series that began in September and goes to the 31st: it is given a start in a month that has one, and what that adds is taken out.
      else if (series.repeat === "monthly") {
        const back = (n: number) => new Date(began.getFullYear(), began.getMonth() + months - n * everyOf(series), went.getDate());
        for (let n = 1; n <= 12 && !before; n++) if (back(n).getDate() === went.getDate()) { before = n; day = back(n).getTime(); }
      }
    }
  }
  const start = atClock(series, day, minuteOn(series, series.start) + minuteOn(series, to.start) - minuteOn(series, from.start));
  const end = atClock(series, addDays(day, daysBetween(on(to.start), on(to.end))), minuteOn(series, to.end));
  const shifted = (key: string) => dayKey(addDays(dayFromKey(key) ?? first, dayShift));
  const next = { ...series, start, end };
  // A deleted day stays the same time of the series (the third, say): in a monthly series that is not always the same number of days on.
  const sameTime = (key: string) => {
    const at = dayFromKey(key);
    const k = at === null ? null : indexOfDay(series, at);
    return k === null ? shifted(key) : dayKey(nthDay(next, k + before));
  };
  // Its last time stays its last: one on the 1st moved to the end of the month before is not the same number of days on in every month.
  const lasts = (until: string) => {
    const at = dayFromKey(until);
    if (at === null) return shifted(until);
    const k = firstIndexFrom(series, addDays(at, 1)) - 1 + before, there = dayFromKey(shifted(until)) ?? at;
    return dayKey(Math.max(nthDay(next, k), Math.min(there, addDays(nthDay(next, k + 1), -1))));
  };
  return {
    ...next,
    ...(series.until !== undefined ? { until: lasts(series.until) } : {}),
    ...(before && series.count !== undefined ? { count: series.count + before } : {}),
    ...(series.skipped || before ? { skipped: [...Array.from({ length: before }, (_, n) => dayKey(nthDay(next, n))), ...(series.skipped ?? []).map(sameTime)] } : {}),
  };
}

/** Whether moving an occurrence to another day cannot change a series (it occurs on every day or every weekday anyway). */
export const ignoresDayChange = (e: ScheduleEvent): boolean => (e.repeat === "daily" && everyOf(e) === 1) || e.repeat === "weekdays";

/** The series with one day deleted; null when there is no room left in its list of skipped days. */
export function skipDay(series: ScheduleEvent, day: string): ScheduleEvent | null {
  const skipped = [...new Set([...(series.skipped ?? []), day])].sort();
  return skipped.length > LIMITS.skipped ? null : { ...series, skipped };
}

/** "Repeats every week": the words behind the repeat mark, or null for a single event. */
export function repeatSaid(e: ScheduleEvent): string | null {
  const r = e.repeat ?? "none";
  if (r === "none") return null;
  const unit = REPEAT_UNIT[r];
  return unit && everyOf(e) > 1 ? `Repeats every ${everyOf(e)} ${unit}s` : `Repeats ${REPEAT_LABEL[r].toLowerCase()}`;
}

// ------------------------------------------------------------------ day layout

export interface Block<T> {
  id: string;
  value: T;
  /** Minutes of the day, clipped to it. */
  from: number;
  to: number;
  /** Side by side with what it overlaps: this block takes `column` of `columns` equal lanes. */
  column: number;
  columns: number;
  /** The event started before this day, or runs past the end of it. */
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/**
 * Places a day's events in lanes so that none covers another. Events that overlap, directly or through a chain of
 * others, share a cluster and split the width evenly; each takes the first lane that is free when it starts.
 * `minSpan` is the shortest height a block is drawn at, in minutes: a five-minute event still needs room for its
 * title, so it holds its lane for that long.
 */
export function layoutDay<T extends Span>(entries: Entry<T>[], dayStart: number, minSpan = 20): Block<T>[] {
  const next = addDays(dayStart, 1);
  const blocks: Block<T>[] = [];
  for (const { id, value } of entries) {
    const span = spanInDay(value, dayStart);
    if (span) blocks.push({ id, value, ...span, column: 0, columns: 1, continuesBefore: value.start < dayStart, continuesAfter: value.end > next });
  }
  blocks.sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let cluster: Block<T>[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const close = () => {
    for (const b of cluster) b.columns = laneEnds.length;
    cluster = []; laneEnds = []; clusterEnd = -1;
  };
  for (const b of blocks) {
    if (cluster.length > 0 && b.from >= clusterEnd) close();
    const drawnEnd = Math.max(b.to, b.from + minSpan);
    const free = laneEnds.findIndex(end => end <= b.from);
    b.column = free < 0 ? laneEnds.length : free;
    laneEnds[b.column] = drawnEnd;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, drawnEnd);
  }
  close();
  return blocks;
}

// ------------------------------------------------------------------ now and next

export type Status = "past" | "live" | "soon" | "upcoming";

/** `soon` is the last few minutes before the start, when the grid offers to join. */
export function statusOf(e: Span, now: number, soonMinutes = 10): Status {
  if (e.end <= now) return "past";
  if (e.start <= now) return "live";
  return e.start - now <= soonMinutes * MINUTE ? "soon" : "upcoming";
}

/** What is running and what comes after, soonest first. */
export function upNext<E extends Entry<Span>>(entries: E[], now: number, limit = 4): E[] {
  return entries
    .filter(e => e.value.end > now)
    .sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, limit);
}

// ------------------------------------------------------------------ dragging

export function snap(minute: number, step = 15): number {
  return Math.round(minute / step) * step;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The event dropped on a day at a minute: it keeps its length and starts on the nearest step. */
export function moved<T extends Span>(e: T, dayStart: number, minute: number, step = 15): T {
  const start = atMinute(dayStart, clamp(snap(minute, step), 0, DAY_MINUTES - step));
  return { ...e, start, end: start + (e.end - e.start) };
}

/** The event with its bottom edge dragged to a minute of its start day: never shorter than one step. */
export function resized<T extends Span>(e: T, endMinute: number, step = 15): T {
  const first = minuteOfDay(e.start);
  const end = atMinute(startOfDay(e.start), clamp(snap(endMinute, step), first + step, Math.max(DAY_MINUTES, first + step)));
  return { ...e, end };
}

// ------------------------------------------------------------------ words

function clockParts(ts: number, hour12: boolean): { text: string; suffix: string } {
  const d = new Date(ts);
  const h = d.getHours(), m = d.getMinutes();
  if (!hour12) return { text: `${two(h)}:${two(m)}`, suffix: "" };
  const h12 = h % 12 || 12;
  return { text: m ? `${h12}:${two(m)}` : `${h12}`, suffix: h < 12 ? "AM" : "PM" };
}

/** "9 AM", "9:15 AM", or "09:15" on a 24-hour clock. */
export function clock(ts: number, hour12 = true): string {
  const p = clockParts(ts, hour12);
  return p.suffix ? `${p.text} ${p.suffix}` : p.text;
}

/** "9 – 10 AM", "11:30 AM – 12:30 PM", or "09:00 – 10:30": the half of the day is said once when both ends share it, and "9 AM – 12 AM"
 *  when the end is in the same half of another day: "9 – 12 AM" would read as a morning. */
export function rangeLabel(start: number, end: number, hour12 = true): string {
  const a = clockParts(start, hour12), b = clockParts(end, hour12);
  if (!hour12) return `${a.text} – ${b.text}`;
  return a.suffix === b.suffix && end - start < (DAY_MINUTES / 2) * MINUTE ? `${a.text} – ${b.text} ${b.suffix}` : `${a.text} ${a.suffix} – ${b.text} ${b.suffix}`;
}
