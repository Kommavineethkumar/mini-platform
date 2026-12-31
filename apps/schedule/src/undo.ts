// Taking back the last delete, move or resize. What was there before is kept only in this view's memory, with the room it was
// in and the version the change left behind: an undo writes only over exactly that version, so it never undoes someone else's
// change, and an event that is already back is left alone.
import { clock, dayKey, type ScheduleEvent, type Span } from "./model";
import { daysOf, fromTo, isWholeDays, lastDayOf } from "./wholeDays";

interface Written { seq: number; pending?: boolean }
/** The part of a room an undo uses. */
export interface UndoRoom {
  get(id: string): (Written & { value: ScheduleEvent }) | undefined;
  update(id: string, value: ScheduleEvent, o?: { ifSeq?: number }): Promise<Written>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}

export interface Undoable<R extends UndoRoom = UndoRoom> {
  room: R;
  private: boolean;
  id: string;
  /** The event as it was; null when the change added it. */
  value: ScheduleEvent | null;
  /** The version that was, and the one the change made; no `after` when the event was deleted. */
  before: number;
  after?: number;
  /** One date of a series that became an event by itself (oneDate.ts): it goes when the series has its date back. */
  made?: { id: string; seq: number };
  /** The day it was on, for saying where it is again. */
  day: number;
  /** A move or a resize: steps that follow each other closely are one change to take back. */
  step?: boolean;
  /** What the message calls it: a "block" of time, unless it was added as an event. The weekdays of one event (weekdays.ts) are taken back
   *  together or not at all: with one of them changed since, the others alone would leave dates twice, or none. */
  noun?: "event" | "weekday";
  /** Other events the same press changed: they are taken back with it. */
  also?: Undoable<R>[];
}

export type TakenBack = "done" | "queued" | "changed";

/** How many changes can be taken back, one after another. */
export const UNDO_KEPT = 10;
/** Mod+Z reaches this far back; a press on the message itself is as good as the message is there. */
export const UNDO_KEY_MS = 2 * 60_000;

/** Moves of one event closer together than this are one change: a nudge with the keys is many short steps. */
export const STEP_MS = 1_500;

/** The last changes, newest last. `take` gives the newest still wanted, and it is then no longer there. */
export class UndoStack<R extends UndoRoom> {
  private kept: { it: Undoable<R>; at: number }[] = [];

  /** Answers what is kept: `it`, or the earlier step it became part of. */
  add(it: Undoable<R>, now: number): Undoable<R> {
    const last = this.kept[this.kept.length - 1];
    if (last?.it.step && it.step && last.it.room === it.room && last.it.id === it.id && last.it.after === it.before && now - last.at <= STEP_MS) {
      last.it = { ...last.it, after: it.after };
      last.at = now;
      return last.it;
    }
    this.kept = [...this.kept, { it, at: now }].slice(-UNDO_KEPT);
    return it;
  }
  /** `it` was replaced by another change: it can no longer be taken back by itself. */
  drop(it: Undoable<R> | undefined): void { this.kept = this.kept.filter((k) => k.it !== it); }
  clear(): void { this.kept = []; }

  /** Whether the newest change is recent enough for the keyboard. */
  fresh(now: number): boolean {
    const last = this.kept[this.kept.length - 1];
    return last !== undefined && now - last.at <= UNDO_KEY_MS;
  }

  take(): Undoable<R> | undefined { return this.kept.pop()?.it; }

  /** `it` was put back as version `seq`: an older change to the same event now follows from that one. */
  putBack(it: Undoable<R>, seq: number): void {
    for (const older of this.kept.flatMap((k) => [k.it, ...(k.it.also ?? [])])) {
      if (older.room === it.room && older.id === it.id && older.after === it.before) older.after = seq;
      if (older.room === it.room && older.made?.id === it.id && older.made.seq === it.before) older.made = { id: it.id, seq };
    }
  }
}

/** Whether the event is no longer as the change left it. */
function changedSince(it: Undoable): boolean {
  const now = it.room.get(it.id);
  return it.after === undefined ? !!now : !now || !!now.pending || now.seq !== it.after;
}

/** Put the event back as it was. Throws what the room throws. */
export async function takeBack(it: Undoable): Promise<{ result: TakenBack; seq: number }> {
  if (changedSince(it)) return { result: "changed", seq: 0 };
  if (it.value === null) { await it.room.remove(it.id, { ifSeq: it.after ?? 0 }); return { result: "done", seq: 0 }; }
  if (it.made) {
    // Gone first, so the date is never there twice; already gone is fine, and what makes trying again work.
    const made = it.room.get(it.made.id);
    if (made && (made.pending || made.seq !== it.made.seq)) return { result: "changed", seq: 0 };
    if (made) await it.room.remove(it.made.id, { ifSeq: it.made.seq });
  }
  const saved = await it.room.update(it.id, it.value, { ifSeq: it.after ?? 0 });
  return { result: saved?.pending ? "queued" : "done", seq: saved?.seq ?? 0 };
}

/** Takes back everything one press changed, one event after the other. What the room refuses stops it: `rest` is what is still to do. */
export async function takeBackAll<R extends UndoRoom>(it: Undoable<R>): Promise<{ done: { it: Undoable<R>; seq: number }[]; queued: number; changed: number; error?: unknown; rest?: Undoable<R> }> {
  const { also = [], ...one } = it;
  const all: Undoable<R>[] = [one, ...also];
  const out = { done: [] as { it: Undoable<R>; seq: number }[], queued: 0, changed: 0 };
  if (it.noun === "weekday" && all.some(changedSince)) return { ...out, changed: all.length };
  for (const [i, x] of all.entries()) {
    try {
      const { result, seq } = await takeBack(x);
      if (result === "done") out.done.push({ it: x, seq }); else out[result]++;
    } catch (error) { return { ...out, error, rest: it.also ? { ...x, also: all.slice(i + 1) } : it }; }
  }
  return out;
}

const dayWords = (ts: number, now: number): string => new Date(ts).toLocaleDateString(undefined, {
  weekday: "short", month: "short", day: "numeric", ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
});

/** The message after an undo. */
export const backSaid = (day: number, now: number): string => `Put back on ${dayWords(day, now)}`;

/** The message after an undo of blocks of time (or events) that one press added, moved or took away. */
export const blocksBackSaid = (n: number, noun = "block"): string => (noun === "weekday" ? "Undone" : n === 1 ? `Undone for 1 ${noun}` : `Undone for ${n} ${noun}s`);
/** What an undo left alone. */
export const leftSaid = (n: number, of: number, noun = "block"): string =>
  of === 1 || noun === "weekday" ? "That event has changed since, so it was left as it is." : `${n} of ${of} ${noun}s changed since, so ${n === 1 ? "it was left as it is" : "they were left as they are"}.`;

/** The message after a drag or its keys: where the event is now. A series says that every time of it changed, and with `oneDay` that
 *  only this one of its weekdays did. No title: it is on screen. */
export function movedSaid(from: Span, to: Span, series: boolean, now: number, hour12: boolean, oneDay = false): string {
  if (isWholeDays(to) && !series) return daysOf(to) === 1 ? `Moved to ${dayWords(to.start, now)}, all day` : `Moved to ${dayWords(to.start, now)} to ${dayWords(lastDayOf(to), now)}`;
  const times = isWholeDays(to) ? "all day" : fromTo(to, hour12);
  if (series && oneDay) {
    const day = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "long" });
    return `Changed every ${day(from.start)}${day(from.start) === day(to.start) ? "" : ` to ${day(to.start)}`}: ${times}`;
  }
  if (series) return `Changed every time it repeats: ${times}`;
  // An end at midnight still belongs to the day it closes.
  if (from.start === to.start) return `Now ends ${dayKey(to.end - 1) === dayKey(to.start) ? "" : `on ${dayWords(to.end, now)} `}at ${clock(to.end, hour12)}`;
  return dayKey(from.start) === dayKey(to.start) ? `Moved to ${times}` : `Moved to ${dayWords(to.start, now)}, ${times}`;
}

/** The message after Save in the form: where the event is now, or only that it was saved when its times are the same. */
export function savedSaid(from: ScheduleEvent, to: ScheduleEvent, now: number, hour12: boolean): string {
  const [was, is] = [from.repeat ?? "none", to.repeat ?? "none"];
  return was !== is || (from.start === to.start && from.end === to.end) ? "Changes saved" : movedSaid(from, to, is !== "none", now, hour12);
}

/** The message after a new event was saved on a day that is not on screen. */
export const addedSaid = (at: Span, now: number, hour12: boolean): string => (isWholeDays(at) && daysOf(at) > 1
  ? `Added from ${dayWords(at.start, now)} to ${dayWords(lastDayOf(at), now)}, all day`
  : `Added to ${dayWords(at.start, now)}, ${isWholeDays(at) ? "all day" : fromTo(at, hour12)}`);

/** The message after one date of a series was changed by itself. */
export const oneChangedSaid = (day: number, now: number): string => `Changed only ${dayWords(day, now)}`;

/** The message after a date of a series and every later one were changed. */
export const laterChangedSaid = (day: number, now: number): string => `Changed ${dayWords(day, now)} and later`;

/** The message after a delete. `day` is set when only one time of a series went, and with `later` every one after it. */
export function deletedSaid(o: { series: boolean; shared: boolean; day?: number; later?: boolean }, now: number): string {
  const what = o.day !== undefined ? (o.later ? `Deleted ${dayWords(o.day, now)} and later` : `Deleted on ${dayWords(o.day, now)}`) : o.series ? "Repeating event deleted" : "Event deleted";
  return o.shared ? `${what} for everyone` : what;
}
