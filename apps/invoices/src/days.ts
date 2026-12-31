// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock change
// never skips or repeats one. Words are English, like the rest of the app. Pure.

import { sayDate } from "@mini/sdk/days";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The years an invoice may be from: outside them a date is a slip of the keyboard. */
const FIRST_YEAR = 1970;
const LAST_YEAR = 2199;

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

export function isDay(v: unknown): v is string {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return year >= FIRST_YEAR && year <= LAST_YEAR && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export const yearOf = (day: string): number => Number(day.slice(0, 4));

/** A day's place in the calendar: the next day is one more. */
const dayCount = (day: string): number => Date.UTC(yearOf(day), Number(day.slice(5, 7)) - 1, Number(day.slice(8))) / 86_400_000;
export const daysBetween = (from: string, to: string): number => dayCount(to) - dayCount(from);

/** `day` moved by whole calendar days. Counted in UTC, where every day has 24 hours. */
export function addDays(day: string, by: number): string {
  const at = new Date((dayCount(day) + by) * 86_400_000);
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** The last day of the month after that of `day`: what "end of next month" is, however long the months are. */
export function endOfNextMonth(day: string): string {
  const at = new Date(Date.UTC(yearOf(day), Number(day.slice(5, 7)) + 1, 0));
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** "17 December 2026" or "December 17, 2026", as dates are written where the person is. */
export const longDay = (day: string): string => sayDate(Number(day.slice(8)), MONTHS[Number(day.slice(5, 7)) - 1] ?? "", day.slice(0, 4));

/** "17 Dec", with its year only when that is not the year of `today`. */
export function shortDay(day: string, today: string): string {
  return sayDate(Number(day.slice(8)), (MONTHS[Number(day.slice(5, 7)) - 1] ?? "").slice(0, 3), day.slice(0, 4) === today.slice(0, 4) ? undefined : day.slice(0, 4));
}

/** How late something is, in the words every widget uses (developer/widgets.md): "Overdue 3 days", "Overdue 2 weeks". */
export function overdueText(due: string, today: string): string {
  const days = daysBetween(due, today);
  const [n, one] = days < 14 ? [days, "day"] : days < 60 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30), "month"];
  return `Overdue ${n} ${one}${n === 1 ? "" : "s"}`;
}

/** "Due today", "Due tomorrow", "Due 29 Dec" */
export function dueText(due: string, today: string): string {
  const days = daysBetween(today, due);
  return days < 0 ? overdueText(due, today) : `Due ${days === 0 ? "today" : days === 1 ? "tomorrow" : shortDay(due, today)}`;
}
