// Calendar days, as whole numbers. A day is counted from 1 January 1970 in the calendar, not in hours, so stepping by one never
// skips or repeats a day when the clocks change. Stored and sent as `YYYY-MM-DD`. Weeks start on Monday. Pure.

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

export const weekdayName = (weekday: number): string => WEEKDAYS[weekday] ?? "";
export const shortWeekday = (weekday: number): string => weekdayName(weekday).slice(0, 3);
export const shortMonth = (day: number): string => (MONTHS[utc(day).getUTCMonth()] ?? "").slice(0, 3);
export const dateOfMonth = (day: number): number => utc(day).getUTCDate();

/** "Thursday 24 December", with the year when it is not this one. */
export function longDate(day: number, today: number): string {
  const year = yearOf(day) === yearOf(today) ? "" : ` ${yearOf(day)}`;
  return `${weekdayName(weekdayOf(day))} ${dateOfMonth(day)} ${MONTHS[utc(day).getUTCMonth()]}${year}`;
}

/** "5 January", with the year only when it is so far off that it could be another. */
export const shortDate = (day: number, today: number): string => `${dateOfMonth(day)} ${MONTHS[utc(day).getUTCMonth()]}${Math.abs(day - today) > 300 ? ` ${yearOf(day)}` : ""}`;

/** "Mon, Wed and Fri" for a list of words. */
export function wordList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
