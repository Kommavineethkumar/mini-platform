// Schedule model. An event is the value of one entry in the collab room "schedule", so a team workspace or project
// shares its events and a personal workspace keeps them on this device. Everything here is pure: the week grid, the
// "up next" strip and the worker all draw from these functions.
//
// Times are epoch milliseconds. Day and week boundaries are taken in the viewer's local time and built from calendar
// fields (never by adding 24 hours), so a daylight-saving day still starts and ends at midnight.
//
// An event may name its time zone (`zone`). The instants do not change with it: it says where the event's clock time
// is kept. A series with a zone keeps its clock time there; one without keeps it in the zone of whoever is looking,
// which is how every event read before zones existed, and still does.
import { deviceZone, instantOf, knownZone, localInstantOf, localWallOf, offsetAt, offsetSaid, wallOf, zonePlace, zoneShape } from "./zones";

export const SCHEDULE_ROOM = "schedule";
/** "Only me" events: a second room opened with personal scope, so what is in it never leaves this device. */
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
  /**
   * Absent means "none". A monthly series falls on the day of the month it starts on, or on the last day of a month
   * that is too short for it (the 31st becomes 30 April, 28 or 29 February). A yearly one keeps its month and day the
   * same way, so 29 February becomes 28 February in other years.
   */
  repeat?: Repeat;
  /** Every how many days, weeks, months or years; absent means 1 (how series were stored before this existed). */
  every?: number;
  /** How many times the series happens, counted from the first and including days deleted one at a time. */
  count?: number;
  /**
   * The last day a series may occur on, as `YYYY-MM-DD`. Days are kept as local calendar days, not instants, so
   * "until the 12th" means the 12th for whoever reads it.
   */
  until?: string;
  /** Days (`YYYY-MM-DD`) of a series that were deleted one at a time. */
  skipped?: string[];
  /** Held as a live session inside Mini (never set on an "Only me" event: nobody else could join). */
  live?: boolean;
  /**
   * The time zone the event was made in, by its IANA name ("Europe/Berlin"). Absent on events written before zones
   * existed, which are taken to be in the zone of the device reading them. With a zone, a series keeps its clock time
   * in that zone and its days (`until`, `skipped`) are days there. A name this device does not know is kept and the
   * event reads as if it had none. A build from before zones ignores the field: see `timeIn`.
   */
  zone?: string;
}

export interface Span { start: number; end: number }
export interface Entry<T> { id: string; value: T }

export const MINUTE = 60_000;
export const DAY_MINUTES = 1440;
export const LIMITS = { title: 120, notes: 2000, link: 2048, attendees: 64, minMinutes: 5, maxDays: 14, skipped: 400, every: 99, count: 999 } as const;

// ------------------------------------------------------------------ validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const wholeUpTo = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= max;
const isPerson = (x: unknown): x is Person => isRecord(x) && typeof x.id === "string" && x.id.length > 0 && typeof x.name === "string";

export function isJoinLink(x: unknown): x is string {
  if (typeof x !== "string" || x.length > LIMITS.link) return false;
  try { return new URL(x).protocol === "https:"; } catch { return false; }
}

/** Why a value cannot be stored as an event, in words for the person; null when it can. */
export function eventProblem(value: unknown): string | null {
  if (!isRecord(value)) return "An event must be an object.";
  const { title, kind, start, end, host, attendees, notes, link, repeat, every, count, until, skipped, live, zone } = value;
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
  if (repeat !== undefined && !(REPEATS as readonly unknown[]).includes(repeat)) return "Choose how the event repeats.";
  if (every !== undefined && !wholeUpTo(every, LIMITS.every)) return `Repeat every 1 to ${LIMITS.every}.`;
  if (count !== undefined && !wholeUpTo(count, LIMITS.count)) return `Stop after 1 to ${LIMITS.count} times.`;
  if (until !== undefined && (typeof until !== "string" || dayFromKey(until) === null)) return "The day the repeat ends is not a real day.";
  if (skipped !== undefined && (!Array.isArray(skipped) || !skipped.every((d) => typeof d === "string" && dayFromKey(d) !== null))) return "The list of skipped days is not valid.";
  if (Array.isArray(skipped) && skipped.length > LIMITS.skipped) return `At most ${LIMITS.skipped} days can be skipped. Delete the whole series instead.`;
  if (live !== undefined && typeof live !== "boolean") return "Live must be on or off.";
  if (zone !== undefined && !zoneShape(zone)) return "The time zone is not valid.";
  if (repeat !== undefined && repeat !== "none") {
    // A series is judged by its own clock: the zone it names, or this device's.
    const own = timeIn(zone);
    const first = own.toOwn(start);
    // Occurrences of one series must not overlap each other, and "weekdays" has no meaning for a Saturday.
    // "A day" is to the same clock time on the next calendar day: 25 hours when clocks go back, 23 when they go forward.
    if (own.zone ? own.toOwn(end) > first + DAY_MS : end > sameClockNextDay(start)) return "A repeating event has to be shorter than a day.";
    if (repeat === "weekdays" && isWeekendIn(own.cal, first)) return "A weekday event has to start on a weekday.";
    if (repeat === "weekdays" && every !== undefined && every !== 1) return "A weekday event repeats every week. Choose Every week to skip weeks.";
    if (typeof until === "string" && dayFromKeyIn(own.cal, until)! < own.cal.startOfDay(first)) return "The repeat ends before the event starts.";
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

/** The same wall-clock time on the next calendar day: where the next daily occurrence of a series would start. */
function sameClockNextDay(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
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

/**
 * A calendar to do day maths in. `LOCAL` is this device's own, on real instants. `WALL` is any zone's, on wall times
 * (see zones.ts), where a day is always 24 hours because the changes of the clocks are taken out.
 */
export interface Cal {
  startOfDay(ts: number): number;
  addDays(dayStart: number, n: number): number;
  atMinute(dayStart: number, minute: number): number;
  minuteOfDay(ts: number): number;
  /** Year, month from 0, day of the month, weekday from Sunday. */
  fields(ts: number): [number, number, number, number];
  /** Start of a day by its fields; a month or day out of range rolls over. */
  dayAt(year: number, month: number, day: number): number;
}

export const LOCAL: Cal = {
  startOfDay, addDays, atMinute, minuteOfDay,
  fields: (ts) => { const d = new Date(ts); return [d.getFullYear(), d.getMonth(), d.getDate(), d.getDay()]; },
  dayAt: (year, month, day) => new Date(year, month, day).getTime(),
};

const wallDay = (ts: number): number => Math.floor(ts / DAY_MS) * DAY_MS;
export const WALL: Cal = {
  startOfDay: wallDay,
  addDays: (dayStart, n) => dayStart + n * DAY_MS,
  atMinute: (dayStart, minute) => dayStart + minute * MINUTE,
  minuteOfDay: (ts) => Math.floor((ts - wallDay(ts)) / MINUTE),
  fields: (ts) => { const d = new Date(ts); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCDay()]; },
  dayAt: (year, month, day) => Date.UTC(year, month, day),
};

/** Where an event's clock time is kept: the calendar to do its day maths in, and the way there and back. */
export interface OwnTime {
  cal: Cal;
  /** The event's zone, when the maths is done there. Absent when it is done in this device's own time. */
  zone?: string;
  /** An instant as a time in `cal`. */
  toOwn(ts: number): number;
  /** A time in `cal` as an instant. */
  toReal(own: number): number;
}

const same = (ts: number): number => ts;
const OWN_LOCAL: OwnTime = { cal: LOCAL, toOwn: same, toReal: same };

/**
 * The clock an event with this `zone` keeps time by. No zone, this device's own zone, or a zone this device does not
 * know all mean this device's own time, exactly as events were read before zones existed. That is also what a build
 * from before zones does with every event, because it ignores the field: it shows a single event at the right instant,
 * and a series at the right time until the clocks change in one of the two zones and not the other, then one change
 * (an hour, or 30 minutes) off until they are level again.
 */
export function timeIn(zone: unknown, device: string | undefined = deviceZone()): OwnTime {
  if (zone === undefined || zone === device || !knownZone(zone)) return OWN_LOCAL;
  return { cal: WALL, zone, toOwn: (ts) => wallOf(ts, zone), toReal: (own) => instantOf(own, zone) };
}

export function dayKeyIn(cal: Cal, ts: number): string {
  const [y, m, d] = cal.fields(ts);
  return `${y}-${two(m + 1)}-${two(d)}`;
}

export function dayFromKeyIn(cal: Cal, key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = cal.dayAt(y, mo - 1, d);
  const [fy, fm, fd] = cal.fields(at);
  return fy === y && fm === mo - 1 && fd === d ? at : null;
}

const daysBetweenIn = (cal: Cal, a: number, b: number): number => Math.round((cal.startOfDay(b) - cal.startOfDay(a)) / DAY_MS);
export const isWeekendIn = (cal: Cal, ts: number): boolean => { const dow = cal.fields(ts)[3]; return dow === 0 || dow === 6; };

/** The local calendar day of an instant as `YYYY-MM-DD`: how `until` and `skipped` name days (in the event's zone when it has one). */
export function dayKey(ts: number): string {
  return dayKeyIn(LOCAL, ts);
}

/** Start of the local day a `YYYY-MM-DD` names, or null when it is not a real day (`2024-02-31` is not February 31st). */
export function dayFromKey(key: string): number | null {
  return dayFromKeyIn(LOCAL, key);
}

/** Whole calendar days from the day of `a` to the day of `b`. A daylight-saving day is 23 or 25 hours long: round, never divide exactly. */
export function daysBetween(a: number, b: number): number {
  return daysBetweenIn(LOCAL, a, b);
}

export function isWeekend(ts: number): boolean {
  return isWeekendIn(LOCAL, ts);
}

// ------------------------------------------------------------------ whole days

/**
 * Whether an event is whole days on a clock that is not this device's: midnight to midnight in the zone it names. There is no
 * all-day flag, so this is what an all-day event is. Such an event is a day (Christmas Day), not an instant: everyone draws
 * it on those same calendar days, whatever their own zone. `own` is the event's clock (`timeIn`).
 */
const wholeDaysElsewhere = (own: OwnTime, e: Span): boolean => {
  if (!own.zone || e.end <= e.start) return false;
  const [a, b] = [own.toOwn(e.start), own.toOwn(e.end)];
  return a === wallDay(a) && b === wallDay(b) && b > a;
};

/**
 * The span an event is drawn at on this device. An event that is whole days in another zone is drawn on the same calendar
 * days here (this device's midnights); every other event is its own instants.
 */
export function shownSpan(e: Span & { zone?: unknown }, device: string | undefined = deviceZone()): Span & { wholeDays: boolean } {
  const own = timeIn(e.zone, device);
  if (!wholeDaysElsewhere(own, e)) return { start: e.start, end: e.end, wholeDays: false };
  return { start: localInstantOf(own.toOwn(e.start)), end: localInstantOf(own.toOwn(e.end)), wholeDays: true };
}

/**
 * What a span on this device's grid means for `e`, the reverse of `shownSpan`: for an event that is whole days in another
 * zone, whole days here are the same days there (so it stays a whole-day event when it is moved to another day). A span with
 * clock times, and any span of any other event, is taken as the instants it shows.
 */
export function plannedSpan(e: Span & { zone?: unknown }, shown: Span, device: string | undefined = deviceZone()): Span {
  const own = timeIn(e.zone, device);
  if (!wholeDaysElsewhere(own, e)) return shown;
  const [a, b] = [localWallOf(shown.start), localWallOf(shown.end)];
  if (a !== wallDay(a) || b !== wallDay(b) || b <= a) return shown;
  return { start: own.toReal(a), end: own.toReal(b) };
}

// ------------------------------------------------------------------ series

/** A stored event with what the app knows about where it lives. */
export interface Stored { id: string; value: ScheduleEvent; /** Kept in the personal room, never shared. */ private: boolean; /** The room it lives in does not let this person change it. */ readOnly: boolean }

/** One time an event happens. A single event has exactly one; a series has one per day it occurs on. */
export interface Occurrence extends Entry<ScheduleEvent> {
  /** The stored event it belongs to. `id` is unique per occurrence (and per room); this is the id in the room. */
  eventId: string;
  /** The day it starts on, `YYYY-MM-DD`: this device's day, or for a series with a zone the day there (what `skipped` holds). */
  day: string;
  repeating: boolean;
  private: boolean;
  readOnly: boolean;
  /**
   * The event is whole days in another zone, so `value.start` and `value.end` are this device's midnights of those days
   * (`shownSpan`), not the stored instants. A change made on the grid goes back through `plannedSpan`.
   */
  wholeDays?: true;
}

const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
/** The day of a month a series started on the `dom`th falls on: that day, or the month's last when it is shorter. */
const dayInMonth = (cal: Cal, year: number, month: number, dom: number): number => cal.dayAt(year, month, Math.min(dom, daysInMonth(year, month)));
const everyOf = (e: ScheduleEvent): number => e.every ?? 1;

/** `nthDay` in a calendar: `e.start` is a time in `cal`. */
export function nthDayIn(cal: Cal, e: ScheduleEvent, k: number): number {
  const first = cal.startOfDay(e.start);
  const n = everyOf(e);
  const [fy, fm, fd] = cal.fields(first);
  switch (e.repeat) {
    case "daily": return cal.addDays(first, k * n);
    case "weekly": return cal.addDays(first, k * n * 7);
    case "weekdays": {
      let d = cal.addDays(first, Math.floor(k / 5) * 7);
      for (let left = k % 5; left > 0;) { d = cal.addDays(d, 1); if (!isWeekendIn(cal, d)) left--; }
      return d;
    }
    case "monthly": {
      const months = fm + k * n;
      return dayInMonth(cal, fy + Math.floor(months / 12), months % 12, fd);
    }
    case "yearly": return dayInMonth(cal, fy + k * n, fm, fd);
    default: return first;
  }
}

/** Start of the day of the `k`th time (from 0) a series happens, before `until`, `count` and deleted days are applied. In this device's own time. */
export function nthDay(e: ScheduleEvent, k: number): number {
  return nthDayIn(LOCAL, e, k);
}

/** `indexOfDay` in a calendar. */
export function indexOfDayIn(cal: Cal, e: ScheduleEvent, day: number): number | null {
  const first = cal.startOfDay(e.start);
  const diff = daysBetweenIn(cal, first, day);
  if (diff < 0) return null;
  const n = everyOf(e);
  const whole = (x: number) => (Number.isInteger(x) ? x : null);
  const [fy, fm, fd] = cal.fields(first);
  const [dy, dm] = cal.fields(day);
  switch (e.repeat) {
    case "daily": return whole(diff / n);
    case "weekly": return whole(diff / (7 * n));
    case "weekdays": {
      if (isWeekendIn(cal, day)) return null;
      let k = Math.floor(diff / 7) * 5;
      for (let at = cal.addDays(first, Math.floor(diff / 7) * 7); at < day;) { at = cal.addDays(at, 1); if (!isWeekendIn(cal, at)) k++; }
      return k;
    }
    case "monthly": {
      const k = whole(((dy - fy) * 12 + dm - fm) / n);
      return k !== null && dayInMonth(cal, dy, dm, fd) === day ? k : null;
    }
    case "yearly": {
      const k = whole((dy - fy) / n);
      return k !== null && dm === fm && dayInMonth(cal, dy, dm, fd) === day ? k : null;
    }
    default: return diff === 0 ? 0 : null;
  }
}

/** Which time (from 0) of a series falls on the day starting at `day`, or null when none does. The reverse of `nthDay`. */
export function indexOfDay(e: ScheduleEvent, day: number): number | null {
  return indexOfDayIn(LOCAL, e, day);
}

/** `lastDay` in a calendar. */
export function lastDayIn(cal: Cal, e: ScheduleEvent): number | null {
  if ((e.repeat ?? "none") === "none") return null;
  const until = e.until !== undefined ? dayFromKeyIn(cal, e.until) : null;
  const counted = e.count !== undefined ? nthDayIn(cal, e, e.count - 1) : null;
  return until !== null && counted !== null ? Math.min(until, counted) : until ?? counted;
}

/** Start of the last day a series can happen on: its `until`, or its `count`th time, whichever is first. Null when it never ends. */
export function lastDay(e: ScheduleEvent): number | null {
  return lastDayIn(LOCAL, e);
}

/** No series gives more occurrences than this to one range: a guard against a range that was never meant to be expanded. */
const MAX_OCCURRENCES = 800;

/** The first time (from 0) of a series that falls on or after `day`. `nthDay` only grows, by at least a day each time. */
function firstIndexFrom(cal: Cal, e: ScheduleEvent, day: number): number {
  let [lo, hi] = [0, Math.max(0, daysBetweenIn(cal, e.start, day))];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nthDayIn(cal, e, mid) < day) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * The occurrences of `events` that overlap `range` (`end` exclusive), in no particular order. Each carries the event with
 * `start` and `end` of that occurrence. A series is expanded by calendar fields, never by adding 24 hours, so it
 * stays at the same wall-clock time across a daylight-saving change; skipped days and days after its last (`lastDay`) are left out.
 * The calendar is the one of the series' own zone when it names one, and this device's otherwise.
 */
export function expandEvents(events: Stored[], range: Span): Occurrence[] {
  const out: Occurrence[] = [];
  const device = deviceZone();
  for (const s of events) {
    const e = s.value;
    const room = s.private ? "me:" : "";
    const rep = e.repeat ?? "none";
    const base = { eventId: s.id, private: s.private, readOnly: s.readOnly };
    if (rep === "none") {
      const shown = shownSpan(e, device);
      if (shown.end > range.start && shown.start < range.end) {
        out.push(shown.wholeDays
          ? { ...base, id: `${room}${s.id}`, value: { ...e, start: shown.start, end: shown.end }, day: dayKey(shown.start), repeating: false, wholeDays: true }
          : { ...base, id: `${room}${s.id}`, value: e, day: dayKey(e.start), repeating: false });
      }
      continue;
    }
    const ownTime = timeIn(e.zone, device);
    const { cal, zone, toOwn } = ownTime;
    // A whole-day series is drawn on its own zone's days here: this device's midnight of each day, not the instant there.
    const wholeDays = wholeDaysElsewhere(ownTime, e);
    const toReal = wholeDays ? localInstantOf : ownTime.toReal;
    const own = zone ? { ...e, start: toOwn(e.start), end: toOwn(e.end) } : e;
    // Around a change of the clocks a wall time is up to a few hours from where the range's ends suggest: look a day wider.
    const wider = zone ? 1 : 0;
    const [startMinute, endMinute] = [cal.minuteOfDay(own.start), cal.minuteOfDay(own.end)];
    const spill = daysBetweenIn(cal, own.start, own.end);
    const skipped = new Set(e.skipped);
    const last = lastDayIn(cal, own);
    // An occurrence that starts `spill` days before the range can still reach into it.
    const stop = Math.min(cal.addDays(cal.startOfDay(toOwn(range.end)), wider), last ?? Infinity);
    let k = firstIndexFrom(cal, own, cal.addDays(cal.startOfDay(toOwn(range.start)), -spill - wider));
    for (let i = 0; i < MAX_OCCURRENCES; i++, k++) {
      const d = nthDayIn(cal, own, k);
      if (d > stop) break;
      const key = dayKeyIn(cal, d);
      if (skipped.has(key)) continue;
      const start = toReal(cal.atMinute(d, startMinute));
      let end = toReal(cal.atMinute(cal.addDays(d, spill), endMinute));
      // A start the clocks skip is read later, and can pass its own end: the occurrence keeps its length instead of vanishing.
      if (end <= start) end = start + (spill * DAY_MINUTES + endMinute - startMinute) * MINUTE;
      if (end <= range.start || start >= range.end || end <= start) continue;
      out.push({ ...base, id: `${room}${s.id}@${key}`, value: { ...e, start, end }, day: key, repeating: true, ...(wholeDays ? { wholeDays: true as const } : {}) });
    }
  }
  return out;
}

/**
 * The series after one of its occurrences was moved or resized from `from` to `to`: the whole series shifts by the same
 * amount of clock time. A series that skips days (weekly, monthly, yearly, every few days) also takes the change of day. One
 * on every day or every weekday occurs on the new day anyway, so a change of day means nothing to it and only the times change
 * (the caller says so). A single event is simply `to`.
 */
export function shiftSeries(series: ScheduleEvent, from: Span, to: Span): ScheduleEvent {
  if ((series.repeat ?? "none") === "none") return { ...series, start: to.start, end: to.end };
  // The clock time that shifts is the series' own: in its zone when it names one.
  const { cal, zone, toOwn, toReal } = timeIn(series.zone);
  const own = zone ? { ...series, start: toOwn(series.start), end: toOwn(series.end) } : series;
  const [f, t] = [toOwn(from.start), { start: toOwn(to.start), end: toOwn(to.end) }];
  const dayShift = ignoresDayChange(series) ? 0 : daysBetweenIn(cal, f, t.start);
  const day = cal.addDays(cal.startOfDay(own.start), dayShift);
  const start = cal.atMinute(day, cal.minuteOfDay(own.start) + cal.minuteOfDay(t.start) - cal.minuteOfDay(f));
  const end = cal.atMinute(cal.addDays(day, daysBetweenIn(cal, t.start, t.end)), cal.minuteOfDay(t.end));
  const shifted = (key: string) => dayKeyIn(cal, cal.addDays(dayFromKeyIn(cal, key) ?? cal.startOfDay(own.start), dayShift));
  const next = { ...own, start, end };
  // A deleted day stays the same time of the series (the third, say): in a monthly series that is not always the same number of days on.
  const sameTime = (key: string) => {
    const at = dayFromKeyIn(cal, key);
    const k = at === null ? null : indexOfDayIn(cal, own, at);
    return k === null ? shifted(key) : dayKeyIn(cal, nthDayIn(cal, next, k));
  };
  return {
    ...series, start: toReal(start), end: toReal(end),
    ...(series.until !== undefined ? { until: shifted(series.until) } : {}),
    ...(series.skipped ? { skipped: series.skipped.map(sameTime) } : {}),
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

function partsOf(minute: number, hour12: boolean): { text: string; suffix: string } {
  const h = Math.floor(minute / 60), m = minute % 60;
  if (!hour12) return { text: `${two(h)}:${two(m)}`, suffix: "" };
  const h12 = h % 12 || 12;
  return { text: m ? `${h12}:${two(m)}` : `${h12}`, suffix: h < 12 ? "AM" : "PM" };
}
const clockParts = (ts: number, hour12: boolean) => partsOf(minuteOfDay(ts), hour12);
const rangeOf = (a: { text: string; suffix: string }, b: { text: string; suffix: string }, hour12: boolean): string =>
  !hour12 ? `${a.text} – ${b.text}` : a.suffix === b.suffix ? `${a.text} – ${b.text} ${b.suffix}` : `${a.text} ${a.suffix} – ${b.text} ${b.suffix}`;

/** "9 AM", "9:15 AM", or "09:15" on a 24-hour clock. */
export function clock(ts: number, hour12 = true): string {
  const p = clockParts(ts, hour12);
  return p.suffix ? `${p.text} ${p.suffix}` : p.text;
}

/** "9 – 10 AM", "11:30 AM – 12:30 PM", or "09:00 – 10:30": the half of the day is said once when both ends share it. */
export function rangeLabel(start: number, end: number, hour12 = true): string {
  return rangeOf(clockParts(start, hour12), clockParts(end, hour12), hour12);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The time of an event in its own zone, when a clock there reads differently from this device's: "9 – 10 AM in Berlin
 * (GMT+2)", with the weekday when the day differs too. Null when the event names no zone, names one this device does not
 * know, or the clocks read the same.
 */
export function zoneSaid(e: Span & { zone?: string }, hour12 = true): string | null {
  const { zone, toOwn } = timeIn(e.zone);
  if (!zone) return null;
  const [a, b] = [toOwn(e.start), toOwn(e.end)];
  if (a === localWallOf(e.start) && b === localWallOf(e.end)) return null;
  const day = dayKeyIn(WALL, a) === dayKey(e.start) ? "" : `${WEEKDAYS[WALL.fields(a)[3]]} `;
  return `${day}${rangeOf(partsOf(WALL.minuteOfDay(a), hour12), partsOf(WALL.minuteOfDay(b), hour12), hour12)} in ${zonePlace(zone)} (${offsetSaid(offsetAt(e.start, zone))})`;
}
