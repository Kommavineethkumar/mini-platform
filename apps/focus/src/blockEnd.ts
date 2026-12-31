// Putting right when a finished block really ended: somebody went on after the time was up, or it ran on while they were elsewhere. Only
// the end of the record moves (`focus.digests`), and the minutes with it, so what a pause took off stays off. Its name can be put right too. One that should not count
// at all (a try, or Finish pressed by mistake) is taken out, with a way back. Pure.
import { KEPT_BLOCKS } from "./spentTime";

export const LOG_KEY = "focus.digests";
/** Offered from this long after a block ran out, and until it is too long ago to be the same stretch of work. */
export const WENT_ON_MIN = 5;
export const WENT_ON_MAX = 180;
const MINUTE = 60_000;

export interface Ended { id: string; title: string; completedAt: string; focusedMin: number; plannedMin?: number; category?: string; /** What gave it its name, so the name is not changed here. */ linkedTaskId?: string; linkedHourId?: string }
const minuteOf = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;

/** The ends a block may be given: a minute after it began at the earliest, and at most now, or when the next one began. Null when none fits. */
export function endsWithin(d: Ended, list: readonly Ended[], now: number): { from: number; to: number } | null {
  const began = Date.parse(d.id);
  if (!Number.isFinite(began)) return null;
  const later = list.map((x) => Date.parse(x.id)).filter((at) => at > began);
  const from = minuteOf(began) + MINUTE, to = Math.min(now, ...later);
  return to >= from ? { from, to } : null;
}

/** The minutes it counts with another end: as many more or fewer as the end moved. */
export const minutesWith = (d: Ended, end: number): number => Math.max(0, d.focusedMin + Math.round((end - Date.parse(d.completedAt)) / MINUTE));

/** "14:05" as the moment it names within `range`, on the day it began or the one after; null when it is not in it. */
export function endAsTyped(typed: string, range: { from: number; to: number }): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(typed.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const day = new Date(range.from);
  for (const next of [0, 1]) {
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + next, Number(m[1]), Number(m[2])).getTime();
    if (at >= range.from && at <= range.to) return at;
    // The night the clocks go back a time comes twice: the second one, when only that fits. They go back an hour, or half of one.
    const again = [30, 60].map((n) => at + n * MINUTE).find((t) => typedOf(t) === typedOf(at) && t >= range.from && t <= range.to);
    if (again !== undefined) return again;
  }
  return null;
}
export const typedOf = (ms: number): string => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/** The last block, when it ran to its end a while ago and nothing has started since: maybe the person went on. */
export function wentOn(list: readonly Ended[], now: number): { block: Ended; minutes: number } | null {
  const [d] = [...list].sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  if (!d || d.plannedMin === undefined || d.focusedMin < d.plannedMin) return null;
  const minutes = Math.floor((now - Date.parse(d.completedAt)) / MINUTE);
  return minutes >= WENT_ON_MIN && minutes <= WENT_ON_MAX && new Date(now).toDateString() === new Date(d.completedAt).toDateString() ? { block: d, minutes } : null;
}

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null;
const idOf = (v: unknown) => (isBag(v) ? v.id : undefined);

/** Where the record that was shown stands in the log. Throws when it is gone or is not as it was shown. */
function find(stored: unknown, d: Ended): { log: unknown[]; at: number; was: Bag } {
  const log = Array.isArray(stored) ? stored : [], at = log.findIndex((x) => idOf(x) === d.id), was = log[at];
  if (!isBag(was) || was.completedAt !== d.completedAt || was.focusedMin !== d.focusedMin || (was.title ?? "") !== d.title) throw new Error("This block changed since. Look at it again.");
  return { log, at, was };
}

/** The log without one record, and that record as it was stored, for the way back. */
export function withoutBlock(stored: unknown, d: Ended): { log: unknown[]; gone: unknown } {
  const { log, at, was } = find(stored, d);
  return { log: log.filter((_, i) => i !== at), gone: was };
}

/** A record that was taken out, back where it stood: the log is in the order the blocks began. */
export function withBlock(stored: unknown, gone: unknown): unknown[] {
  const log = Array.isArray(stored) ? stored : [], id = idOf(gone);
  if (typeof id !== "string" || log.some((x) => idOf(x) === id)) return log;
  const next = log.findIndex((x) => Date.parse(String(idOf(x))) > Date.parse(id)), at = next < 0 ? log.length : next;
  return [...log.slice(0, at), gone, ...log.slice(at)].slice(-KEPT_BLOCKS);
}

/** The stored log with one record's end moved, and its minutes with it unless they are given, and with another name when there is one. Throws when the record is gone or is not the one that was shown. */
export function withEnd(stored: unknown, d: Ended, end: number, focusedMin = minutesWith(d, end), title = d.title): unknown[] {
  const { log, at, was } = find(stored, d);
  const summary = `Focused ${focusedMin} min on "${title || "Focus block"}"${d.category ? ` (${d.category})` : ""}`;
  return log.map((x, i) => (i === at ? { ...was, completedAt: new Date(end).toISOString(), focusedMin, ...(title === d.title ? {} : { title }), summary } : x)).slice(-KEPT_BLOCKS);
}
