// Calendar days as `YYYY-MM-DD`, times as `HH:MM`, and the plain words for them. Pure. A day is counted by its calendar place, never
// by hours, so a clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { addDays, dayParts as parts, daySerial as serial, daysBetween, isDay, localDay, MONTHS, padDay as pad, SHORT_MONTHS as SHORT, weekdayOf } from "@mini/sdk/days";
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
export const shortDate = (day: string): string => { const [, m, d] = parts(day); return `${d} ${SHORT[m - 1]}`; };

/** "14 May", with the year once the day alone could be mistaken for another year's. */
export const dateText = (day: string, today: string): string => (farOff(day, today) ? `${shortDate(day)} ${day.slice(0, 4)}` : shortDate(day));
/** "Friday 14 May": how a day's heading is said. */
export const dayName = (day: string): string => { const [, m, d] = parts(day); return `${weekdayOf(day)} ${d} ${MONTHS[m - 1]}`; };
/** "Fri 14 May". */
export const dayTitle = (day: string): string => `${WEEKDAYS[(serial(day) + 4) % 7]} ${shortDate(day)}`;

/** "14 to 21 May", "28 May to 3 June 2028", "14 May": the months in full, the year only when it is far off. */
export function rangeText(from: string, to: string, today: string): string {
  const [y1, m1, d1] = parts(from), [y2, m2, d2] = parts(to);
  const year = y1 !== y2 || farOff(from, today) ? ` ${y2}` : "";
  if (from === to) return `${d2} ${MONTHS[m2 - 1]}${year}`;
  const first = y1 !== y2 ? `${d1} ${MONTHS[m1 - 1]} ${y1}` : m1 !== m2 ? `${d1} ${MONTHS[m1 - 1]}` : `${d1}`;
  return `${first} to ${d2} ${MONTHS[m2 - 1]}${year}`;
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "today", "tomorrow", "in 9 days", "in 7 weeks", "in 5 months". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n <= 0) return "today";
  if (n === 1) return "tomorrow";
  if (n < 28) return `in ${n} days`;
  if (n < 90) return `in ${count(Math.floor(n / 7), "week")}`;
  return `in ${n < 700 ? count(Math.floor(n / 30.4), "month") : count(Math.floor(n / 365), "year")}`;
}
/** "yesterday", "3 days ago", "5 weeks ago", "4 months ago", "2 years ago". */
export function agoText(day: string, today: string): string {
  const n = daysBetween(day, today);
  if (n <= 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  if (n < 70) return `${count(Math.floor(n / 7), "week")} ago`;
  return `${n < 700 ? count(Math.floor(n / 30.4), "month") : count(Math.floor(n / 365), "year")} ago`;
}
