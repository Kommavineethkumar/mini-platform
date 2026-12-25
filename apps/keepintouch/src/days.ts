// Calendar days and the plain words for them. Pure. A day is `YYYY-MM-DD`; a birthday or a yearly date whose year nobody knows is
// `MM-DD`. A day is counted by its calendar place, never by hours, so a clock change neither skips nor repeats one. The words are
// written here, not by Intl: the worker's runtime has none.

import { addDays, addMonths, dayParts as parts, daySerial as serial, daysBetween, isHistoricalDay as isDay, localDay, MONTHS, padDay as pad, sayDate, SHORT_MONTHS as SHORT } from "@mini/sdk/days";
export { addDays, addMonths, daysBetween, isDay, localDay, MONTHS };
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** A day of the year, 29 February among them. */
export const isMonthDay = (v: unknown): v is string => typeof v === "string" && /^\d\d-\d\d$/.test(v) && isDay(`2000-${v}`);

// ---------------------------------------------------------------- dates that come round

/** The `MM-DD` of a date with or without its year. */
export const monthDayOf = (date: string): string => date.slice(-5);
export const yearOf = (date: string): number | undefined => (date.length === 10 ? Number(date.slice(0, 4)) : undefined);
export const isLeapDay = (date: string): boolean => monthDayOf(date) === "02-29";

/** The day a yearly date falls on in `year`. 29 February falls on the 28th when the year has none. */
export function dayInYear(date: string, year: number): string {
  const day = `${pad(year, 4)}-${monthDayOf(date)}`;
  return isDay(day) ? day : `${pad(year, 4)}-02-28`;
}
/** The first day on or after `from` that a yearly date falls on. */
export function nextYearly(date: string, from: string): string {
  const year = Number(from.slice(0, 4)), day = dayInYear(date, year);
  return day >= from ? day : dayInYear(date, year + 1);
}

// ---------------------------------------------------------------- how often to talk

export const RHYTHMS = [
  { id: "week", text: "every week", days: 7, months: 0 },
  { id: "2weeks", text: "every 2 weeks", days: 14, months: 0 },
  { id: "month", text: "every month", days: 0, months: 1 },
  { id: "3months", text: "every 3 months", days: 0, months: 3 },
  { id: "6months", text: "every 6 months", days: 0, months: 6 },
  { id: "year", text: "every year", days: 0, months: 12 },
] as const;
export type Every = (typeof RHYTHMS)[number]["id"];
const rhythm = (every: Every) => RHYTHMS.find((r) => r.id === every) ?? RHYTHMS[2];
export const isEvery = (v: unknown): v is Every => RHYTHMS.some((r) => r.id === v);
export const everyText = (every: Every): string => rhythm(every).text;
export const afterRhythm = (day: string, every: Every): string => { const r = rhythm(every); return r.days ? addDays(day, r.days) : addMonths(day, r.months); };

// ---------------------------------------------------------------- in words

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "2 Nov" or "Nov 2", as dates are written where the person is, with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string, weekday?: string): string {
  const [y, m, d] = parts(day);
  return sayDate(d, SHORT[m - 1] ?? "", Math.abs(daysBetween(day, today)) > 300 ? y : undefined, weekday);
}
/** "2 November 1986", or "2 November" for one without its year. */
export function fullDate(date: string): string {
  const year = yearOf(date), md = monthDayOf(date);
  return sayDate(Number(md.slice(3)), MONTHS[Number(md.slice(0, 2)) - 1] ?? "", year);
}
export const weekday = (day: string): string => WEEKDAYS[(((serial(day) + 4) % 7) + 7) % 7] ?? "";
/** "Saturday 2 Jan". */
export const weekdayText = (day: string, today: string): string => dateText(day, today, weekday(day));

/** "today", "tomorrow", "in 9 days". */
export const inDays = (day: string, today: string): string => { const n = daysBetween(today, day); return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`; };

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
