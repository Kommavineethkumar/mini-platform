// One date of a repeating event and every one after it: the series ends the day before, and what follows goes on as a series of
// its own (a changed time, title or place) or not at all. The dates before stay exactly as they were.
import { oneOf } from "./oneDate";
import { addDays, dayFromKey, dayKey, dayOn, indexOfDay, nthDay, type ScheduleEvent, type Span } from "./model";

/** The series up to the day before `day`, or null when it has no date left there: then "from here on" is all of it. */
export function endBefore(series: ScheduleEvent, day: string): ScheduleEvent | null {
  const at = dayFromKey(day);
  const k = at === null ? null : indexOfDay(series, at);
  if (at === null || k === null) return null;
  const skipped = (series.skipped ?? []).filter((d) => d < day);
  const gone = new Set(skipped);
  let left = false;
  for (let i = 0; i < k && !left; i++) left = !gone.has(dayKey(nthDay(series, i)));
  if (!left) return null;
  // The new last day comes before the one a number of times would give.
  const { count: _count, skipped: _skipped, ...rest } = series;
  return { ...rest, until: dayKey(addDays(at, -1)), ...(skipped.length ? { skipped } : {}) };
}

/**
 * The series from the date at `at` on, as a series that starts there: as many times as were left, and the days already deleted
 * after it stay deleted. Null when it cannot start there and keep its days: a monthly event on the 31st, opened on the 30th.
 */
export function fromDate(series: ScheduleEvent, at: Span): ScheduleEvent | null {
  const start = dayOn(series, at.start), day = dayKey(start), k = indexOfDay(series, start);
  if (k === null) return null;
  if ((series.repeat === "monthly" || series.repeat === "yearly") && new Date(start).getDate() !== new Date(dayOn(series, series.start)).getDate()) return null;
  const { repeat, every, count, until, skipped, zone } = series;
  const later = (skipped ?? []).filter((d) => d > day);
  return {
    ...oneOf(series, at), ...(repeat ? { repeat } : {}), ...(zone ? { zone } : {}), ...(every !== undefined ? { every } : {}), ...(until ? { until } : {}),
    ...(count !== undefined ? { count: count - k } : {}), ...(later.length ? { skipped: later } : {}),
  };
}
