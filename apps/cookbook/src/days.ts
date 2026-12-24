// Calendar days as the person means them: `YYYY-MM-DD` from the computer's own clock, counted by calendar day so a clock
// change never skips or repeats one. Words are English, like the rest of the app. Pure.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The days a week view holds. */
export const WEEK = 7;

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
const partsOf = (day: string): [number, number, number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8))];
const inUtc = (at: Date): string => `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;

/** The day a moment falls on, on this computer's clock. */
export const dayOf = (at: Date): string => `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = partsOf(v);
  return inUtc(new Date(Date.UTC(y, m - 1, d))) === v;
}

export const monthOf = (day: string): string => day.slice(0, 7);

/** `day` moved by whole calendar days. Counted in UTC, where every day has 24 hours. */
export function addDays(day: string, by: number): string {
  const [y, m, d] = partsOf(day);
  return inUtc(new Date(Date.UTC(y, m - 1, d + by)));
}

export const daysFrom = (from: string, count = WEEK): string[] => Array.from({ length: count }, (_, i) => addDays(from, i));

/** Whole days from `a` to `b`: negative when `b` is earlier. */
export function between(a: string, b: string): number {
  const [ay, am, ad] = partsOf(a), [by, bm, bd] = partsOf(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export const weekday = (day: string): string => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? "";

/** "24 December", with the year only when it is not the year of `today`. */
export function dayAndMonth(day: string, today: string): string {
  const [y, m, d] = partsOf(day);
  return `${d} ${MONTHS[m - 1]}${y === partsOf(today)[0] ? "" : ` ${y}`}`;
}

/** "today", "tomorrow", "Thursday" within the coming week, else "Thursday 31 December": a day inside a sentence. */
export function dayInWords(day: string, today: string): string {
  const away = between(today, day);
  if (away === 0) return "today";
  if (away === 1) return "tomorrow";
  if (away === -1) return "yesterday";
  return away > 1 && away < WEEK ? weekday(day) : `${weekday(day)} ${dayAndMonth(day, today)}`;
}

/** "24 to 30 December", "28 December to 3 January 2027": the days a week view shows. */
export function rangeWords(from: string, to: string, today: string): string {
  const end = dayAndMonth(to, today);
  return monthOf(from) === monthOf(to) ? `${partsOf(from)[2]} to ${end}` : `${dayAndMonth(from, today)} to ${end}`;
}

/** The heading of a week view: from today on it is this week, and the days themselves say the rest. */
export function weekName(from: string, today: string): string {
  const away = between(today, from);
  if (away === 0) return "This week";
  if (away === WEEK) return "Next week";
  return away === -WEEK ? "Last week" : "";
}
