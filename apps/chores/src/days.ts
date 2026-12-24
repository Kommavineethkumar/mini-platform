// Calendar days as `YYYY-MM-DD` and the plain words for them. Pure. A day is counted by its calendar place, never by hours, so a
// clock change neither skips nor repeats one. The words are written here, not by Intl: the worker's runtime has none.

export type Unit = "day" | "week" | "month" | "year";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const SHORT = MONTHS.map((m) => m.slice(0, 3));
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
export const monthOf = (day: string): number => parts(day)[1];

/** The same day of the month `n` months on, or that month's last day when it has no such day (31 January, then 28 February). */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = parts(day);
  const at = y * 12 + (m - 1) + n;
  const year = Math.floor(at / 12), month = at - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month + 1)}-${pad(Math.min(d, last))}`;
}

export function addRhythm(day: string, every: number, unit: Unit): string {
  if (unit === "day") return addDays(day, every);
  if (unit === "week") return addDays(day, every * 7);
  return addMonths(day, unit === "month" ? every : every * 12);
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "2 Nov", with the year once it is far enough away that the day alone could be mistaken for another year's. */
export function dateText(day: string, today: string): string {
  const [y, m, d] = parts(day);
  return Math.abs(daysBetween(day, today)) > 300 ? `${d} ${SHORT[m - 1]} ${y}` : `${d} ${SHORT[m - 1]}`;
}
/** "Mon 28 Dec". */
export function weekdayDate(day: string): string { const [y, m, d] = parts(day); return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${SHORT[m - 1]}`; }
/** A sentence with its short dates written out, for a screen reader: "last done 2 November". */
export const spokenDates = (text: string): string => text.replace(/\b(\d{1,2} )([A-Z][a-z]{2})\b/g, (all, day: string, short: string) => { const m = MONTHS[SHORT.indexOf(short)]; return m ? day + m : all; });
/** "2 November 2026". */
export function fullDate(day: string): string { const [y, m, d] = parts(day); return `${d} ${MONTHS[m - 1]} ${y}`; }

/** "Monday" */
export const weekday = (day: string): string => WEEKDAYS[(((serial(day) + 4) % 7) + 7) % 7] ?? "";
/** "31 December to 6 January" */
export function spanText(from: string, to: string): string {
  const [, m1, d1] = parts(from), [, m2, d2] = parts(to);
  return `${d1}${m1 === m2 ? "" : ` ${MONTHS[m1 - 1]}`} to ${d2} ${MONTHS[m2 - 1]}`;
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
