// Calendar days and the plain words for them. Pure. A day is `YYYY-MM-DD`; a birthday or a yearly date whose year nobody knows is
// `MM-DD`. A day is counted by its calendar place, never by hours, so a clock change neither skips nor repeats one. The words are
// written here, not by Intl: the worker's runtime has none.

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const SHORT = MONTHS.map((m) => m.slice(0, 3));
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

const LONG = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** A day that exists, from 1800 to 2199: `2027-02-29` is not one. By arithmetic, for this runs for everyone on each look. */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^(18|19|20|21)\d\d-\d\d-\d\d$/.test(v)) return false;
  const [y, m, d] = parts(v);
  return d >= 1 && d <= (LONG[m - 1] ?? 0) && (m !== 2 || d < 29 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)));
}
/** A day of the year, 29 February among them. */
export const isMonthDay = (v: unknown): v is string => typeof v === "string" && /^\d\d-\d\d$/.test(v) && isDay(`2000-${v}`);

export const addDays = (day: string, n: number): string => ofSerial(serial(day) + n);
/** Whole days from `a` to `b`: positive when `b` is later. */
export const daysBetween = (a: string, b: string): number => serial(b) - serial(a);

/** The same day of another month, or its last day when it is shorter. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = parts(day);
  const at = y * 12 + (m - 1) + n, year = Math.floor(at / 12), month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(Math.min(d, last))}`;
}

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

/** "2 Nov", with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  const [y, m, d] = parts(day);
  return Math.abs(daysBetween(day, today)) > 300 ? `${d} ${SHORT[m - 1]} ${y}` : `${d} ${SHORT[m - 1]}`;
}
/** "2 November 1986", or "2 November" for one without its year. */
export function fullDate(date: string): string {
  const year = yearOf(date), md = monthDayOf(date);
  return `${Number(md.slice(3))} ${MONTHS[Number(md.slice(0, 2)) - 1]}${year === undefined ? "" : ` ${year}`}`;
}
export const weekday = (day: string): string => WEEKDAYS[(((serial(day) + 4) % 7) + 7) % 7] ?? "";
/** "Saturday 2 Jan". */
export const weekdayText = (day: string, today: string): string => `${weekday(day)} ${dateText(day, today)}`;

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
