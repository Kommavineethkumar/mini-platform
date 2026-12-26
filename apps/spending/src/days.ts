// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Months are `YYYY-MM`. Words are English, like the rest of the app. Pure.
import {
  addDays,
  beginsWithDate,
  dayOfMonth,
  daySerial,
  daysInMonth as daysInYearMonth,
  isDay as isCalendarDay,
  localDay,
  MONTHS,
  monthOf,
  padDay,
  sayDate,
  weekdayOf,
} from "@mini/sdk/days";

/** The years an entry may be in: outside them a date is a slip of the keyboard. */
const FIRST_YEAR = 1970;
const LAST_YEAR = 2199;

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => localDay(at);

export const daysInMonth = (month: string): number =>
  daysInYearMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));

/** Year, month (1 to 12) and day as a date, or null when there is no such day. */
export function makeDay(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger) || year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1) return null;
  return day <= daysInYearMonth(year, month) ? `${padDay(year, 4)}-${padDay(month)}-${padDay(day)}` : null;
}

export const isDay = (v: unknown): v is string => isCalendarDay(v) && Number(v.slice(0, 4)) >= FIRST_YEAR;
export const isMonth = (v: unknown): v is string => typeof v === "string" && isDay(`${v}-01`);

export { addDays, beginsWithDate, daySerial as dayCount, dayOfMonth as dayNumber, monthOf };

export function addMonths(month: string, by: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${padDay(Math.floor(n / 12), 4)}-${padDay((n % 12) + 1)}`;
}

/** "December 2026" */
export const monthTitle = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** "November", with its year only when that is not the year of `today`. */
export function monthName(month: string, today: string): string {
  return month.slice(0, 4) === today.slice(0, 4) ? monthTitle(month).slice(0, -5) : monthTitle(month);
}

/** "3 December" or "December 3", as dates are written where the person is, with its year when it is another one. */
const dayAndMonth = (day: string, today: string, weekday?: string): string =>
  sayDate(dayOfMonth(day), MONTHS[Number(day.slice(5, 7)) - 1] ?? "", day.slice(0, 4) === today.slice(0, 4) ? undefined : day.slice(0, 4), weekday);

/** "Today", "Yesterday", "Thursday 3 December", or with the year when it is another one. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayAndMonth(day, today, weekdayOf(day));
}

/** "today", "yesterday" or "3 December": a day inside a sentence. */
export function dayInWords(day: string, today: string): string {
  if (day === today) return "today";
  if (day === addDays(today, -1)) return "yesterday";
  return dayAndMonth(day, today);
}

/** The month (1 to 12) an English name or its usual short form means, or null. */
export function monthFromWord(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w === "sept") return 9;
  const i = MONTHS.findIndex((m) => m.toLowerCase() === w || m.slice(0, 3).toLowerCase() === w);
  return i < 0 ? null : i + 1;
}
