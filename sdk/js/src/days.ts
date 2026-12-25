// Shared calendar day primitives (`YYYY-MM-DD`) for Mini apps and workers (`@mini/sdk/days`).
// Pure with no `Intl` dependency so worker bundles and views share exact calendar arithmetic.

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
export const DAY_MS = 86_400_000;

export const padDay = (n: number, width = 2): string => String(n).padStart(width, "0");

/** The person's own day at `at` (their local date, not UTC's). */
export function localDay(at: number | Date): string {
  const d = at instanceof Date ? at : new Date(at);
  return `${padDay(d.getFullYear(), 4)}-${padDay(d.getMonth() + 1)}-${padDay(d.getDate())}`;
}

export const dayParts = (day: string): [number, number, number] => [
  Number(day.slice(0, 4)),
  Number(day.slice(5, 7)),
  Number(day.slice(8, 10)),
];

/** A day's place in the calendar: the next day is one more. */
export const daySerial = (day: string): number => {
  const [y, m, d] = dayParts(day);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

export const fromDaySerial = (n: number): string => {
  const d = new Date(n * DAY_MS);
  return `${padDay(d.getUTCFullYear(), 4)}-${padDay(d.getUTCMonth() + 1)}-${padDay(d.getUTCDate())}`;
};

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A day that exists (1900–2199): `2027-02-29` is not one. */
export const isDay = (v: unknown): v is string =>
  typeof v === "string" && /^(19|20|21)\d\d-\d\d-\d\d$/.test(v) && fromDaySerial(daySerial(v)) === v;

/** A day that exists, from 1800 to 2199 (birthdays and historical dates). */
export function isHistoricalDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^(18|19|20|21)\d\d-\d\d-\d\d$/.test(v)) return false;
  const [y, m, d] = dayParts(v);
  return d >= 1 && d <= (MONTH_DAYS[m - 1] ?? 0) && (m !== 2 || d < 29 || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)));
}

export const addDays = (day: string, n: number): string => fromDaySerial(daySerial(day) + n);

/** Whole days from `a` to `b`: positive when `b` is later. */
export const daysBetween = (a: string, b: string): number => daySerial(b) - daySerial(a);

/** The same day of the month `n` months on, or that month's last day when it has no such day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = dayParts(day);
  const at = y * 12 + (m - 1) + n;
  const year = Math.floor(at / 12);
  const month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${padDay(year, 4)}-${padDay(month + 1)}-${padDay(Math.min(d, last))}`;
}

export const monthOf = (day: string): string => day.slice(0, 7);
export const dayOfMonth = (day: string): number => Number(day.slice(8, 10));
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const lastDayOf = (month: string): string =>
  `${month}-${padDay(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7))))}`;
export const weekdayOf = (day: string): string => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? "";
