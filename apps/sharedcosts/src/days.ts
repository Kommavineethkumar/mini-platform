// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Months are `YYYY-MM`. Words are English, like the rest of the app. Pure.
import {
  addDays,
  dayOfMonth,
  daySerial,
  isDay as isCalendarDay,
  localDay,
  MONTHS,
  monthOf,
  weekdayOf,
} from "@mini/sdk/days";

/** The first year a cost may be in: outside 1970–2199 a date is a slip of the keyboard. */
const FIRST_YEAR = 1970;

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => localDay(at);

export const isDay = (v: unknown): v is string => isCalendarDay(v) && Number(v.slice(0, 4)) >= FIRST_YEAR;
export const isMonth = (v: unknown): v is string => typeof v === "string" && isDay(`${v}-01`);

export { addDays, daySerial as dayCount, MONTHS, monthOf };

/** "3 December", with its year only when that is not the year of `today`. */
export function dayName(day: string, today: string): string {
  const name = `${dayOfMonth(day)} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
  return day.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${day.slice(0, 4)}`;
}

/** "Today", "Yesterday", or "Thursday 3 December": a heading. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  return `${weekdayOf(day)} ${dayName(day, today)}`;
}

/** "today", "yesterday" or "3 December": a day inside a sentence. */
export const dayInWords = (day: string, today: string): string =>
  day === today ? "today" : day === addDays(today, -1) ? "yesterday" : dayName(day, today);
