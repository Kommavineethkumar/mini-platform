// Calendar days as `YYYY-MM-DD`, times as `HH:MM`, and the plain words for them. Pure. A day is counted by its calendar place, never
// by hours, so a clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { addDays, addMonths, dayParts as parts, daySerial as serial, daysBetween, isDay, localDay, MONTHS, padDay as pad, sayDate, sayDaysOf, SHORT_MONTHS as SHORT, weekdayOf } from "@mini/sdk/days";
export { addDays, daysBetween, isDay, localDay, MONTHS };
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** The person's own time of day at `at`, as `HH:MM`. */
export function localTime(at: number): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/** The day made of these numbers, or null when there is no such day. */
export function dayOf(year: number, month: number, date: number): string | null {
  const day = `${pad(year, 4)}-${pad(month)}-${pad(date)}`;
  return isDay(day) ? day : null;
}

/** The same date `n` years on; 29 February becomes the 28th in a year without one. */
export function addYears(day: string, n: number): string {
  const [y, m, d] = parts(day);
  return dayOf(y + n, m, d) ?? `${pad(y + n, 4)}-02-28`;
}

/** Whether a date needs its year said, seen from `today`. */
const farOff = (day: string, today: string): boolean => Math.abs(daysBetween(day, today)) > 300;
/** "14 May" or "May 14", as dates are written where the person is. */
export const shortDate = (day: string, year?: string, weekday?: string): string => { const [, m, d] = parts(day); return sayDate(d, SHORT[m - 1] ?? "", year, weekday); };

/** "14 May", with the year once the day alone could be mistaken for another year's. */
export const dateText = (day: string, today: string): string => shortDate(day, farOff(day, today) ? day.slice(0, 4) : undefined);
/** "Friday 14 May": how a day's heading is said. */
export const dayName = (day: string): string => { const [, m, d] = parts(day); return sayDate(d, MONTHS[m - 1] ?? "", undefined, weekdayOf(day)); };
/** "Fri 14 May". */
export const dayTitle = (day: string): string => shortDate(day, undefined, WEEKDAYS[(serial(day) + 4) % 7]);

/** "14 to 21 May", "28 May to 3 June 2028", "14 May": the months in full, the year only when it is far off. */
export function rangeText(from: string, to: string, today: string): string {
  const [y1, m1, d1] = parts(from), [y2, m2, d2] = parts(to);
  const year = y1 !== y2 || farOff(from, today) ? y2 : undefined, month = MONTHS[m2 - 1] ?? "", last = sayDate(d2, month, year);
  if (from === to) return last;
  return y1 === y2 && m1 === m2 ? sayDaysOf(d1, d2, month, year) : `${sayDate(d1, MONTHS[m1 - 1] ?? "", y1 === y2 ? undefined : y1)} to ${last}`;
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The months of the calendar that are over between two days: 31 December to 31 May is five. */
function wholeMonths(a: string, b: string): number {
  const [y1, m1] = parts(a), [y2, m2] = parts(b), n = (y2 - y1) * 12 + m2 - m1;
  return addMonths(a, n) > b ? n - 1 : n;
}
const longSpan = (months: number): string => (months < 24 ? count(months, "month") : count(Math.floor(months / 12), "year"));

/** "today", "tomorrow", "in 9 days", "in 7 weeks", "in 5 months". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day), months = wholeMonths(today, day);
  if (n <= 0) return "today";
  if (n === 1) return "tomorrow";
  if (n < 28) return `in ${n} days`;
  return `in ${months < 3 ? count(Math.floor(n / 7), "week") : longSpan(months)}`;
}
/** "yesterday", "3 days ago", "5 weeks ago", "4 months ago", "2 years ago". */
export function agoText(day: string, today: string): string {
  const n = daysBetween(day, today);
  if (n <= 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  return `${n < 70 ? count(Math.floor(n / 7), "week") : longSpan(wholeMonths(day, today))} ago`;
}
