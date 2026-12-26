// The months ahead as a calendar: which day holds which countdown, each time it comes round, and the steps on the way. Pure.
import { dayFrom, type Row, type Step } from "./core";
import { addDays, addMonths, dayOf, daysBetween, MONTHS, nextEvery, nextYearly, parts, weekdayOf } from "./days";

/** Something on a day: a countdown itself, or a step on the way to one. */
export interface OnDay { row: Row; step?: Step }
export interface Month { key: string; name: string; /** The empty places before its first day. */ before: number; days: string[]; /** Countdowns in it, for its heading. */ count: number }
export const MONTHS_AHEAD = 12;

/** The days a countdown is on from `from` to `to`, each time that it comes round. */
function timesOf(r: Row, from: string, to: string): string[] {
  const next = (day: string): string => (r.yearly ? nextYearly(r.date, day) : r.every ? nextEvery(r.date, r.every, day) : r.date), all: string[] = [];
  if (!r.yearly && !r.every) return r.date >= from && r.date <= to ? [r.date] : [];
  for (let day = dayFrom(r, from); day <= to; day = next(addDays(day, 1))) all.push(day);
  return all;
}

export function onDays(rows: readonly Row[], from: string, to: string): Map<string, OnDay[]> {
  const days = new Map<string, OnDay[]>(), put = (day: string, on: OnDay) => { const there = days.get(day); if (there) there.push(on); else days.set(day, [on]); };
  for (const row of rows) for (const day of timesOf(row, from, to)) put(day, { row });
  // Steps come after the days themselves, and those that are done are no longer ahead.
  for (const row of rows) for (const step of row.steps ?? []) if (step.date && !step.done && step.date >= from && step.date <= to && row.group !== "passed") put(step.date, { row, step });
  return days;
}

/** This month and those after it. `first`: the day a week begins with, 0 for Sunday. */
export function monthsFrom(today: string, first: number, on: ReadonlyMap<string, OnDay[]>, n = MONTHS_AHEAD): Month[] {
  const [y, m] = parts(today), start = dayOf(y, m, 1);
  return Array.from({ length: n }, (_, i) => {
    const day = addMonths(start, i), [year, month] = parts(day), length = daysBetween(day, addMonths(day, 1)), days = Array.from({ length }, (_x, d) => addDays(day, d));
    return { key: day.slice(0, 7), name: `${MONTHS[month - 1]} ${year}`, before: (weekdayOf(day) - first + 7) % 7, days, count: days.reduce((sum, d) => sum + (on.get(d)?.filter((x) => !x.step).length ?? 0), 0) };
  });
}
export const lastDay = (today: string, n = MONTHS_AHEAD): string => { const [y, m] = parts(today); return addDays(addMonths(dayOf(y, m, 1), n), -1); };
