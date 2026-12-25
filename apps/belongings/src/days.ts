// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { addDays, addMonths, dayParts as parts, daysBetween, isDay, localDay, MONTHS, weekdayOf } from "@mini/sdk/days";
export { addDays, addMonths, daysBetween, isDay, localDay, weekdayOf as weekday };

const monthName = (day: string): string => MONTHS[parts(day)[1] - 1] ?? "";
export const yearOf = (day: string): string => day.slice(0, 4);

/** "2 Nov", with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  const short = `${parts(day)[2]} ${monthName(day).slice(0, 3)}`;
  return Math.abs(daysBetween(day, today)) > 300 ? `${short} ${yearOf(day)}` : short;
}
/** "2 November 2026". */
export const fullDate = (day: string): string => `${parts(day)[2]} ${monthName(day)} ${yearOf(day)}`;
/** "Mar 2028": exact enough for something years away. */
export const monthText = (day: string): string => `${monthName(day).slice(0, 3)} ${yearOf(day)}`;

/** "today", "tomorrow", "in 9 days". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}
