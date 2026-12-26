// The timers of what is being cooked: how one reads, and in which order they stand. The time itself is Mini's to keep. Pure.
import type { CookTimer } from "./unfinished";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** One that was up this long ago, and nobody said they saw it, is let go. */
const OLD = 30 * MINUTE;

export const leftOf = (t: CookTimer, now: number): number => Math.max(0, t.left ?? t.at - now);
export const isUp = (t: CookTimer, now: number): boolean => t.left === undefined && t.at <= now;
export const isGoing = (t: CookTimer, now: number): boolean => t.left === undefined && t.at > now;

/** "9:05", or "1:02:00" from an hour on. A second that has begun counts, so that it ends on 0:00. */
export function clockText(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / SECOND), two = (n: number): string => String(n).padStart(2, "0"), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** The same for a screen reader, which is not told every second: "9 minutes", "less than a minute". */
export function spokenLeft(ms: number): string {
  if (ms < MINUTE) return "less than a minute";
  const h = Math.floor(ms / HOUR), m = Math.floor(ms / MINUTE) % 60;
  return [h ? `${h} hour${h === 1 ? "" : "s"}` : "", m ? `${m} minute${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}
/** From 1, just begun, to 0. One that was given more time is full again, never more than that. */
export const share = (t: CookTimer, now: number): number => Math.min(1, leftOf(t, now) / Math.max(MINUTE, t.minutes * MINUTE));

/** Those that are up come first, then the next one to be up; a paused one waits at the end. */
export function inOrder<T extends { timer: CookTimer }>(rows: readonly T[], now: number): T[] {
  const rank = ({ timer }: T): number => (isUp(timer, now) ? 0 : timer.left === undefined ? 1 : 2);
  return rows.filter(({ timer }) => timer.left !== undefined || now - timer.at < OLD).sort((a, b) => rank(a) - rank(b) || a.timer.at - b.timer.at);
}
