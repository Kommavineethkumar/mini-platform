// The days in a row that people kept a habit going between them: every day it is due, at least one of them did it. Pure.
//
// In the team room, beside the rest of together.ts:
//   r:<habit>    the first and the newest day of it, and nothing of whose days they were
// What people share goes back only 7 days, so that is where a longer run is remembered. Everyone's computer works out the same from it
// and from the days it sees, and whoever sees it first writes the next day in.
import type { SharedHabit } from "./together";
import { DAY_IDS, type DayId, weekdayOf } from "./days";

/** Both as days, both in it. */
export interface Run { from: number; to: number }
/** The longest one there can be. */
export const RUN_DAYS = 3660;
/** Fewer than this is not worth a word. */
const RUN_SHOWN = 3;
/** How far back everybody's days are surely there: one day less than what they share, for whoever is a day ahead. */
const SURE_DAYS = 5;

type DidIt = (day: number) => boolean;
const isDue = (h: SharedHabit, day: number) => h.every === "day" || h.days.includes(DAY_IDS[weekdayOf(day)] as DayId);
function lastWhere(from: number, to: number, good: (day: number) => boolean): number | undefined {
  for (let d = to; d >= from; d--) if (good(d)) return d;
  return undefined;
}

/** The run that is on. Today does not end it while it is not over. `stopped`: the day nobody did it that it goes back to. */
function runOn(h: SharedHabit, did: DidIt, was: Run | undefined, today: number): (Run & { count: number; stopped: number }) | null {
  if (h.every === "week") return null;
  let from = 0, to = 0, count = 0;
  // Somebody further east may have done tomorrow. It does not count over a today that nobody did yet: for them that day is missed.
  let d = isDue(h, today) && !did(today) ? today - 1 : today + 1;
  const add = () => { if (!count) to = d; from = d; count++; };
  for (; d > today - RUN_DAYS; d--) {
    if (!isDue(h, d)) continue;
    if (did(d)) add();
    else if (d <= today) {
      if (!was || d >= today - SURE_DAYS || d > was.to || d < was.from) break;
      for (; d >= was.from; d--) if (isDue(h, d)) add();
      break;
    }
  }
  return count ? { from, to, count, stopped: d } : null;
}

/** "12 days in a row", or "" while it is too short to say. */
export function runWords(h: SharedHabit, did: DidIt, was: Run | undefined, today: number): string {
  const n = runOn(h, did, was, today)?.count ?? 0;
  return n < RUN_SHOWN ? "" : `${n} ${h.every === "day" ? "days" : "times"} in a row`;
}

/** What to remember of it from now on; undefined when what is there still holds. */
export function runNext(h: SharedHabit, did: DidIt, was: Run | undefined, today: number): Run | null | undefined {
  const now = runOn(h, did, was, today), next = now && now.count >= RUN_SHOWN ? { from: now.from, to: now.to } : undefined;
  if (!was) return next;
  if (h.every === "week") return null;
  // A day that was in it, and was taken back since.
  const back = lastWhere(Math.max(was.from, today - SURE_DAYS), Math.min(was.to, today + 1), (d) => isDue(h, d) && !did(d));
  // One that began in the days everybody sees is counted from those.
  if (back !== undefined) return was.from < today - SURE_DAYS ? { from: was.from, to: back - 1 } : next ?? null;
  if (!now || !next || (next.from >= was.from && next.to <= was.to)) return undefined;
  // A day nobody did may still be filled in by somebody who was not online. Until it is too long ago for that, the run before it stays.
  return next.from <= was.to || now.stopped < today - SURE_DAYS ? next : undefined;
}
