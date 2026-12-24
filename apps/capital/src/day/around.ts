// The day's events from Schedule around Capital's hours: which minutes of a day they take, what a day says of them in a few
// words, and which of them stand in the timeline before the rest folds away. Pure. An event is never an hour: it is shown
// muted, planned around, and changed only in Schedule.
import { clockWord } from "../planTimes";
import type { DayEvent } from "./read";

const HOUR = 60, DAY = 24 * HOUR;

/** An event as minutes of one day, held to that day. `title` is "" when Schedule keeps it back. */
export interface Busy { start: number; end: number; title: string; meeting?: boolean }

const plus = (n: number) => String(n).padStart(2, "0");
const dayOf = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${plus(d.getMonth() + 1)}-${plus(d.getDate())}`; };
/** A moment as minutes of `day`: 0 when it is before that day, a whole day when it is after it. */
function minuteOn(ts: number, day: string): number {
  const on = dayOf(ts), d = new Date(ts);
  return on < day ? 0 : on > day ? DAY : d.getHours() * HOUR + d.getMinutes();
}

/** The events that touch `day` (YYYY-MM-DD), in clock order. */
export function eventsOn(events: readonly DayEvent[], day: string): Busy[] {
  return events.flatMap((e): Busy[] => {
    const start = minuteOn(e.start, day), end = minuteOn(e.end, day);
    return end > start ? [{ start, end, title: e.title, ...(e.meeting ? { meeting: true } : {}) }] : [];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
}

/** "3 meetings", or "3 events" when one of them is something else or keeps back what it is. */
export function countWords(events: readonly Busy[]): string {
  const word = events.length > 0 && events.every((e) => e.meeting) ? "meeting" : "event";
  return `${events.length} ${word}${events.length === 1 ? "" : "s"}`;
}

/** "2 h 30 min", "45 min", "2 h", in one piece on a narrow day. */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / HOUR), min = minutes % HOUR;
  return [h ? `${h} h` : "", min || !h ? `${min} min` : ""].filter(Boolean).join(" ").replace(/ /g, "\u00a0");
}

/** The minutes of a day that events take; two at the same time take it once. */
export function takenMinutes(events: readonly Busy[]): number {
  let at = 0, sum = 0;
  for (const e of [...events].sort((a, b) => a.start - b.start)) {
    sum += Math.max(0, e.end - Math.max(at, e.start));
    at = Math.max(at, e.end);
  }
  return sum;
}

/** How much of a day is taken: "3 meetings" and "2 h 30 min"; null when nothing is on it. */
export function dayTaken(events: readonly DayEvent[], day: string): { count: string; long: string } | null {
  const on = eventsOn(events, day);
  return on.length ? { count: countWords(on), long: lengthWords(takenMinutes(on)) } : null;
}

/** "Keeps 3 meetings clear.", for the events that touch the hours from `from` to `to`; "" when none does. */
export function keptClear(events: readonly Busy[], from: number, to: number): string {
  const on = events.filter((e) => e.start < to && e.end > from);
  return on.length ? `Keeps ${countWords(on)} clear.` : "";
}

/** The most events the timeline shows before the rest fold into one line. */
export const MOST_EVENTS = 5;
/** The events that stand in the timeline when there are more: those still on or to come first, then the last that are over. */
export function folded(events: readonly Busy[], now: number): { shown: Busy[]; more: number } {
  if (events.length <= MOST_EVENTS) return { shown: [...events], more: 0 };
  const ahead = events.filter((e) => e.end > now), over = events.filter((e) => e.end <= now);
  const first = ahead.slice(0, MOST_EVENTS), before = MOST_EVENTS - first.length;
  return { shown: [...(before ? over.slice(-before) : []), ...first], more: events.length - MOST_EVENTS };
}

/**
 * When an hour begins in a free stretch: where the stretch does, but after an event that ends at an odd time at the next half
 * hour, when a whole hour still fits after it.
 */
export function startIn(gap: { start: number; end: number }, events: readonly Busy[]): number {
  const round = Math.ceil(gap.start / 30) * 30;
  return events.some((e) => e.end === gap.start) && gap.end - round >= HOUR ? round : gap.start;
}

const NARROW = /[\u2009\u202f\u00a0 ]+/g;
const time = (min: number) => `${plus(Math.floor(min / HOUR) % 24)}:${plus(min % HOUR)}`;
/** "3:00 – 3:45 PM", as this device writes a time. */
export function spanWords(start: number, end: number): string {
  const at = (min: number) => new Date(2000, 0, 1, Math.floor(min / HOUR), min % HOUR);
  try {
    const f = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    if (end < DAY) return f.formatRange(at(start), at(end)).replace(NARROW, "\u00a0").replace(/\u00a0?[–-]\u00a0?/, "\u00a0– ");
  } catch { /* a device without ranges says both in full */ }
  return `${clockWord(time(start))}\u00a0– ${clockWord(time(end))}`;
}
/** What an event is called: its title, or that it is on the schedule when Schedule keeps the title back. */
export const eventName = (e: { title: string }): string => e.title || "Something on your schedule";
