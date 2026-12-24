// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Months are `YYYY-MM`. Words are English, like the rest of the app. Pure.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The years an entry may be in: outside them a date is a slip of the keyboard. */
const FIRST_YEAR = 1970;
const LAST_YEAR = 2199;

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** The day a moment falls on, on this computer's clock. */
export function dayOf(at: Date): string {
  return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Year, month (1 to 12) and day as a date, or null when there is no such day. */
export function makeDay(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger) || year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1) return null;
  return day <= daysInMonth(`${pad(year, 4)}-${pad(month)}`) ? `${pad(year, 4)}-${pad(month)}-${pad(day)}` : null;
}

export function isDay(v: unknown): v is string {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  return !!m && makeDay(Number(m[1]), Number(m[2]), Number(m[3])) === v;
}

export function isMonth(v: unknown): v is string {
  return typeof v === "string" && isDay(`${v}-01`);
}

export const monthOf = (day: string): string => day.slice(0, 7);
export const dayNumber = (day: string): number => Number(day.slice(8));

export function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** A day's place in the calendar: the next day is one more. */
export const dayCount = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, dayNumber(day)) / 86_400_000;

/** `day` moved by whole calendar days. Counted in UTC, where every day has 24 hours. */
export function addDays(day: string, by: number): string {
  const at = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, dayNumber(day) + by));
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

export function addMonths(month: string, by: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${pad(Math.floor(n / 12), 4)}-${pad((n % 12) + 1)}`;
}

/** "December 2026" */
export const monthTitle = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** "November", with its year only when that is not the year of `today`. */
export function monthName(month: string, today: string): string {
  return month.slice(0, 4) === today.slice(0, 4) ? monthTitle(month).slice(0, -5) : monthTitle(month);
}

/** "Today", "Yesterday", "Thursday 3 December", or with the year when it is another one. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
  return `${weekday} ${dayNumber(day)} ${monthName(monthOf(day), today)}`;
}

/** "today", "yesterday" or "3 December": a day inside a sentence. */
export function dayInWords(day: string, today: string): string {
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  return `${dayNumber(day)} ${monthName(monthOf(day), today)}`;
}

/** The month (1 to 12) an English name or its usual short form means, or null. */
export function monthFromWord(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w === "sept") return 9;
  const i = MONTHS.findIndex((m) => m.toLowerCase() === w || m.slice(0, 3).toLowerCase() === w);
  return i < 0 ? null : i + 1;
}
