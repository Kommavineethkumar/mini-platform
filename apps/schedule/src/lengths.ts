// Short, plain words for how long an event lasts and how long until it starts, for the Agenda's quiet lines and chips.
import { COMMON, workSpans, type WorkHours } from "./workHours";

const MINUTE = 60_000;

/** "15 min", "1 hr", "1 hr 30 min". Rounds to the nearest minute, never below one. */
export function shortLength(ms: number): string {
  const total = Math.max(1, Math.round(ms / MINUTE));
  const h = Math.floor(total / 60), m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

/** The lengths an event is given with one press, in minutes, and their short words: "30 min", "1.5 hr". */
export const LENGTHS: readonly number[] = [15, 30, 45, 60, 90, 120];
export const lengthShort = (minutes: number): string => (minutes < 60 ? `${minutes} min` : `${minutes / 60} hr`);

/** "In 25 min", "In 2 hr 5 min": rounds up, so an event a few seconds away still reads "In 1 min". */
export function startsIn(ms: number): string {
  return `In ${shortLength(Math.max(MINUTE, Math.ceil(ms / MINUTE) * MINUTE))}`;
}

/** How far ahead the Agenda counts down to the next event: further away, the time on the row says enough. */
export const COUNTDOWN_AHEAD = 12 * 60 * MINUTE;

/** "20 min left", "1 hr 5 min left": rounds up, so the last seconds still read "1 min left". */
export function timeLeft(ms: number): string {
  return `${shortLength(Math.max(MINUTE, Math.ceil(ms / MINUTE) * MINUTE))} left`;
}

/**
 * The working day free time is counted in, from its first working minute to its last, on the clock (so it holds on a
 * daylight-saving day): 8 AM to 6 PM, or `hours` where they are the person's own (workHours.ts). A day off has the usual hours of
 * the others; whether a day is worked is `worksOn`'s to say.
 */
export function workDay(dayStart: number, hours: WorkHours = COMMON): { from: number; to: number } {
  const spans = workSpans(dayStart, hours, true), first = spans[0], last = spans[spans.length - 1];
  return first && last ? { from: first.start, to: last.end } : { from: dayStart, to: dayStart };
}

/** Free time left in today's working day, from now on: the working hours not covered by any of the spans, without lunch. */
export function freeLeft(spans: { start: number; end: number }[], dayStart: number, now: number, hours: WorkHours = COMMON): number {
  return workSpans(dayStart, hours, true).reduce((n, s) => n + openIn(spans, Math.max(s.start, now), s.end), 0);
}

function openIn(spans: { start: number; end: number }[], from: number, to: number): number {
  if (to <= from) return 0;
  const busy = spans
    .map((s) => ({ start: Math.max(s.start, from), end: Math.min(s.end, to) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  let free = 0, at = from;
  for (const s of busy) {
    if (s.start > at) free += s.start - at;
    at = Math.max(at, s.end);
  }
  return free + Math.max(0, to - at);
}

/** ISO 8601 week number of the day holding this time (weeks start Monday; week 1 holds the year's first Thursday). */
export function isoWeek(ts: number): number {
  const d = new Date(ts);
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  return 1 + Math.floor(Math.round((thursday.getTime() - jan1.getTime()) / 86400000) / 7);
}
