// What got done on the shared list in the last two weeks, day by day, whoever did it. It follows from the days that are kept anyway
// (shared.ts). There are no sums in it: who did more is nobody's business, that it got done is. Pure.
import { addDays, daysBetween, weekday } from "./days";
import type { SharedChore, SharedDone } from "./shared";

export const LATELY_DAYS = 14;

export interface LatelyDone { chore: SharedChore; done: SharedDone }
export interface LatelyDay { day: string; done: LatelyDone[] }

/** Newest day first, and on one day by the chore's name. Days from before a chore was shared stay with it: nobody is named there. */
export function lately(list: readonly SharedChore[], today: string): LatelyDay[] {
  const since = addDays(today, 1 - LATELY_DAYS), days = new Map<string, LatelyDone[]>();
  for (const chore of list) for (const done of chore.history) {
    if (!done.by || done.day < since) continue;
    // Further east it is tomorrow already.
    const day = done.day > today ? today : done.day;
    days.set(day, [...(days.get(day) ?? []), { chore, done }]);
  }
  const name = (d: LatelyDone) => d.chore.row.name.toLowerCase();
  return [...days].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, done]) => ({ day, done: done.sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)) }));
}

/** "Today", "Yesterday", "Monday", and past a week "Monday, 9 days ago". */
export function latelyTitle(day: string, today: string): string {
  const n = daysBetween(day, today);
  return n <= 0 ? "Today" : n === 1 ? "Yesterday" : n < 7 ? weekday(day) : `${weekday(day)}, ${n} days ago`;
}
