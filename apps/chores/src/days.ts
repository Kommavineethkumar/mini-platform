// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

import { addDays, addMonths, beginsWithDate, dayParts as parts, daysBetween, isDay, localDay, MONTHS, sayDate, sayDaysOf, SHORT_MONTHS as SHORT, spokenDates, weekdayOf } from "@mini/sdk/days";
export { addDays, addMonths, beginsWithDate, daysBetween, isDay, localDay, MONTHS, spokenDates, weekdayOf as weekday };
export { parts as dayParts };
export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** 1 for Monday to 7 for Sunday. */
export const weekdayNumber = (day: string): number => WEEKDAY_NAMES.indexOf(weekdayOf(day)) + 1;
export type Unit = "day" | "week" | "month" | "year";
export const monthOf = (day: string): number => parts(day)[1];

export function addRhythm(day: string, every: number, unit: Unit): string {
  if (unit === "day") return addDays(day, every);
  if (unit === "week") return addDays(day, every * 7);
  return addMonths(day, unit === "month" ? every : every * 12);
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "2 Nov" or "Nov 2", as dates are written where the person is, with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  const [y, m, d] = parts(day);
  return sayDate(d, SHORT[m - 1] ?? "", Math.abs(daysBetween(day, today)) > 300 ? y : undefined);
}
/** "Mon 28 Dec". */
export function weekdayDate(day: string): string { const [, m, d] = parts(day); return sayDate(d, SHORT[m - 1] ?? "", undefined, weekdayOf(day).slice(0, 3)); }
/** "Mon 28 Dec", where the words for a day count from today and leave its date out: "in 9 days". "" where they say the date, or it is today. */
export function dateBeside(day: string | undefined, today: string, words: string): string {
  return !day || day === today || words.includes(dateText(day, today)) ? "" : weekdayDate(day);
}
/** "2 November 2026". */
export function fullDate(day: string): string { const [y, m, d] = parts(day); return sayDate(d, MONTHS[m - 1] ?? "", y); }
/** "31 December to 6 January" */
export function spanText(from: string, to: string): string {
  const [, m1, d1] = parts(from), [, m2, d2] = parts(to);
  const end = MONTHS[m2 - 1] ?? "";
  return m1 === m2 ? sayDaysOf(d1, d2, end) : `${sayDate(d1, MONTHS[m1 - 1] ?? "")} to ${sayDate(d2, end)}`;
}

/** "today", "3 days ago", "5 weeks ago", "4 months ago", "2 years ago". */
export function agoText(day: string, today: string): string {
  const n = daysBetween(day, today);
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${count(Math.floor(n / 7), "week")} ago`;
  const months = Math.max(2, wholeMonths(day, today));
  return `${months < 24 ? count(months, "month") : count(Math.floor(months / 12), "year")} ago`;
}
function wholeMonths(a: string, b: string): number {
  const [y1, m1] = parts(a), [y2, m2] = parts(b);
  const n = (y2 - y1) * 12 + (m2 - m1);
  return addMonths(a, n) > b ? n - 1 : n;
}

/** "today", "tomorrow", "in 9 days", and past two weeks the date itself: "12 Jan". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n <= 0) return "today";
  if (n === 1) return "tomorrow";
  return n < 14 ? `in ${n} days` : dateText(day, today);
}

/** How long a gap of `days` is, as a rhythm: "every 4 months". */
export function gapText(days: number): string {
  const every = (n: number, unit: Unit) => rhythmText(Math.max(1, Math.round(n)), unit);
  if (days < 14) return days % 7 === 0 ? every(days / 7, "week") : every(days, "day");
  if (days < 26) return every(days / 7, "week");
  const months = days / 30.44;
  if (months < 1.25) return every(1, "month");
  if (days < 60) return every(days / 7, "week");
  return months < 23.5 ? (Math.round(months) === 12 ? every(1, "year") : every(months, "month")) : every(months / 12, "year");
}

/** "every week", "every 3 months". */
export const rhythmText = (every: number, unit: Unit): string => (every === 1 ? `every ${unit}` : `every ${every} ${unit}s`);

/** "April to October", "November to February", or "March, June and September" when the months do not follow each other. */
export function monthsText(months: readonly number[]): string {
  const has = new Set(months);
  const firsts = months.filter((m) => !has.has(m === 1 ? 12 : m - 1));
  const name = (m: number) => MONTHS[m - 1] ?? "";
  const first = firsts[0];
  if (months.length > 2 && firsts.length === 1 && first !== undefined) return `${name(first)} to ${name(((first + months.length - 2) % 12) + 1)}`;
  const names = months.map(name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join("");
}

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
