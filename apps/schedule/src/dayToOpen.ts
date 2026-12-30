// The date of an event that matters now, when only the event is known: the one that is on, else the next, else the last. Pure, so
// the worker can use it too (taskEvents.ts); the page opens a teammate's event on it (sharedEvent.ts).
import { DAY_MINUTES, LIMITS, MINUTE, addDays, dayKey, dayOn, firstIndexFrom, lastDay, nthDay, startOnDay, type ScheduleEvent } from "./model";

const DAY = DAY_MINUTES * MINUTE;

/** The day an event is opened on, as its occurrences name it, when only its id is known, or null when every date of it was deleted. */
export function dayToOpen(e: ScheduleEvent, now: number): string | null {
  if ((e.repeat ?? "none") === "none") return dayKey(e.start);
  const length = e.end - e.start, last = lastDay(e) ?? Infinity, today = dayOn(e, now);
  const startOf = (k: number) => (nthDay(e, k) > last ? null : startOnDay(e, dayKey(nthDay(e, k))));
  // An event may run past midnight, so one that is on now can have started some days ago.
  const from = firstIndexFrom(e, addDays(today, -Math.ceil(length / DAY))), most = from + (e.skipped?.length ?? 0) + LIMITS.maxDays + 2;
  for (let k = from; k <= most && nthDay(e, k) <= last; k++) { const start = startOf(k); if (start !== null && start + length > now) return dayKey(nthDay(e, k)); }
  for (let k = firstIndexFrom(e, Math.min(last, today)); k >= 0; k--) { const start = startOf(k); if (start !== null && start <= now) return dayKey(nthDay(e, k)); }
  return null;
}
