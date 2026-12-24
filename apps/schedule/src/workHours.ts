// The person's own working hours: which days they work, from when to when, and a break that is kept free. Everything in Schedule
// that offers time or counts what is free goes by them, through `workSpans`, and so do Board and Capital by the action
// schedule.hours.read.v1. Pure: WorkHoursDialog.tsx sets them and hands them out.
//
// They are one of Schedule's own settings (`workingHours`), which Mini keeps on this device for the person whatever workspace is
// open, and which no team ever sees. Nobody who has not set them notices them: Monday to Friday, 8 AM to 6 PM, no break.
//
// Everything is in minutes of the clock and laid on a day by its calendar fields, so a day on which the clocks change still opens
// and closes at its hour. A day ends at midnight at the latest: hours that run past it are not kept, and the dialog says so.
import { DAY_MINUTES, MINUTE, addDays, atMinute, clock, dayFromKey, dayKey, daysBetween, startOfDay, type Span } from "./model";
import type { Actor } from "@mini/types";

/** Minutes of a day; `to` is 1440 at most (midnight), and always after `from`. */
export interface Part { from: number; to: number }
/** One day of the week. A day off keeps its hours, for when it is worked again or planned all the same. */
export interface DayHours extends Part { on: boolean }
export interface WorkHours {
  /** Sunday first, as `Date.getDay()` counts. At least one is on. */
  days: readonly DayHours[];
  /** Kept free on every day it falls in. */
  rest: Part | null;
}

/** The setting's key in Schedule's manifest. */
export const HOURS_KEY = "workingHours";
const day = (on: boolean): DayHours => ({ on, from: 8 * 60, to: 18 * 60 });
/** What counts until the person says otherwise. Nothing set is always this very object (`isOwn`). */
export const USUAL: WorkHours = { days: [0, 1, 2, 3, 4, 5, 6].map((d) => day(d > 0 && d < 6)), rest: null };
/** Whether the person has set hours of their own. */
export const isOwn = (h: WorkHours): boolean => h !== USUAL;

// ------------------------------------------------------------------ what is kept

const record = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const minute = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= DAY_MINUTES;
function partOf(v: unknown): Part | null {
  const p = record(v);
  return p && minute(p.from) && minute(p.to) && p.from < p.to ? { from: p.from, to: p.to } : null;
}

/** The hours in Schedule's settings, or the usual ones when none are set or what is there is not a week with a day to work in. */
export function hoursOf(settings: unknown): WorkHours {
  const kept = record(record(settings)?.[HOURS_KEY]);
  if (!kept || !Array.isArray(kept.days) || kept.days.length !== 7) return USUAL;
  const days = kept.days.flatMap((d): DayHours[] => { const p = partOf(d); return p ? [{ on: record(d)?.on === true, ...p }] : []; });
  const h: WorkHours = { days, rest: partOf(kept.rest) };
  return days.length === 7 && hoursProblem(h) === null ? h : USUAL;
}
/** What to save: the usual hours are saved as nothing set, so a later change of what is usual reaches the person. */
export const toKeep = (h: WorkHours): Record<string, unknown> => (sameHours(h, USUAL) ? {} : { days: h.days, rest: h.rest });

const samePart = (a: Part, b: Part): boolean => a.from === b.from && a.to === b.to;
export const sameHours = (a: WorkHours, b: WorkHours): boolean =>
  a.days.every((d, i) => { const o = b.days[i]; return !!o && d.on === o.on && samePart(d, o); }) && (a.rest === null ? b.rest === null : b.rest !== null && samePart(a.rest, b.rest));

/** The parts of one day's hours around the break. */
function around(d: Part, rest: Part | null): Part[] {
  if (!rest || rest.to <= d.from || rest.from >= d.to) return [{ from: d.from, to: d.to }];
  return [{ from: d.from, to: rest.from }, { from: rest.to, to: d.to }].filter((p) => p.to > p.from);
}

/** Why these hours cannot be kept, in words, or null. */
export function hoursProblem(h: WorkHours): string | null {
  const on = h.days.filter((d) => d.on);
  if (on.length === 0) return "Choose at least one day you work.";
  if (on.some((d) => d.to <= d.from)) return "The end has to be after the start. Hours that run past midnight cannot be kept yet.";
  const { rest } = h;
  if (rest && rest.to <= rest.from) return "The break has to end after it starts.";
  if (rest && on.some((d) => around(d, rest).length === 0)) return "The break leaves no time to work on one of these days.";
  if (rest && !on.some((d) => rest.from < d.to && rest.to > d.from)) return "The break is outside your working hours.";
  return null;
}

// ------------------------------------------------------------------ laid on a day

const dayOf = (h: WorkHours, dayStart: number): DayHours => h.days[new Date(dayStart).getDay()] ?? day(false);
export const worksOn = (h: WorkHours, dayStart: number): boolean => dayOf(h, dayStart).on;

/**
 * THE working time of one day: its parts in order, with the break left out. A day off has none, unless it was asked for by name
 * (`anyDay`): then the hours that day would have.
 */
export function workSpans(h: WorkHours, dayStart: number, anyDay = false): Span[] {
  const d = dayOf(h, dayStart);
  return !d.on && !anyDay ? [] : around(d, h.rest).map((p) => ({ start: atMinute(dayStart, p.from), end: atMinute(dayStart, p.to) })).filter((s) => s.end > s.start);
}
/** When a day opens and closes, in minutes of it; for a day off, when it would. */
export const dayPart = (h: WorkHours, dayStart: number): Part => { const { from, to } = dayOf(h, dayStart); return { from, to }; };
/** How much working time a day has, in ms. */
export const workLength = (h: WorkHours, dayStart: number): number => workSpans(h, dayStart).reduce((n, s) => n + s.end - s.start, 0);
/** The longest time without a break on any day, in ms: nothing longer can be offered. */
export const longestSpan = (h: WorkHours): number => Math.max(...h.days.filter((d) => d.on).flatMap((d) => around(d, h.rest).map((p) => p.to - p.from))) * MINUTE;

/** The parts of a day outside working time, in minutes, for the grid to shade: all of a day off. */
export function offParts(h: WorkHours, dayStart: number): Part[] {
  const d = dayOf(h, dayStart);
  const out: Part[] = [];
  let at = 0;
  for (const p of d.on ? around(d, h.rest) : []) { if (p.from > at) out.push({ from: at, to: p.from }); at = p.to; }
  if (at < DAY_MINUTES) out.push({ from: at, to: DAY_MINUTES });
  return out;
}
/** The minute a view of these days opens at: when the first of them does. With only days off, when they would. */
export function opensAt(h: WorkHours, days: readonly number[]): number {
  const on = days.filter((d) => worksOn(h, d));
  return Math.min(...(on.length ? on : days).map((d) => dayPart(h, d).from), DAY_MINUTES);
}

// ------------------------------------------------------------------ in words

/** 7 January 2024 was a Sunday. */
export const dayName = (d: number, weekday: "long" | "short" = "long"): string => new Date(2024, 0, 7 + d).toLocaleDateString(undefined, { weekday });
/** "8 AM", "midnight": the clock of a minute on a day whose clocks do not change. */
export const clockOf = (m: number, hour12: boolean): string => (m === DAY_MINUTES ? "midnight" : clock(new Date(2024, 0, 7, 0, m).getTime(), hour12));
const partWords = (p: Part, hour12: boolean): string => `${clockOf(p.from, hour12)} to ${clockOf(p.to, hour12)}`;
const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** "weekdays", "every day", "Sunday to Thursday", "Monday, Wednesday and Friday". */
export function daysWords(days: readonly number[]): string {
  if (days.length === 7) return "every day";
  const on = new Set(days);
  if (days.length === 5 && !on.has(0) && !on.has(6)) return "weekdays";
  // The week is a ring: Saturday to Wednesday is one stretch too. A stretch of one or two days is said by name.
  const first = [1, 2, 3, 4, 5, 6, 0].filter((d) => on.has(d) && !on.has((d + 6) % 7));
  return listed(first.flatMap((d) => {
    let n = 1;
    while (on.has((d + n) % 7)) n++;
    return n < 3 ? Array.from({ length: n }, (_, i) => dayName((d + i) % 7)) : [`${dayName(d)} to ${dayName((d + n - 1) % 7)}`];
  }));
}

/** "weekdays, 8 AM to 6 PM", "Monday to Thursday, 9 AM to 5 PM; Friday, 9 AM to 1 PM; 12 PM to 1 PM kept free". */
export function hoursWords(h: WorkHours, hour12: boolean): string {
  const groups = new Map<string, number[]>();
  for (const d of [1, 2, 3, 4, 5, 6, 0]) { const p = h.days[d]; if (p?.on) { const said = partWords(p, hour12); groups.set(said, [...(groups.get(said) ?? []), d]); } }
  return [...[...groups].map(([said, days]) => `${daysWords(days)}, ${said}`), ...(h.rest ? [`${partWords(h.rest, hour12)} kept free`] : [])].join("; ");
}
/** As a sentence of its own: "Weekdays, 8 AM to 6 PM." */
export const hoursSentence = (h: WorkHours, hour12: boolean): string => { const w = hoursWords(h, hour12); return `${w.charAt(0).toLocaleUpperCase()}${w.slice(1)}.`; };
/** The hours of one day: "8 AM to 6 PM". */
export const dayWords = (h: WorkHours, dayStart: number, hour12: boolean): string => partWords(dayPart(h, dayStart), hour12);

// ------------------------------------------------------------------ for other apps (schedule.hours.read.v1)

export const HOURS_ACTION = "schedule.hours.read.v1";
const MAX_DAYS = 31;
/** The bundled apps that plan a person's day. */
const READERS: ReadonlySet<string> = new Set(["dev.mini.teamboard", "dev.mini.capital", "dev.mini.focus"]);

/** `hours`: local times, `YYYY-MM-DDTHH:mm`, the break left out. `off`: not a working day; its hours are what counts if it is planned all the same. */
export interface HoursOfDay { day: string; off: boolean; hours: { start: string; end: string }[] }
/** `own`: the person set these hours. Otherwise they are the usual ones. */
export interface HoursAnswer { days: HoursOfDay[]; own: boolean }

const refuse = (code: "forbidden" | "invalid_input", message: string) => Object.assign(new Error(message), { code });

/** Throws unless one of those apps, or the person themselves, is asking. An agent's run never may, whichever app it goes through. */
export function mayReadHours(actor: Actor, task: string | undefined): void {
  if (task || !(actor.kind === "user" || (actor.kind === "app" && READERS.has(actor.appId ?? "")))) throw refuse("forbidden", "Your working hours are read only by the Board, Capital and Focus.");
}

const stamp = (dayStart: number, m: number): string => {
  const two = (n: number) => String(n).padStart(2, "0");
  // From the minutes themselves, so an hour that a change of clocks leaves out is still said as it was set.
  return m === DAY_MINUTES ? `${dayKey(addDays(dayStart, 1))}T00:00` : `${dayKey(dayStart)}T${two(Math.floor(m / 60))}:${two(m % 60)}`;
};

export function readHours(h: WorkHours, input: unknown, now: number): HoursAnswer {
  const given = record(input) ?? {};
  const read = (v: unknown, other: number): number => {
    if (v === undefined || v === null) return other;
    const d = typeof v === "string" ? dayFromKey(v) : null;
    if (d === null) throw refuse("invalid_input", "Give “from” and “to” as YYYY-MM-DD, for example 2026-03-14.");
    return d;
  };
  const first = read(given.from, startOfDay(now)), last = read(given.to, first);
  if (last < first) throw refuse("invalid_input", "“to” is before “from”.");
  const count = daysBetween(first, last) + 1;
  if (count > MAX_DAYS) throw refuse("invalid_input", `Ask for at most ${MAX_DAYS} days at a time.`);
  return {
    days: Array.from({ length: count }, (_, i): HoursOfDay => {
      const d = addDays(first, i), hours = dayOf(h, d);
      return { day: dayKey(d), off: !hours.on, hours: around(hours, h.rest).map((p) => ({ start: stamp(d, p.from), end: stamp(d, p.to) })) };
    }),
    own: isOwn(h),
  };
}
