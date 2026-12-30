// Schedules read from the calendar rather than the week (core.ts `ScheduleForm`): "monthly" (a date, the last day, the first
// Monday, the last working day; of each month, or of every 2nd, 3rd, 6th or 12th counted from one), "weeks" (every N weeks, counted
// from a date) and "once" (one date). Here a form becomes days;
// core.ts turns a day and a time into an instant in the routine's zone, so 09:00 stays 09:00 across daylight saving, and the
// host is given the exact dates (`calendarSlots`). Pure: no DOM, no storage, no clock.
import { sayDate } from "@mini/sdk/days";
import { saidAt } from "./saidClock";
import type { ScheduleForm } from "./core";

export type CalendarKind = "monthly" | "weeks" | "once";
export const CALENDAR_KINDS: readonly CalendarKind[] = ["monthly", "weeks", "once"];
export const isCalendarKind = (k: unknown): k is CalendarKind => CALENDAR_KINDS.includes(k as CalendarKind);

export interface Day { y: number; m: number; d: number }

/** Which day of a month: a date, its last day, the nth (-1: last) of a weekday, or the first or last day from Monday to Friday. */
export type MonthOn =
  | { by: "date"; day: number }
  | { by: "last" }
  | { by: "weekday"; nth: Nth; wd: number }
  | { by: "workday"; nth: 1 | -1 };
export type Nth = 1 | 2 | 3 | 4 | -1;

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const NTH: ReadonlyMap<string, Nth> = new Map([["first", 1], ["second", 2], ["third", 3], ["fourth", 4], ["last", -1]]);
const nthName = (n: Nth): string => [...NTH].find(([, k]) => k === n)?.[0] ?? "";
export const dayName = (wd: number): string => DAY_NAMES[wd] ?? "";
/** The most weeks between two runs: a year. */
export const MAX_WEEKS = 52;
/** The months between two runs of `monthly`: only what a year divides into, so it is the same months every year. */
export const MONTH_STEPS: readonly number[] = [1, 2, 3, 6, 12];
const DAY_MS = 86_400_000;

/** The day of the month as a routine keeps it, in words an agent can write too: "15", "last day", "first monday", "last working day". */
export function readMonthOn(v: unknown): MonthOn | null {
  if (typeof v === "number") v = String(v);
  if (typeof v !== "string" || v.length > 40) return null;
  const s = v.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(on )?the /, "");
  const date = /^(\d{1,2})(st|nd|rd|th)?$/.exec(s);
  if (date) { const day = Number(date[1]); return day >= 1 && day <= 31 ? { by: "date", day } : null; }
  if (s === "last" || s === "last day") return { by: "last" };
  if (s === "first day") return { by: "date", day: 1 };
  const [first = "", ...rest] = s.split(" ");
  const nth = NTH.get(first), what = rest.join(" ");
  if (nth === undefined) return null;
  if (/^(working day|workday|weekday)$/.test(what)) return nth === 1 || nth === -1 ? { by: "workday", nth } : null;
  const wd = DAY_NAMES.findIndex((n) => n.toLowerCase() === what);
  return wd < 0 ? null : { by: "weekday", nth, wd };
}

export function writeMonthOn(o: MonthOn): string {
  switch (o.by) {
    case "date": return String(o.day);
    case "last": return "last day";
    case "workday": return `${nthName(o.nth)} working day`;
    default: return `${nthName(o.nth)} ${dayName(o.wd).toLowerCase()}`;
  }
}

/** "2027-01-04", a day that exists. */
export function readDay(v: unknown): Day | null {
  const p = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!p) return null;
  const c = { y: Number(p[1]), m: Number(p[2]), d: Number(p[3]) };
  return c.y >= 2000 && c.y <= 2199 && c.m >= 1 && c.m <= 12 && c.d >= 1 && c.d <= monthLength(c.y, c.m) ? c : null;
}

/** The most days a month can have: 29 for February. */
const longest = (m: number) => monthLength(2028, m);
const monthLength = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const num = (c: Day) => Math.floor(Date.UTC(c.y, c.m - 1, c.d) / DAY_MS);
const dayOf = (n: number): Day => { const t = new Date(n * DAY_MS); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
/** 0 is Sunday. */
export const weekdayOf = (c: Day): number => (((num(c) + 4) % 7) + 7) % 7;

/** The day of the month `on` names in that month. A date the month does not have is its last day, so no month is left out. */
export function dayInMonth(on: MonthOn, y: number, m: number): number {
  const last = monthLength(y, m);
  switch (on.by) {
    case "date": return Math.min(on.day, last);
    case "last": return last;
    case "workday": {
      const step = on.nth === 1 ? 1 : -1;
      let d = on.nth === 1 ? 1 : last;
      while ([0, 6].includes(weekdayOf({ y, m, d }))) d += step;
      return d;
    }
    default: {
      if (on.nth === -1) return last - ((weekdayOf({ y, m, d: last }) - on.wd + 7) % 7);
      return 1 + ((on.wd - weekdayOf({ y, m, d: 1 }) + 7) % 7) + (on.nth - 1) * 7;
    }
  }
}

/** How many months apart the runs of a `monthly` form are. One made before there was a choice has no `every`: each month. */
export const monthStep = (f: ScheduleForm): number => (f.every === undefined ? 1 : Number(f.every));
/** The months counted from year 0, so that they can be stepped through over a year's end. */
const monthNo = (c: Pick<Day, "y" | "m">): number => c.y * 12 + c.m - 1;
/** The first month a (valid) `monthly` form may run in, and how many lie between two. A form for each month has no first one. */
function monthsOf(f: ScheduleForm): { step: number; start: number } {
  const step = monthStep(f), day = step > 1 ? readDay(f.date) : null;
  return { step, start: day ? monthNo(day) : 0 };
}
/** The months of the year that a form with more than one month between two runs has: [1, 4, 7, 10]. */
export function monthsIn(step: number, m: number): number[] {
  return Array.from({ length: 12 / step }, (_, i) => ((m - 1) % step) + 1 + i * step);
}

/** Why the form cannot be used, in plain words; null when it can. The time is checked by core.ts, for every kind that has one. */
export function calendarProblem(f: ScheduleForm): string | null {
  switch (f.kind) {
    case "monthly": {
      if (!readMonthOn(f.on)) return "Choose which day of the month.";
      const n = monthStep(f);
      if (!MONTH_STEPS.includes(n)) return "Every 1, 2, 3, 6 or 12 months.";
      return n === 1 || readDay(f.date) ? null : "Choose the month it counts from.";
    }
    case "weeks": {
      const n = Number(f.every);
      if (!Number.isInteger(n) || n < 1 || n > MAX_WEEKS) return `Every 1 to ${MAX_WEEKS} weeks.`;
      return readDay(f.date) ? null : "Choose the day it starts from.";
    }
    case "once": return readDay(f.date) ? null : "Choose the day it runs.";
    default: return null;
  }
}

const dayAt = (on: MonthOn, month: number): Day => { const y = Math.floor(month / 12), m = (month % 12) + 1; return { y, m, d: dayInMonth(on, y, m) }; };

/** The first `n` days on or after `from` that the (valid) form names. */
export function daysFrom(f: ScheduleForm, from: Day, n: number): Day[] {
  const out: Day[] = [];
  if (f.kind === "monthly") {
    const on = readMonthOn(f.on), { step, start } = monthsOf(f);
    for (let at = start + Math.max(0, Math.ceil((monthNo(from) - start) / step)) * step; on && out.length < n; at += step) {
      const c = dayAt(on, at);
      if (num(c) >= num(from)) out.push(c);
    }
    return out;
  }
  const day = readDay(f.date);
  if (!day) return out;
  const start = num(day);
  if (f.kind === "once") return start >= num(from) ? [dayOf(start)] : [];
  const step = Number(f.every) * 7;
  let at = start + Math.max(0, Math.ceil((num(from) - start) / step)) * step;
  for (; out.length < n; at += step) out.push(dayOf(at));
  return out;
}

/** The last `n` days on or before `upTo` that the (valid) form names, latest first. A form that counts from a date has none before it. */
export function daysBack(f: ScheduleForm, upTo: Day, n: number): Day[] {
  const out: Day[] = [];
  if (f.kind === "monthly") {
    const on = readMonthOn(f.on), { step, start } = monthsOf(f);
    for (let at = start + Math.floor((monthNo(upTo) - start) / step) * step; on && at >= start && out.length < n; at -= step) {
      const c = dayAt(on, at);
      if (num(c) <= num(upTo)) out.push(c);
    }
    return out;
  }
  const day = readDay(f.date), start = day ? num(day) : Number.POSITIVE_INFINITY;
  if (start > num(upTo)) return [];
  if (f.kind === "once") return [dayOf(start)];
  const step = Number(f.every) * 7;
  for (let at = start + Math.floor((num(upTo) - start) / step) * step; at >= start && out.length < n; at -= step) out.push(dayOf(at));
  return out;
}

// ---------------------------------------------------------------- words

export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
/** "Tuesday 5 January 2027", "Tuesday, January 5, 2027". */
export const dayWords = (c: Day): string => sayDate(c.d, MONTH_NAMES[c.m - 1] ?? "", c.y, dayName(weekdayOf(c)));

/** "the 15th", "the last day", "the first Monday", "the last working day". */
export function monthOnWords(on: MonthOn): string {
  if (on.by === "date") return `the ${ordinal(on.day)}`;
  if (on.by !== "weekday") return `the ${writeMonthOn(on)}`;
  return `the ${nthName(on.nth)} ${dayName(on.wd)}`;
}

/** A calendar form in words, with its time: "On the 15th of each month at 09:00", "Every 3 months on the first Monday at 09:00", "Every year on 4 May at 09:00", "Every 2 weeks on Tuesday at 09:00". */
export function calendarWords(f: ScheduleForm): string {
  const on = readMonthOn(f.on), day = readDay(f.date);
  if (f.kind === "monthly") {
    if (!on || calendarProblem(f)) return "Not set";
    const n = monthStep(f);
    if (n === 1 || !day) return `On ${monthOnWords(on)} of each month at ${saidAt(f.at)}`;
    if (n < 12) return `Every ${n} months on ${monthOnWords(on)} at ${saidAt(f.at)}`;
    const month = MONTH_NAMES[day.m - 1] ?? "";
    return `Every year on ${on.by === "date" ? sayDate(Math.min(on.day, longest(day.m)), month) : `${monthOnWords(on)} of ${month}`} at ${saidAt(f.at)}`;
  }
  if (!day || calendarProblem(f)) return "Not set";
  if (f.kind === "once") return `Once, on ${dayWords(day)} at ${saidAt(f.at)}`;
  const n = Number(f.every);
  return `${n === 1 ? "Every week" : `Every ${n} weeks`} on ${dayName(weekdayOf(day))} at ${saidAt(f.at)}`;
}

/** What a choice means where a month or a week does not fit it, said under the choice; null when there is nothing to say. */
export function calendarNote(f: ScheduleForm): string | null {
  if (f.kind === "monthly") {
    const on = readMonthOn(f.on), n = monthStep(f), day = n > 1 && !calendarProblem(f) ? readDay(f.date) : null;
    if (day && on?.by === "date") {
      const month = MONTH_NAMES[day.m - 1] ?? "";
      if (n === 12) return on.day <= 28 || (day.m !== 2 && on.day <= longest(day.m)) ? null : day.m === 2 ? "In a year without 29 February it runs on the 28th." : `${month} is shorter, so it runs on its last day.`;
      if (!monthsIn(n, day.m).some((m) => (m === 2 ? 28 : longest(m)) < on.day)) return null;
    }
    if (on?.by === "date" && on.day > 28) return `In shorter months it runs on the last day${on.day === 29 ? ". That is only February, and not in a leap year." : "."}`;
    if (on?.by === "workday") return "Counts Monday to Friday, public holidays included.";
    return null;
  }
  if (f.kind === "once") return "It runs one time, then turns itself off.";
  const day = readDay(f.date);
  return f.kind === "weeks" && day ? `On ${dayName(weekdayOf(day))}s, counted from this day.` : null;
}

// ---------------------------------------------------------------- a bot's words

const COUNTS: ReadonlyMap<string, number> = new Map([["other", 2], ["second", 2], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6]]);
const countOf = (w: string | undefined): number => (w === undefined ? 1 : (COUNTS.get(w) ?? Number(w)));
const NTH_SAID: ReadonlyMap<string, string> = new Map([["1st", "first"], ["2nd", "second"], ["3rd", "third"], ["4th", "fourth"]]);

/**
 * What a bot's schedule says of weeks and months, without its time: "every 2 weeks on Monday", "biweekly", "first Monday of the
 * month", "monthly on the 15th", "quarterly". `weekday`: a day's name, however short, as its number. A bot with such a schedule
 * counts its weeks from one fixed Monday and its months from January (apps/agent/src/core/bot-engine.ts `parseScheduleHint`), so
 * this does too, and the routine runs on the days its bot would. Undefined for what a routine cannot keep in the same way: two days
 * in one, every 4 months, or the 31st, on which a bot leaves out the shorter months. `today`: only for the day the weeks start on.
 */
export function hintDays(words: string, today: Day, weekday: (w: string) => number | undefined): Pick<ScheduleForm, "kind" | "days" | "on" | "every" | "date"> | undefined {
  const other = /^(?:every|each) (?:other|second) ([a-z]+)$/.exec(words), named = other ? weekday(other[1] ?? "") : undefined;
  const week = /^(?:(weekly)|(bi-?weekly|fortnightly)|(?:every|each) (?:(other|second|two|three|four|five|six|\d{1,2}) )?weeks?)(?:(?: on)? ([a-z]+))?$/.exec(words);
  if (week || named !== undefined) {
    const wd = named ?? (week?.[4] ? weekday(week[4]) : 1), n = named !== undefined || week?.[2] ? 2 : countOf(week?.[3]);
    if (wd === undefined || n < 1 || n > MAX_WEEKS) return undefined;
    if (n === 1) return { kind: "days", days: [wd] };
    // Day 4 of 1970 was a Monday, and the weeks from there are numbered.
    const from = num(today), week0 = Math.ceil(Math.floor((from - 4) / 7) / n) * n, day = (k: number) => 4 + k * 7 + ((wd + 6) % 7);
    const c = dayOf(day(week0) < from ? day(week0 + n) : day(week0));
    return { kind: "weeks", every: n, date: dayText(c) };
  }
  const every = /^(?:(monthly)|(quarterly|(?:every|each) quarter)|(?:every|each) (?:(other|second|two|three|four|five|six|\d{1,2}) )?months?)(?: on)?(?: the)?(?: (.+))?$/.exec(words);
  const of = every ? null : /^(?:on )?(?:the |every |each )?(.+?) (?:of )?(?:the|each|every) (month|quarter)$/.exec(words);
  if (!every && !of) return undefined;
  const step = every?.[2] || of?.[2] === "quarter" ? 3 : countOf(every?.[3]), said = (every ? every[4] : of?.[1]) ?? "1st";
  const [nth = "", what = "", ...more] = said.split(" "), wd = more.length ? undefined : weekday(what);
  const on = readMonthOn(wd === undefined ? said : `${NTH_SAID.get(nth) ?? nth} ${dayName(wd)}`);
  if (!on || !MONTH_STEPS.includes(step) || on.by === "workday" || /^\d+$/.test(said) || (on.by === "date" && on.day > 28) || (on.by === "last" && (step > 1 || said !== "last day"))) return undefined;
  return { kind: "monthly", on: writeMonthOn(on), ...(step > 1 ? { every: step, date: `${today.y}-01-01` } : {}) };
}
const dayText = (c: Day): string => `${c.y}-${String(c.m).padStart(2, "0")}-${String(c.d).padStart(2, "0")}`;

// ---------------------------------------------------------------- once

/** Shown on a one-time routine whose time went by without a run. */
export const missedOnce = (when: string): string => `Missed: Mini could not run it on ${when}.`;
