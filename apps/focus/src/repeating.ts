// A time that repeats on days of the week: a wall-clock time in one time zone, and when it comes next. Import-free, and it reads no
// clock: the moment is always given.
//
// "9:30 on weekdays" is 9:30 where it was planned, also after the clocks change there. Days are written as the calendar of that zone
// has them ("2026-12-28"), so everyone means the same one, whatever their own calendar says at that moment.

const MINUTE = 60_000, DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The most days that can be left out ahead. */
export const SKIPS_MAX = 20;
/** Longer than any block there is: one that began yesterday may still run. */
const LOOK_BACK_DAYS = 1;

export interface Repeat {
  /** Minutes after midnight, on the clock of `zone`. */
  at: number;
  /** Days of the week there: 1 is Monday and 7 is Sunday, in that order. */
  days: readonly number[];
  zone: string;
  /** The first day of it. */
  first: string;
  minutes: number;
  /** Days left out. */
  skip: readonly string[];
}
/** One time of it: the day it is named by, and its moment. */
export interface Time { date: string; start: number }

// ------------------------------------------------------------------ days

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);
/** A day that is on the calendar. */
export const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const ms = utc(v);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v;
};
export const addDays = (date: string, days: number): string => new Date(utc(date) + days * DAY).toISOString().slice(0, 10);
/** 1 is Monday, 7 is Sunday. */
export const weekdayOf = (date: string): number => new Date(utc(date)).getUTCDay() || 7;
/** Days of the week as `Repeat.days` wants them. */
export const isDays = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= 7 && v.every((d, i) => Number.isInteger(d) && d >= 1 && d <= 7 && (i === 0 || d > v[i - 1]));

// ------------------------------------------------------------------ clocks

const clocks = new Map<string, Intl.DateTimeFormat | null>();
/** Null for a zone this computer does not know. */
function clockOf(zone: string | undefined): Intl.DateTimeFormat | null {
  const make = () => new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  // The computer's own zone can change under a page that stays open, so it is asked for each time.
  if (zone === undefined) return make();
  let clock = clocks.get(zone);
  if (clock === undefined) {
    try { clock = make(); } catch { clock = null; }
    if (clocks.size >= 100) clocks.clear();
    clocks.set(zone, clock);
  }
  return clock;
}
export const knowsZone = (zone: unknown): zone is string => typeof zone === "string" && zone.length >= 1 && zone.length <= 64 && clockOf(zone) !== null;
/** The zone of this computer. */
export const zoneHere = (): string => { const z = new Intl.DateTimeFormat().resolvedOptions().timeZone; return knowsZone(z) ? z : "UTC"; };

/** What the calendar and the clock of `zone` say at `ms`; without a zone, those of this computer. */
export function wallAt(ms: number, zone?: string): { date: string; at: number } {
  const part: Record<string, string> = {};
  for (const p of clockOf(zone)?.formatToParts(ms) ?? []) part[p.type] = p.value;
  return { date: `${(part.year ?? "").padStart(4, "0")}-${part.month}-${part.day}`, at: Number(part.hour) * 60 + Number(part.minute) };
}
const asUtc = (date: string, at: number) => utc(date) + at * MINUTE;
/** How far the clock of `zone` is ahead at `ms`. */
const aheadAt = (ms: number, zone: string) => { const w = wallAt(ms, zone); return asUtc(w.date, w.at) - Math.floor(ms / MINUTE) * MINUTE; };

/**
 * The moment the clock of `zone` says `at` on `date`. A time it says twice (the clocks go back) is the first of the two. One it never
 * says (they go forward) is as much later as they moved: 2:30 is 3:30 that day.
 */
export function momentOf(date: string, at: number, zone: string): number {
  const wall = asUtc(date, at), before = wall - aheadAt(wall - DAY, zone), after = wall - aheadAt(wall + DAY, zone);
  const says = (ms: number) => { const w = wallAt(ms, zone); return w.date === date && w.at === at; };
  return says(before) || !says(after) ? before : after;
}

// ------------------------------------------------------------------ the times of it

/** The time that is on now, the next one to begin, and the days before that one which are left out. */
export function timesAt(r: Repeat, now: number): { running: Time | undefined; next: Time | undefined; skipped: Time[] } {
  const skipped: Time[] = [], from = addDays(wallAt(now, r.zone).date, -LOOK_BACK_DAYS);
  let running: Time | undefined, date = from;
  if (r.first > from) date = r.first;
  // Every seventh day at the least is one of its days, unless it is left out.
  for (let i = 7 * (r.skip.length + 2) + LOOK_BACK_DAYS; i > 0; i--, date = addDays(date, 1)) {
    if (!r.days.includes(weekdayOf(date))) continue;
    const time = { date, start: momentOf(date, r.at, r.zone) }, out = r.skip.includes(date);
    if (time.start > now) { if (!out) return { running, next: time, skipped }; skipped.push(time); }
    else if (!out && time.start + r.minutes * MINUTE > now) running = time;
  }
  return { running, next: undefined, skipped };
}

/** The days of the week of it as someone in `zone` (this computer's when left out) has them: another one, when midnight is between. */
export function daysIn(r: Pick<Repeat, "days">, time: Time, zone?: string): number[] {
  const over = weekdayOf(wallAt(time.start, zone).date) - weekdayOf(time.date);
  return r.days.map((d) => ((d - 1 + over + 7) % 7) + 1).sort((a, b) => a - b);
}

/** Left-out days with one more or one fewer, without those that have passed. */
export const skipping = (skip: readonly string[], date: string, out: boolean, today: string): string[] =>
  [...new Set([...skip.filter((d) => d !== date && d >= addDays(today, -LOOK_BACK_DAYS)), ...(out ? [date] : [])])].sort();

/** `HH:MM`, as a time field gives it, in minutes after midnight; null for anything else. */
export function minutesOf(time: string): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(time), h = Number(m?.[1]), min = Number(m?.[2]);
  return m && h < 24 && min < 60 ? h * 60 + min : null;
}

/** The repeating plan a form describes, from its next time on; null while it has no time or no day. */
export function repeatFrom(o: { time: string; days: readonly number[]; minutes: number; zone: string }, now: number): { repeat: Repeat; start: number } | null {
  const at = minutesOf(o.time), days = [...o.days].sort((a, b) => a - b);
  if (at === null || !isDays(days)) return null;
  const repeat: Repeat = { at, days, zone: o.zone, first: wallAt(now, o.zone).date, minutes: o.minutes, skip: [] }, next = timesAt(repeat, now).next;
  return next ? { repeat: { ...repeat, first: next.date }, start: next.start } : null;
}

// ------------------------------------------------------------------ the words

export const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
export const EVERY_DAY: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
/** The name of a day of the week, as this computer says it. 1 January 2024 was a Monday. */
export const dayName = (day: number, style: "long" | "short" = "long"): string => new Date(2024, 0, day, 12).toLocaleDateString([], { weekday: style });

/** "every weekday", "every Monday and Thursday", "every Mon, Tue, Thu and Sat". */
export function daysWords(days: readonly number[], name: (day: number, style: "long" | "short") => string = dayName): string {
  if (days.join() === EVERY_DAY.join()) return "every day";
  if (days.join() === WEEKDAYS.join()) return "every weekday";
  const names = days.map((d) => name(d, days.length > 2 ? "short" : "long")), last = names.at(-1) ?? "";
  return `every ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last}` : last}`;
}
