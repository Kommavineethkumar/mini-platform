// The days that start a team's rule by themselves (teamRules.ts): every working day, one day of each week or of every other week, or one of
// each month. Pure. A day is a calendar day on the clock of whoever's Mini looks, so a clock change moves nothing.

/** `day` of a week is 0 for Sunday; of a month 31 for its last day, and one that a short month does not have is its last. `from`: the
 *  first of the days that come every other week. */
export type Each = { each: "workday" } | { each: "week"; day: number } | { each: "two"; from: string } | { each: "month"; day: number };
/** The last day of every month. */
export const MONTH_END = 31;
/** When nobody had Mini open that day, it is still seen to for this many days after it: work for a Monday off is there on Tuesday. */
const GRACE: Record<Each["each"], number> = { workday: 0, week: 3, two: 3, month: 6 };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const DAY = /^[12]\d{3}-\d{2}-\d{2}$/;
const at = (day: string): Date => new Date(`${day}T00:00:00Z`);
/** 0 for Sunday. */
export const dayOfWeek = (day: string): number => at(day).getUTCDay();
export const dayPlus = (day: string, n: number): string => { const d = at(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const real = (v: unknown): v is string => typeof v === "string" && DAY.test(v) && !Number.isNaN(at(v).getTime()) && dayPlus(v, 0) === v;

export function parseEach(v: unknown): Each | null {
  if (!isObj(v)) return null;
  if (v.each === "workday") return { each: "workday" };
  if (v.each === "week") return whole(v.day, 0, 6) ? { each: "week", day: v.day } : null;
  if (v.each === "two") return real(v.from) ? { each: "two", from: v.from } : null;
  return v.each === "month" && whole(v.day, 1, MONTH_END) ? { each: "month", day: v.day } : null;
}
/** Is it one of its days? */
export function isDay(e: Each, day: string): boolean {
  const d = at(day);
  switch (e.each) {
    case "workday": return dayOfWeek(day) > 0 && dayOfWeek(day) < 6;
    case "week": return dayOfWeek(day) === e.day;
    case "two": return day >= e.from && Math.round((d.getTime() - at(e.from).getTime()) / 864e5) % 14 === 0;
    case "month": return d.getUTCDate() === Math.min(e.day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate());
  }
}
/** The day that is to be seen to on `today`: today itself, or one just gone. Null when there is none. */
export function dayFor(e: Each, today: string): string | null {
  for (let n = 0; n <= GRACE[e.each]; n++) if (isDay(e, dayPlus(today, -n))) return dayPlus(today, -n);
  return null;
}
/** The first of its days after `today`: a rule never starts on the day it is written. */
export function dayAfter(e: Each, today: string): string {
  let day = dayPlus(today, 1);
  while (!isDay(e, day)) day = e.each === "two" && day < e.from ? e.from : dayPlus(day, 1);
  return day;
}

const local = (day: string, how: Intl.DateTimeFormatOptions): string => new Date(`${day}T00:00`).toLocaleDateString(undefined, how);
/** "Monday, December 28" */
export const dayLong = (day: string): string => local(day, { weekday: "long", month: "long", day: "numeric" });
/** "Dec 28" */
export const dayShort = (day: string): string => local(day, { month: "short", day: "numeric" });
/** "Monday" for 1. 4 January 1970 was a Sunday. */
export const weekday = (n: number): string => local(`1970-01-${String(4 + n).padStart(2, "0")}`, { weekday: "long" });
const ENDS: Record<Intl.LDMLPluralRule, string> = { one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" };
/** "1st", "22nd" */
export const nth = (n: number): string => `${n}${ENDS[new Intl.PluralRules("en", { type: "ordinal" }).select(n)]}`;
/** "every Monday", "on the 1st of each month" */
export function eachWords(e: Each): string {
  switch (e.each) {
    case "workday": return "every working day";
    case "week": return `every ${weekday(e.day)}`;
    case "two": return `every other ${weekday(dayOfWeek(e.from))}, from ${dayShort(e.from)}`;
    case "month": return `on the ${e.day === MONTH_END ? "last day" : nth(e.day)} of each month`;
  }
}
/** What a look back that starts on this day is about: the time that is behind the team. */
export function spanWords(e: Each, day: string): string {
  if (e.each === "month") return e.day > 15 ? local(day, { month: "long" }) : local(dayPlus(day, -e.day), { month: "long" });
  return e.each === "workday" ? dayLong(day) : `The ${e.each === "two" ? "two weeks" : "week"} to ${dayShort(day)}`;
}
/** How long after the day a rule runs: "the next day", "2 weeks later". */
export const inDays = (n: number): string => (n === 0 ? "the same day" : n === 1 ? "the next day" : n % 7 === 0 ? (n === 7 ? "a week later" : `${n / 7} weeks later`) : `${n} days later`);
