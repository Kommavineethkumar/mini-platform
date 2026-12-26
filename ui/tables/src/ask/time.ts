// Times in plain words: "last month", "since June", "3 March 2026", "the last 30 days", "Q2". Read against today and against the
// dates the table really holds, since "in March" means the March that is in the file.
import type { Every, Sheet } from "../types";
import { keysOf, NUMBER } from "./cells";
import { DAY, MONTH_NAMES, monthStart, nextOf, startOf } from "./show";

export const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
export const monthOf = (w: string): number => MONTH_NAMES.findIndex((m) => m.slice(0, 3).toLowerCase() === w.slice(0, 3));

/** Steps of time that follow each other. */
export type Step = Exclude<Every, "weekday">;

/** A span of time. Without a year it waits for the column it is asked of. */
export type Span =
  | { from: number; to: number; unit: Step; doubt?: boolean }
  | { month: number; months: number; day?: number; /** The last day, of a span within the month. */ last?: number; unit: Step };

/** `now` as the clock on the wall reads, kept the way the tables keep theirs: as if it were UTC. */
export const todayOf = (now: number): number => { const d = new Date(now); return monthStart(d.getFullYear(), d.getMonth(), d.getDate()); };
export const whole = (start: number, unit: Step): Span => { const from = startOf(start, unit); return { from, to: nextOf(from, unit) - 1, unit }; };
/** Null for a day that does not exist, such as 31 February. */
export function dayOf(year: number, month: number, day: number): Span | null {
  const ms = monthStart(year, month, day), d = new Date(ms);
  return d.getUTCMonth() === month && d.getUTCDate() === day ? whole(ms, "day") : null;
}
/** The step so many before (or after) the one that today is in. */
export function shifted(today: number, unit: Step, by: number): Span {
  if (unit === "day" || unit === "week") return whole(today + by * DAY * (unit === "week" ? 7 : 1), unit);
  const d = new Date(startOf(today, unit));
  return whole(monthStart(d.getUTCFullYear(), d.getUTCMonth() + by * { month: 1, quarter: 3, year: 12 }[unit]), unit);
}

/** The span as it falls in a column: a month without a year is the one the table holds. In doubt when it holds several, or none. */
export function placed(sheet: Sheet, col: number, span: Span, today: number, after?: number): { from: number; to: number; doubt: boolean } {
  if ("from" in span) return { from: span.from, to: span.to, doubt: !!span.doubt };
  // 29 February in a year without one: its last day where a span ends there, and no day of March.
  const { day } = span, last = (year: number): number => new Date(monthStart(year, span.month + 1, 0)).getUTCDate();
  const at = (year: number): { from: number; to: number } => day
    ? { from: monthStart(year, span.month, Math.min(day, last(year))), to: monthStart(year, span.month, Math.min(span.last ?? day, last(year)) + 1) - 1 }
    : { from: monthStart(year, span.month), to: monthStart(year, span.month + span.months) - 1 };
  if (after !== undefined) {
    const year = new Date(after).getUTCFullYear(), here = at(year);
    return { ...(here.to > after ? here : at(year + 1)), doubt: false };
  }
  const { key, state } = keysOf(sheet, col), years = new Set<number>(), days = new Set<number>();
  for (let r = 0; r < sheet.rows; r++) {
    if (state[r] !== NUMBER) continue;
    const on = Math.floor(key[r] / DAY);
    if (days.has(on)) continue;
    days.add(on);
    const d = new Date(key[r]), m = d.getUTCMonth();
    if (m >= span.month && m < span.month + span.months) years.add(d.getUTCFullYear());
  }
  // Only a year that has the day at all can be the one that is meant.
  const has = (year: number): boolean => !day || day <= last(year);
  for (const y of years) if (!has(y)) years.delete(y);
  const now = new Date(today).getUTCFullYear();
  let past = at(now).from <= today ? now : now - 1;
  while (!has(past)) past--;
  if (!years.size) return { ...at(past), doubt: true };
  const list = [...years].sort((a, b) => b - a);
  return { ...at(list.find((y) => at(y).from <= today) ?? list[list.length - 1]), doubt: years.size > 1 };
}
