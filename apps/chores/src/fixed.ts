// A round that keeps its day: "every Monday", "every 2 weeks on Friday", "every month on the 15th". Pure.
//
// Without one the next time counts from the day it was done, so what is done late moves. With one, the day it was done says only which
// time it was for: the day meant that came last, or the next one when that is near enough that it was done early. Which weeks are the
// ones of a chore every two weeks follows from that too, so doing it in the right week puts it right, and nothing else is kept.
import { addDays, addMonths, dayParts, daysBetween, isDay, type Unit, WEEKDAY_NAMES, weekdayNumber } from "./days";

/** `day`: 1 for Monday to 7 for Sunday, or 1 to 31 of the month, where a day a month does not have is its last. `from`: the first time, for a
 *  chore nobody has done yet. */
export interface Fixed { unit: "week" | "month"; day: number; from?: string }

/** Only one that fits the unit counts: an app of the version before keeps the field and may change the unit beside it. */
export function readFixed(v: unknown, unit: Unit): Fixed | undefined {
  const f = v as Partial<Fixed> | null | undefined;
  if (typeof f !== "object" || f === null || f.unit !== unit || !Number.isInteger(f.day) || (f.day as number) < 1 || (f.day as number) > (unit === "week" ? 7 : 31)) return undefined;
  return { unit: f.unit, day: f.day as number, ...(isDay(f.from) ? { from: f.from } : {}) };
}

const firstOfMonth = (day: string, on = 0): string => `${addMonths(`${day.slice(0, 8)}01`, on).slice(0, 8)}01`;
const inMonth = (first: string, day: number): string => { const last = addDays(addMonths(first, 1), -1); return `${first.slice(0, 8)}${String(Math.min(day, dayParts(last)[2])).padStart(2, "0")}`; };

/** The first day meant on `day` or after it. */
export function firstOn(f: Fixed, day: string): string {
  if (f.unit === "week") return addDays(day, (f.day - weekdayNumber(day) + 7) % 7);
  const here = inMonth(firstOfMonth(day), f.day);
  return here >= day ? here : inMonth(firstOfMonth(day, 1), f.day);
}
/** The last day meant on `day` or before it. */
export function lastOn(f: Fixed, day: string): string {
  const next = firstOn(f, day);
  return next === day ? day : f.unit === "week" ? addDays(next, -7) : inMonth(firstOfMonth(next, -1), f.day);
}
/** Done this many days ahead, it was that one that was done. One week is short: on the Thursday before it, last Monday's is late and next Monday's still comes. */
const early = (f: Fixed, every: number): number => (f.unit === "week" ? (every === 1 ? 2 : 3) : every === 1 ? 7 : 14);
/** The next time, after it was done on `last`. */
export function nextOn(f: Fixed, every: number, last: string): string {
  const next = firstOn(f, last), ahead = daysBetween(last, next) <= early(f, every);
  if (f.unit === "week") return addDays(next, 7 * (ahead ? every : every - 1));
  return inMonth(firstOfMonth(next, ahead ? every : every - 1), f.day);
}

// ---------------------------------------------------------------- in words

const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/** "Monday", "the 15th", "the last day". */
export const dayWords = (f: Fixed): string => (f.unit === "week" ? WEEKDAY_NAMES[f.day - 1] ?? "" : f.day === 31 ? "the last day" : `the ${ordinal(f.day)}`);
/** What can be chosen for a unit. */
export const daysOf = (unit: Unit): string[] => (unit === "week" || unit === "month" ? Array.from({ length: unit === "week" ? 7 : 31 }, (_, i) => dayWords({ unit, day: i + 1 })) : []);

/** Reads "Monday", "mon", "the 15th", "15" or "last day", or null when it is not a day of that unit. */
export function readDayWords(text: string, unit: Unit): Fixed | null {
  const s = text.trim().toLowerCase().replace(/^the /, "");
  if (unit === "week") {
    const m = /^(mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?$/.exec(s), at = m ? WEEKDAY_NAMES.findIndex((d) => d.toLowerCase().startsWith(s.slice(0, 3))) : -1;
    return at < 0 ? null : { unit, day: at + 1 };
  }
  if (unit !== "month") return null;
  if (/^last(?: day)?$/.test(s)) return { unit, day: 31 };
  const n = Number(/^(\d{1,2})(?:st|nd|rd|th)?$/.exec(s)?.[1] ?? 0);
  return n >= 1 && n <= 31 ? { unit, day: n } : null;
}
