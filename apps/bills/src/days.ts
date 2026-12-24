// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

export type Unit = "day" | "week" | "month" | "year";

import { addDays, dayOfMonth, dayParts as parts, daysBetween, daysInMonth as lastOf, isDay, lastDayOf, localDay, monthOf, MONTHS, padDay as pad } from "@mini/sdk/days";
export { addDays, dayOfMonth, daysBetween, isDay, lastDayOf, localDay, monthOf };

/** Months from `a` to `b`, by their names alone. */
export const monthsBetween = (a: string, b: string): number => { const [y1, m1] = parts(a), [y2, m2] = parts(b); return (y2 - y1) * 12 + m2 - m1; };

/** The month `n` months after the one `day` is in, on the day `on` of it, or on its last day when it has no such day. */
export function monthsOn(day: string, n: number, on = dayOfMonth(day)): string {
  const [y, m] = parts(day);
  const at = y * 12 + (m - 1) + n, year = Math.floor(at / 12), month = at - year * 12 + 1;
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(on, lastOf(year, month)))}`;
}
export const addMonths = (month: string, n: number): string => monthOf(monthsOn(`${month}-01`, n));

const nameOf = (month: string): string => MONTHS[Number(month.slice(5, 7)) - 1] ?? "";
/** "March", with its year when that is not today's. */
export const monthName = (month: string, today: string): string => (month.slice(0, 4) === today.slice(0, 4) ? nameOf(month) : `${nameOf(month)} ${month.slice(0, 4)}`);
/** "2 Nov", with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  const text = `${dayOfMonth(day)} ${nameOf(monthOf(day)).slice(0, 3)}`;
  return Math.abs(daysBetween(day, today)) > 300 ? `${text} ${day.slice(0, 4)}` : text;
}
/** A sentence with its short dates written out, for a screen reader: "was due 22 December". */
export const spokenDates = (text: string): string => text.replace(/\b(\d{1,2} )([A-Z][a-z]{2})\b/g, (all, day: string, short: string) => { const m = MONTHS.find((x) => x.startsWith(short)); return m ? day + m : all; });
/** "2 November 2026". */
export const fullDate = (day: string): string => `${dayOfMonth(day)} ${nameOf(monthOf(day))} ${day.slice(0, 4)}`;

/** When a payment is: "today", "tomorrow, 25 Dec", "in 3 days, 27 Dec", and past two weeks the date alone. */
export function whenText(day: string, today: string): string {
  const n = daysBetween(today, day), date = dateText(day, today);
  if (n === 0) return "today";
  if (n === 1) return `tomorrow, ${date}`;
  return n > 1 && n <= 14 ? `in ${n} days, ${date}` : date;
}

/** Orders two days, or anything else written so that its text sorts. An absent one comes first. */
export const compareDays = (a = "", b = ""): number => (a < b ? -1 : a > b ? 1 : 0);

/** "every week", "every 3 months". */
export const rhythmText = (every: number, unit: Unit): string => (every === 1 ? `every ${unit}` : `every ${every} ${unit}s`);
