// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Words are English, like the rest of the app. Pure.
import {
  addDays,
  daysBetween,
  dayParts,
  isDay,
  localDay,
  MONTHS,
  monthOf,
  sayDate,
  sayDaysOf,
  weekdayOf,
} from "@mini/sdk/days";

/** The days a week view holds. */
export const WEEK = 7;

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => localDay(at);

export { addDays, daysBetween as between, isDay, monthOf, weekdayOf as weekday };

export const daysFrom = (from: string, count = WEEK): string[] => Array.from({ length: count }, (_, i) => addDays(from, i));

/** "24 December" or "December 24", as dates are written where the person is, with the year only when it is not the year of `today`. */
export function dayAndMonth(day: string, today: string, weekday?: string): string {
  const [y, m, d] = dayParts(day);
  return sayDate(d, MONTHS[m - 1] ?? "", y === dayParts(today)[0] ? undefined : y, weekday);
}

/** "today", "tomorrow", "Thursday" within the coming week, else "Thursday 31 December": a day inside a sentence. */
export function dayInWords(day: string, today: string): string {
  const away = daysBetween(today, day);
  if (away === 0) return "today";
  if (away === 1) return "tomorrow";
  if (away === -1) return "yesterday";
  return away > 1 && away < WEEK ? weekdayOf(day) : dayAndMonth(day, today, weekdayOf(day));
}

/** "24 to 30 December", "28 December to 3 January 2027": the days a week view shows. */
export function rangeWords(from: string, to: string, today: string): string {
  const [y, m, d] = dayParts(to);
  return monthOf(from) === monthOf(to) ? sayDaysOf(dayParts(from)[2], d, MONTHS[m - 1] ?? "", y === dayParts(today)[0] ? undefined : y) : `${dayAndMonth(from, today)} to ${dayAndMonth(to, today)}`;
}

/** The heading of a week view: from today on it is this week, and the days themselves say the rest. */
export function weekName(from: string, today: string): string {
  const away = daysBetween(today, from);
  if (away === 0) return "This week";
  if (away === WEEK) return "Next week";
  return away === -WEEK ? "Last week" : "";
}
