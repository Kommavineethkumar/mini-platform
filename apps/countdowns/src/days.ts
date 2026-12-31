// Calendar days, times of day and the plain words for them. Pure. A day is `YYYY-MM-DD` and a time `HH:MM`, both on the person's own
// clock. Days are counted by their calendar place, never by hours, so a clock change neither skips nor repeats one. The words are
// written here, not by Intl: the worker's runtime has none.
import { sayDate } from "@mini/sdk/days";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const DAY_MS = 86_400_000;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export const dayOf = (y: number, m: number, d: number): string => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
/** The person's own day at `at` (their local date, not UTC's). */
export function localDay(at: number): string {
  const d = new Date(at);
  return dayOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
export const parts = (day: string): [number, number, number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
const serial = (day: string): number => { const [y, m, d] = parts(day); return Date.UTC(y, m - 1, d) / DAY_MS; };
const ofSerial = (n: number): string => { const d = new Date(n * DAY_MS); return dayOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };
const monthDays = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** A day that exists, from 1800 to 2199. */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^(18|19|20|21)\d\d-\d\d-\d\d$/.test(v)) return false;
  const [y, m, d] = parts(v);
  return m >= 1 && m <= 12 && d >= 1 && d <= monthDays(y, m);
}
export const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export const addDays = (day: string, n: number): string => ofSerial(serial(day) + n);
/** Whole days from `a` to `b`: positive when `b` is later. */
export const daysBetween = (a: string, b: string): number => serial(b) - serial(a);
/** 0 is Sunday. */
export const weekdayOf = (day: string): number => (((serial(day) + 4) % 7) + 7) % 7;

/** The days from Monday to Friday after `a`, up to and with `b`. */
export function workingDays(a: string, b: string): number {
  const n = Math.max(0, daysBetween(a, b)), first = weekdayOf(a);
  let count = Math.floor(n / 7) * 5;
  for (let i = 1; i <= n % 7; i++) { const w = (first + i) % 7; if (w !== 0 && w !== 6) count++; }
  return count;
}

/** The same day of another month, or its last day when it is shorter. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = parts(day), at = y * 12 + (m - 1) + n, year = Math.floor(at / 12), month = at - year * 12 + 1;
  return dayOf(year, month, Math.min(d, monthDays(year, month)));
}
/** The day a yearly date falls on in `year`. 29 February falls on the 28th when the year has none. */
export function dayInYear(date: string, year: number): string {
  const [, m, d] = parts(date);
  return dayOf(year, m, Math.min(d, monthDays(year, m)));
}
/** The first day on or after `from` that a yearly date falls on, and never before the date itself: a wedding in two years has no first
 *  anniversary next summer. 29 February may have been kept as the next one there is, and is still counted to in the years before it. */
export function nextYearly(date: string, from: string): string {
  if (date >= from && !date.endsWith("-02-29")) return date;
  const year = parts(from)[0], day = dayInYear(date, year);
  return day >= from ? day : dayInYear(date, year + 1);
}

/** The first day on or after `from` of a date that comes every week or month. A month without the day has its last one instead. */
export function nextEvery(date: string, every: "week" | "month", from: string): string {
  if (date >= from) return date;
  if (every === "week") return addDays(date, Math.ceil(daysBetween(date, from) / 7) * 7);
  const [y1, m1] = parts(date), [y2, m2] = parts(from), n = (y2 - y1) * 12 + (m2 - m1), day = addMonths(date, n);
  return day >= from ? day : addMonths(date, n + 1);
}

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "1 year, 2 months, 3 days" between two days, by the calendar. Empty for the same day. */
export function spanText(a: string, b: string): string {
  const [y1, m1] = parts(a), [y2, m2] = parts(b);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (addMonths(a, months) > b) months--;
  const years = Math.floor(months / 12), rest = months % 12, days = daysBetween(addMonths(a, months), b);
  return [years && plural(years, "year"), rest && plural(rest, "month"), days && plural(days, "day")].filter(Boolean).join(", ");
}

/** "14 March 2027" or "March 14, 2027", as dates are written where the person is. */
export const fullDate = (day: string): string => { const [y, m, d] = parts(day); return sayDate(d, MONTHS[m - 1] ?? "", y); };
/** "Sunday 14 March", with its year when that is not this one. */
export function dateText(day: string, today: string): string {
  const [y, m, d] = parts(day);
  return sayDate(d, MONTHS[m - 1] ?? "", y === parts(today)[0] ? undefined : y, WEEKDAYS[weekdayOf(day)]);
}
/** "14 Mar", with its year when that is not this one. */
export const shortText = (day: string, today: string): string => { const [y, m, d] = parts(day); return sayDate(d, (MONTHS[m - 1] ?? "").slice(0, 3), y === parts(today)[0] ? undefined : y); };
/** "5 pm", "5:30 pm". */
export function timeText(time: string): string {
  const h = Number(time.slice(0, 2)), m = time.slice(3);
  return `${h % 12 || 12}${m === "00" ? "" : `:${m}`} ${h < 12 ? "am" : "pm"}`;
}
/** The moment a day and time are, on this computer's clock. */
export const momentOf = (day: string, time: string): number => { const [y, m, d] = parts(day); return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3))).getTime(); };
