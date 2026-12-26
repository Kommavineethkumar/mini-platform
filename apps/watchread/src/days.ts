// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { sayDate } from "@mini/sdk/days";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS = 86_400_000;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The person's own day at `at` (their local date, not UTC's). */
export function localDay(at: number): string {
  const d = new Date(at);
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const parts = (day: string): [number, number, number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
/** A day's place in the calendar: the next day is one more. */
const serial = (day: string): number => { const [y, m, d] = parts(day); return Date.UTC(y, m - 1, d) / DAY_MS; };
const ofSerial = (n: number): string => { const d = new Date(n * DAY_MS); return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

/** A day that exists: `2027-02-29` is not one. */
export const isDay = (v: unknown): v is string => typeof v === "string" && /^(19|20|21)\d\d-\d\d-\d\d$/.test(v) && ofSerial(serial(v)) === v;

export const addDays = (day: string, n: number): string => ofSerial(serial(day) + n);
/** Whole days from `a` to `b`: positive when `b` is later. */
export const daysBetween = (a: string, b: string): number => serial(b) - serial(a);
export const yearOf = (day: string): number => parts(day)[0];

const monthName = (day: string): string => MONTHS[parts(day)[1] - 1] ?? "";
/** "2 Nov" or "Nov 2", as dates are written where the person is. */
export const shortDate = (day: string, year?: number): string => sayDate(parts(day)[2], monthName(day).slice(0, 3), year);
/** "today", "yesterday", "2 Nov", and with its year once that is not this one. */
export function dateText(day: string, today: string): string {
  const ago = daysBetween(day, today);
  return ago === 0 ? "today" : ago === 1 ? "yesterday" : shortDate(day, yearOf(day) === yearOf(today) ? undefined : yearOf(day));
}
/** Days after it came out that this is still worth saying. */
const OUT_NEWS = 30;
/** "out 14 Mar", "out tomorrow", "out today", "out since 14 Mar"; nothing once that is old news. */
export function outText(day: string, today: string): string {
  const until = daysBetween(today, day), when = shortDate(day, yearOf(day) === yearOf(today) ? undefined : yearOf(day));
  return until > 1 ? `out ${when}` : until === 1 ? "out tomorrow" : until === 0 ? "out today" : until >= -OUT_NEWS ? `out since ${when}` : "";
}
/** Days before its last one from which that is pressing. */
export const LAST_WEEKS = 14;
/** "until 14 Mar", "until tomorrow", "last day today"; for what is given back "due back 14 Mar", "was due back 14 Mar". Nothing once a film has been gone for long. */
export function lastText(day: string, today: string, back: boolean): string {
  const left = daysBetween(today, day), when = shortDate(day, yearOf(day) === yearOf(today) ? undefined : yearOf(day));
  const near = left === 0 ? "today" : left === 1 ? "tomorrow" : when;
  if (back) return left < 0 ? `was due back ${when}` : `due back ${near}`;
  return left === 0 ? "last day today" : left > 0 ? `until ${near}` : left >= -OUT_NEWS ? `was there until ${when}` : "";
}
/** "in 12 days", for a day that has not come. */
export const untilText = (day: string, today: string): string => { const n = daysBetween(today, day); return n === 1 ? "tomorrow" : `in ${n} days`; };
/** "2 November 2026". */
export const fullDate = (day: string): string => sayDate(parts(day)[2], monthName(day), yearOf(day));

/**
 * Days as other programs write them in a file: 2026-03-12, 2026/03/12, 12 Mar 2026, March 12, 2026, 12.03.2026. Null when it is not a
 * day, "unclear" for 03/12/2026, which is two different days.
 */
export function readDay(text: string): string | "unclear" | null {
  const t = text.trim().slice(0, 40).replace(/[T ,]+\d{1,2}:\d\d.*$/, "");
  const make = (y: number, m: number, d: number) => { const day = `${pad(y, 4)}-${pad(m)}-${pad(d)}`; return isDay(day) ? day : null; };
  const month = (w = "") => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === w.slice(0, 3).toLowerCase()) + 1;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return make(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (m) return make(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(t);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])], dayFirst = make(y, b, a), monthFirst = make(y, a, b);
    return dayFirst && monthFirst && dayFirst !== monthFirst ? "unclear" : dayFirst ?? monthFirst;
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(t);
  if (m) return make(Number(m[3]), month(m[2]), Number(m[1]));
  m = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(t);
  return m ? make(Number(m[3]), month(m[1]), Number(m[2])) : null;
}
