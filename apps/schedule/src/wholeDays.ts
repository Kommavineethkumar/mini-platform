// Whole days: a trip, a day off, a deadline. An event from midnight to midnight is one, as in calendar files (ics.ts) and "Days until",
// so nothing new is stored and an older Schedule reads it as it always did. Here is how one is told apart, said, moved by days, and
// placed in the week's All day row. Several days in words are read in stretch.ts. Pure.
import { LIMITS, addDays, atMinute, clock, daysBetween, minuteOfDay, rangeLabel, startOfDay, type Occurrence, type ScheduleEvent, type Span } from "./model";

export const isWholeDays = (e: Span): boolean => e.end > e.start && e.start === startOfDay(e.start) && e.end === startOfDay(e.end);
/** The last day it is on, as its midnight. */
export const lastDayOf = (e: Span): number => addDays(startOfDay(e.end), -1);
export const daysOf = (e: Span): number => daysBetween(e.start, e.end);

/** From `first` to `last`, both of them whole; at most as long as an event may be. */
export function wholeSpan(first: number, last: number): Span {
  const most = addDays(first, LIMITS.maxDays - 1);
  return { start: first, end: addDays(Math.min(Math.max(first, last), most), 1) };
}
/** The same days, `by` days on. */
export const movedDays = (e: ScheduleEvent, by: number): ScheduleEvent => (by ? { ...e, start: addDays(e.start, by), end: addDays(e.end, by) } : e);

/** "All day", or "All day, Jan 5 – 9" when it is on several. For the screen: the worker, which reads this file too, has no `Intl`. */
export const wholeSaid = (e: Span): string => (daysOf(e) === 1 ? "All day" : `All day, ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).formatRange(new Date(e.start), new Date(lastDayOf(e)))}`);

/** "9 – 10 AM", or "9 AM – Sat, Jan 2, 10 AM" for one that goes on for a day or longer: with its hours alone it would read as an hour. For the screen. */
export const fromTo = (e: Span, hour12: boolean): string => (e.end < atMinute(addDays(startOfDay(e.start), 1), minuteOfDay(e.start)) ? rangeLabel(e.start, e.end, hour12)
  : `${clock(e.start, hour12)} – ${new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(e.end)}, ${clock(e.end, hour12)}`);

/** Where the whole days fall among the days shown: from which to which column, and in which row, so that none covers another. */
export interface Bar { o: Occurrence; from: number; to: number; row: number; /** It is on before the first day shown, or after the last. */ before: boolean; after: boolean }
export function barsOf(entries: readonly Occurrence[], days: readonly number[]): Bar[] {
  const ends: number[] = [], out: Bar[] = [];
  const whole = entries.filter((o) => isWholeDays(o.value)).sort((a, b) => a.value.start - b.value.start || b.value.end - a.value.end || (a.id < b.id ? -1 : 1));
  for (const o of whole) {
    const on = days.flatMap((d, i) => (o.value.start <= d && o.value.end > d ? [i] : []));
    const from = on[0], to = on.at(-1);
    if (from === undefined || to === undefined) continue;
    const free = ends.findIndex((end) => end < from), row = free < 0 ? ends.length : free;
    ends[row] = to;
    out.push({ o, from, to, row, before: o.value.start < (days[from] ?? 0), after: lastDayOf(o.value) > (days[to] ?? 0) });
  }
  return out;
}
