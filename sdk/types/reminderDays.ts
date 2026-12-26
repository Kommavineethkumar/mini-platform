// The days of the week a reminder comes on (`days` beside `daily`, 0 is Sunday), read and said the same way in the search bar, on the
// Reminders page, in its widget and on a paired phone. No days: every day.

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];
export const WEEKEND: readonly number[] = [0, 6];

/** Each day once, in order. Undefined for every day, for none, and for anything that is not a list of days. */
export function readDays(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || !v.length || !v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return undefined;
  const days = [...new Set(v as number[])].sort((a, b) => a - b);
  return days.length === 7 ? undefined : days;
}

/** After "every": "day", "weekday", "Thursday", "Saturday and Sunday", "Mon, Wed and Fri". */
export function daysSaid(days: readonly number[] | undefined): string {
  const d = readDays(days);
  if (!d) return "day";
  if (d.join() === WEEKDAYS.join()) return "weekday";
  // A week begins on Monday when its days are listed, so a weekend stays together.
  const names = [...d].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((x) => (d.length > 2 ? NAMES[x]!.slice(0, 3) : NAMES[x]!));
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------- every month, every year

/** Beside `at`, the first time: it comes again a month or a year later, on the same day at the same time on the clock. */
export type Repeats = "month" | "year";
export const readRepeats = (v: unknown): Repeats | undefined => (v === "month" || v === "year" ? v : undefined);
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The clock in a time zone, or that many minutes ahead of UTC. Months count from 0. */
export interface Wall { year: number; month: number; date: number; minute: number }
export type InZone = string | number;
const offsetAt = (t: number, zone: InZone): number => {
  if (typeof zone === "number") return zone * 60_000;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(t));
  const n = (type: string): number => Number(p.find((x) => x.type === type)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute")) - Math.floor(t / 60_000) * 60_000;
};
export function wallAt(t: number, zone: InZone): Wall {
  const d = new Date(t + offsetAt(t, zone));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), date: d.getUTCDate(), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function momentOf(w: Wall, zone: InZone): number {
  const as = Date.UTC(w.year, w.month, w.date, 0, w.minute), once = as - offsetAt(as, zone);
  return as - offsetAt(once, zone); // settled across a clock change
}

/** The day of the month to come back to. `said` is kept when this month is only too short for it: the 31st shows on 28 February. */
export function dayKept(at: Wall, said?: number): number {
  return said !== undefined && said > at.date && at.date === daysIn(at.year, at.month) ? said : at.date;
}
/** The next time after `now` of one that was for `at`. `minute`: the time of day it is for, which a clock change may have moved once. */
export function nextMoment(at: number, by: Repeats, zone: InZone, now: number, day?: number, minute?: number): number {
  const w = wallAt(at, zone), date = day ?? w.date;
  for (let i = 1; ; i++) {
    const months = by === "month" ? w.month + i : w.month, year = w.year + (by === "month" ? Math.floor(months / 12) : i), month = months % 12;
    const t = momentOf({ year, month, date: Math.min(date, daysIn(year, month)), minute: minute ?? w.minute }, zone);
    if (t > now) return t;
  }
}

/** The next time after `after` that the clock there says `minute` (of the day), on one of `days` (0 is Sunday; without them any day). */
export function nextOnDays(after: number, minute: number, zone: InZone, days?: readonly number[]): number {
  const w = wallAt(after, zone), start = new Date(Date.UTC(w.year, w.month, w.date)).getUTCDay();
  for (let i = 0; ; i++) {
    if (days?.length && !days.includes((start + i) % 7)) continue;
    const t = momentOf({ year: w.year, month: w.month, date: w.date + i, minute }, zone);
    if (t > after) return t;
  }
}
/** The same time on the clock, `n` days after `at` and as often again until it is after `after`. */
export function nextInDays(at: number, n: number, zone: InZone, after: number): number {
  const w = wallAt(at, zone);
  for (let i = Math.max(1, Math.floor((after - at) / (n * 86_400_000))); ; i++) {
    const t = momentOf({ year: w.year, month: w.month, date: w.date + i * n, minute: w.minute }, zone) + (at % 60_000);
    if (t > after) return t;
  }
}
/** How far ahead of UTC the clock there is at `t`, in minutes. */
export const minutesAhead = (t: number, zone: InZone): number => Math.round(offsetAt(t, zone) / 60_000);

const nth = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
/** What a repeating one is asked for as. */
export interface RepeatWords { daily?: string; days?: readonly number[]; repeats?: Repeats; day?: number }
/** "Every Thursday at 7:00 PM", "Every month on the 1st at 9:00 AM", "Every year on March 3 at 9:00 AM", in the zone of who reads it. Null for one that says something else. */
export function repeatSaid(r: RepeatWords, at: number | null, clock: (t: number) => string): string | null {
  if (at === null) return null;
  if (r.repeats === "month") { const day = r.day ?? new Date(at).getDate(); return `Every month on the ${day === 31 ? "last day" : nth(day)} at ${clock(at)}`; }
  if (r.repeats === "year") return `Every year on ${new Date(at).toLocaleDateString(undefined, { month: "long", day: "numeric" })} at ${clock(at)}`;
  return r.daily ? `Every ${daysSaid(r.days)} at ${clock(at)}` : null;
}
