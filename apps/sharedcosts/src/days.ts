// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Months are `YYYY-MM`. Words are English, like the rest of the app. Pure.

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_MS = 86_400_000;

/** The years a cost may be in: outside them a date is a slip of the keyboard. */
const FIRST_YEAR = 1970;
const LAST_YEAR = 2199;

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
const utc = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)));

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const year = Number(v.slice(0, 4));
  return year >= FIRST_YEAR && year <= LAST_YEAR && new Date(utc(v)).toISOString().slice(0, 10) === v;
}

export const isMonth = (v: unknown): v is string => typeof v === "string" && isDay(`${v}-01`);
export const monthOf = (day: string): string => day.slice(0, 7);

/** A day as a whole number that grows by one from day to day. Counted in UTC, where every day has 24 hours. */
export const dayCount = (day: string): number => Math.round(utc(day) / DAY_MS);

export function addDays(day: string, by: number): string {
  return new Date(utc(day) + by * DAY_MS).toISOString().slice(0, 10);
}

/** "3 December", with its year only when that is not the year of `today`. */
export function dayName(day: string, today: string): string {
  const name = `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
  return day.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${day.slice(0, 4)}`;
}

/** "Today", "Yesterday", or "Thursday 3 December": a heading. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return `${WEEKDAYS[new Date(utc(day)).getUTCDay()]} ${dayName(day, today)}`;
}

/** "today", "yesterday" or "3 December": a day inside a sentence. */
export const dayInWords = (day: string, today: string): string =>
  day === today ? "today" : day === addDays(today, -1) ? "yesterday" : dayName(day, today);
