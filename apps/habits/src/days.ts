// Calendar days, as whole numbers. A day is counted from 1 January 1970 in the calendar, not in hours, so stepping by one never
// skips or repeats a day when the clocks change. Stored and sent as `YYYY-MM-DD`. A week starts on the day the person's
// weeks do (weekOf), and on Monday for what a team counts together (mondayOf). Pure.

import { sayDate } from "@mini/sdk/days";

const MS = 86_400_000;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
/** The weekdays as actions name them. */
export const DAY_IDS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayId = (typeof DAY_IDS)[number];

const two = (n: number) => String(n).padStart(2, "0");
const utc = (day: number) => new Date(day * MS);

export const dayOf = (year: number, month: number, date: number): number => Math.round(Date.UTC(year, month - 1, date) / MS);
/** The person's own day at `now`, by the clock of the computer. */
export const localDay = (now: Date = new Date()): number => dayOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
export const yearOf = (day: number): number => utc(day).getUTCFullYear();

/** 1 for January to 12 for December. */
export const monthOf = (day: number): number => utc(day).getUTCMonth() + 1;

export function dateText(day: number): string {
  const d = utc(day);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
}

/** The day a `YYYY-MM-DD` names, or null for anything that is not a real date. */
export function parseDate(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  if (!m) return null;
  const day = dayOf(Number(m[1]), Number(m[2]), Number(m[3]));
  return dateText(day) === m[0] ? day : null;
}

/** 0 for Monday to 6 for Sunday. */
export const weekdayOf = (day: number): number => (((day + 3) % 7) + 7) % 7;
export const mondayOf = (day: number): number => day - weekdayOf(day);
/** The first day of the week `day` is in, for weeks that start on `first`: 1 for Monday to 7 for Sunday. */
export const weekOf = (day: number, first: number): number => day - ((weekdayOf(day) + 8 - first) % 7);

export const weekdayName = (weekday: number): string => WEEKDAYS[weekday] ?? "";
export const shortWeekday = (weekday: number): string => weekdayName(weekday).slice(0, 3);
export const shortMonth = (day: number): string => (MONTHS[utc(day).getUTCMonth()] ?? "").slice(0, 3);
export const dateOfMonth = (day: number): number => utc(day).getUTCDate();

export const monthName = (day: number): string => MONTHS[utc(day).getUTCMonth()] ?? "";

/** "5 January" or "January 5", as dates are written where the person is, with the year only for one of another year that is so far off that it could be meant for this one. */
export const shortDate = (day: number, today: number, weekday?: string): string =>
  sayDate(dateOfMonth(day), MONTHS[utc(day).getUTCMonth()] ?? "", yearOf(day) !== yearOf(today) && Math.abs(day - today) > 300 ? yearOf(day) : undefined, weekday);
/** "Thursday 24 December", and the year as above. */
export const longDate = (day: number, today: number): string => shortDate(day, today, weekdayName(weekdayOf(day)));

/** "Mon, Wed and Fri" for a list of words. */
export function wordList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
