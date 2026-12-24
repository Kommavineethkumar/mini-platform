import { workSpans, type WorkHours } from "./workHours";

// Short, plain words for how long an event lasts and how long until it starts, for the Agenda's quiet lines and chips.
const MINUTE = 60_000;

/** "15 min", "1 hr", "1 hr 30 min". Rounds to the nearest minute, never below one. */
export function shortLength(ms: number): string {
  const total = Math.max(1, Math.round(ms / MINUTE));
  const h = Math.floor(total / 60), m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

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

/** Free time left in today's working day, from now on: the person's working hours (workHours.ts) not covered by any of the spans. */
export const freeLeft = (spans: { start: number; end: number }[], dayStart: number, now: number, hours: WorkHours): number =>
  workSpans(hours, dayStart).reduce((n, part) => n + freeIn(part, spans, now), 0);

function freeIn(part: { start: number; end: number }, spans: { start: number; end: number }[], now: number): number {
  const from = Math.max(part.start, now), to = part.end;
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
