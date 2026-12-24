// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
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

/** The same day of the month `n` months on, or that month's last day when it has no such day (31 January, then 28 February). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = parts(day);
  const at = y * 12 + (m - 1) + n;
  const year = Math.floor(at / 12), month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(Math.min(d, last))}`;
}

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

/** "Friday". */
export const weekday = (day: string): string => WEEKDAYS[new Date(serial(day) * DAY_MS).getUTCDay()] ?? "";

/** "today", "tomorrow", "in 9 days". */
export function aheadText(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}
