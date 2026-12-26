// When each thing in a recording is shown, with long waits shortened or as they were, and where its commands start.
import type { Event } from "./stream";

/** A longer wait than this is played as this long. */
export const WAIT_MAX = 2;
export interface Command { /** Its place in the events. */ index: number; at: number; name: string }
export interface Timeline { times: Float64Array; length: number; /** Seconds of waiting left out. */ skipped: number; commands: Command[] }

export function timeline(events: readonly Event[], length: number, skip: boolean): Timeline {
  const times = new Float64Array(events.length), commands: Command[] = [];
  let was = 0, now = 0;
  const step = (at: number) => { const wait = Math.max(0, at - was); now += skip ? Math.min(wait, WAIT_MAX) : wait; was = Math.max(was, at); return now; };
  events.forEach(([at, kind, data], index) => { times[index] = step(at); if (kind === "m") commands.push({ index, at: now, name: data }); });
  const all = step(length);
  return { times, length: all, skipped: Math.max(0, length - all), commands };
}
/** How many events have happened by this time. */
export function countAt(t: Timeline, at: number): number {
  let lo = 0, hi = t.times.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((t.times[mid] ?? 0) <= at) lo = mid + 1; else hi = mid; }
  return lo;
}
/** The command it is in: the last one that has started, or -1 before the first. `done` is how many events have been shown. */
export const commandAt = (t: Timeline, done: number): number => t.commands.filter((c) => c.index < done).length - 1;
/** The command to go to. Back goes to the start of this one first, unless that was only a moment ago. */
export function nextCommand(t: Timeline, done: number, at: number, dir: 1 | -1): Command | null {
  const now = commandAt(t, done), c = t.commands[now];
  return t.commands[dir === 1 ? now + 1 : c && at - c.at > 1.5 ? now : now - 1] ?? null;
}
