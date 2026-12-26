// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { addDays, addMonths, dayParts as parts, daysBetween, isDay, localDay, MONTHS, sayDate, sayDaysOf, weekdayOf } from "@mini/sdk/days";
export { addDays, addMonths, daysBetween, isDay, localDay, weekdayOf as weekday };

const monthName = (day: string): string => MONTHS[parts(day)[1] - 1] ?? "";
export const yearOf = (day: string): string => day.slice(0, 4);

const yearFor = (day: string, today: string): string | undefined => (Math.abs(daysBetween(day, today)) > 300 ? yearOf(day) : undefined);
/** "2 Nov" or "Nov 2", as dates are written where the person is, with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  return sayDate(parts(day)[2], monthName(day).slice(0, 3), yearFor(day, today));
}
/** Two days of one month as `dateText` says one: "3 to 5 Jan", "Jan 3 to 5". */
export const dateSpan = (from: string, to: string, today: string): string => sayDaysOf(parts(from)[2], parts(to)[2], monthName(to).slice(0, 3), yearFor(to, today));
/** "2 November 2026". */
export const fullDate = (day: string): string => sayDate(parts(day)[2], monthName(day), yearOf(day));
/** "Mar 2028": exact enough for something years away. */
export const monthText = (day: string): string => `${monthName(day).slice(0, 3)} ${yearOf(day)}`;

/** "today", "tomorrow", "in 9 days". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}
