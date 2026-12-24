// When a watch is checked next, and how to say it. Pure.
import { nextCheckAt, type Power } from "../../core/backgroundLimits";
import { lasting } from "./health";
import { DAY, EVERY_MAX, EVERY_MIN, EVERY_WORDS, HOUR, MINUTE, type ProblemCode, type Watch } from "./types";

/** Minutes from "hour", "day", "week", "month", "30m", "2h", "3d" or a number of minutes. Null when it is none of these or out of range. */
export function everyOf(v: unknown): number | null {
  const n = typeof v === "number" ? v
    : typeof v !== "string" ? Number.NaN
    : v in EVERY_WORDS ? EVERY_WORDS[v as keyof typeof EVERY_WORDS]
    : (() => { const m = /^(\d{1,5})\s*([mhd])$/.exec(v.trim().toLowerCase()); return m ? Number(m[1]) * { m: 1, h: 60, d: 1440 }[m[2] as "m" | "h" | "d"] : Number.NaN; })();
  return Number.isInteger(n) && n >= EVERY_MIN && n <= EVERY_MAX ? n : null;
}
export const atOf = (v: unknown): string | null => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);

/** "every hour", "every 15 minutes", "every day at 08:00", "every week". */
export function everyWords(every: number, at?: string): string {
  const one = (n: number, unit: string) => (n === 1 ? `every ${unit}` : `every ${n} ${unit}s`);
  const base = every === EVERY_WORDS.month ? "every month" : every % 10080 === 0 ? one(every / 10080, "week") : every % 1440 === 0 ? one(every / 1440, "day") : every % 60 === 0 ? one(every / 60, "hour") : one(every, "minute");
  return at && every >= 1440 ? `${base} at ${at}` : base;
}

/** The time of day nearest to `t`, no earlier than `after`. */
function snapped(t: number, at: string, after: number): number {
  const d = new Date(t), h = Number(at.slice(0, 2)), m = Number(at.slice(3));
  const day = (o: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + o, h, m).getTime();
  const near = [day(-1), day(0), day(1)].filter((x) => x > after).sort((a, b) => Math.abs(a - t) - Math.abs(b - t));
  return near[0] ?? t;
}

/** The next check after a good one at `now`. On the battery a page is looked at once an hour at most. */
export function nextCheck(w: Pick<Watch, "every" | "at">, now: number, power?: Power): number {
  // Without a time of day, on a mark shared with the other watches, so the computer wakes once for several pages.
  return w.at && w.every >= 1440 ? snapped(now + w.every * MINUTE, w.at, now + MINUTE) : nextCheckAt(now, w.every * MINUTE, power ? { power } : {});
}

/**
 * After a failed one: sooner than usual at first, since most failures pass, then further and further apart, up to a day (or the
 * watch's own pace when that is slower). `retryAfter` (ms) is what the site asked for. One that will not pass by itself is looked at
 * once more, to be sure (`n`: times in a row for this same reason), and then once a day.
 */
export function nextAfterFail(w: Pick<Watch, "every" | "at">, fails: number, p: ProblemCode, now: number, retryAfter = 0, n = fails): number {
  const usual = w.every * MINUTE;
  if (p === "no_connection") return now + 15 * MINUTE;
  if (p === "blocked") return now + HOUR; // asks the policy, not the site
  const wait = lasting(p) ? (n < 2 ? (p === "human_check" ? HOUR : 20 * MINUTE) : Math.max(usual, DAY)) : p === "slow_down" ? Math.max(usual, HOUR) * 2 ** Math.min(fails - 1, 4)
    : fails <= 2 ? Math.min(usual, fails * 20 * MINUTE) : usual * 2 ** Math.min(fails - 2, 6);
  return now + Math.max(Math.min(wait, Math.max(DAY, usual)), Math.min(retryAfter, 7 * DAY));
}

/** Seconds or a date in a `Retry-After`, as ms from now. 0 when there is none. */
export function retryAfterMs(v: string | undefined, now: number): number {
  if (!v) return 0;
  const n = /^\d{1,7}$/.test(v.trim()) ? Number(v) * 1000 : Date.parse(v) - now;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** How often the host must wake the watcher: every 5 minutes while something is checked more than once an hour or the last go did not
 *  get to everything (`behind`), else every 15. */
export const tickMinutes = (watches: readonly Pick<Watch, "status" | "every" | "nextAt">[], behind = false): number | null => {
  const on = watches.filter((w) => w.status === "on");
  return on.length ? (behind || on.some((w) => w.every < 60) ? 5 : 15) : null;
};
