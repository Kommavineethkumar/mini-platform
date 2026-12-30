// One date of a repeating event on its own: that date is taken out of the series and becomes an event by itself, so a changed
// time, title or place on it leaves every other date as it was.
import { dateInput, dayOfInput } from "./form";
import { addDays, daysBetween, skipDay, type ScheduleEvent, type Span } from "./model";

interface Written { seq: number; pending?: boolean }
/** The part of a room this uses. */
export interface OneDateRoom {
  update(id: string, value: ScheduleEvent, o?: { ifSeq?: number }): Promise<Written>;
}

/** The series' event at `at`, by itself: nothing about repeating stays on it. */
export function oneOf(series: ScheduleEvent, at: Span): ScheduleEvent {
  const { repeat: _repeat, every: _every, count: _count, until: _until, skipped: _skipped, zone: _zone, ...event } = series;
  return { ...event, start: at.start, end: at.end };
}

export interface Split {
  id: string;
  /** The version of the series this was worked out from: a newer one is refused, not overwritten. */
  seq: number;
  /** The series without the change. */
  series: ScheduleEvent;
  /** The date that leaves it, `YYYY-MM-DD`. */
  day: string;
  /** What the series is without what leaves it, when that is more than the one date (laterDates.ts). */
  rest?: ScheduleEvent;
  /** What that date becomes, and the id it is kept under. */
  value: ScheduleEvent;
  newId: string;
}

/**
 * Take one date out of a series and keep it as `value`. The series is written first, so a refusal there changes nothing; when
 * the new event is refused, the date is put back into the series.
 */
export async function splitDate(room: OneDateRoom, s: Split): Promise<{ seq: number; made: number; queued: boolean }> {
  const rest = s.rest ?? skipDay(s.series, s.day);
  if (!rest) throw new Error("Too many dates of this event were changed or deleted one at a time. Change every time instead.");
  const saved = await room.update(s.id, rest, { ifSeq: s.seq });
  try {
    const made = await room.update(s.newId, s.value, { ifSeq: 0 });
    return { seq: saved.seq, made: made.seq, queued: !!(saved.pending || made.pending) };
  } catch (e) {
    try { await room.update(s.id, s.series, { ifSeq: saved.seq }); }
    catch { throw new Error(`${s.rest ? "The repeating event now ends before this date, but the dates from here on could not be saved. Add them again as a new event." : "The date was taken out of the repeating event, but could not be saved by itself. Add it again as a new event."} ${e instanceof Error ? e.message : ""}`.trim()); }
    throw e;
  }
}

/** `date` as many days on as `to` is from `from`; left alone while it is not a real day. */
export function shiftDate(date: string, from: string, to: string): string {
  const [at, a, b] = [dayOfInput(date), dayOfInput(from), dayOfInput(to)];
  if (at === null || a === null || b === null) return date;
  return dateInput(addDays(at, daysBetween(a, b)));
}
