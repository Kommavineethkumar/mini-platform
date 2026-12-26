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

/**
 * The next `at` for a check every `days` days: that many days on, whatever the hour of this one, so a look late in the evening or by
 * hand never costs the next morning's. With one every day it is the next time the clock says `at`, today's too, unless it is so near
 * that this look was for it.
 */
function onTheDay(now: number, at: string, days: number): number {
  const h = Number(at.slice(0, 2)), m = Number(at.slice(3));
  const on = (from: number, add: number) => { const d = new Date(from); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m).getTime(); };
  if (days > 1) return on(now + MINUTE, days); // a round may begin half a minute early, and `at` may be midnight
  const from = now + EVERY_MIN * MINUTE, today = on(from, 0);
  return today >= from ? today : on(from, 1);
}

/** The next check after a good one at `now`. On the battery a page is looked at once an hour at most. */
export function nextCheck(w: Pick<Watch, "every" | "at">, now: number, power?: Power): number {
  // Without a time of day, on a mark shared with the other watches, so the computer wakes once for several pages.
  return w.at && w.every >= 1440 ? onTheDay(now, w.at, Math.round(w.every / 1440)) : nextCheckAt(now, w.every * MINUTE, power ? { power } : {});
}

/** The host wakes the watcher at most this often (`tickMinutes`), and a round of checks takes up to two minutes. */
const ROUND = 5 * MINUTE, JITTER = 2 * MINUTE;
/**
 * Whether a watch is looked at in the round that begins now. The next check stands on a shared mark up to five minutes after its time,
 * and the host's rounds fall between the marks: waiting for the mark made every pace a round longer, so "every hour" was 75 minutes.
 * One that is due before the next round could come is taken now, unless a site asked for a wait or the person named the time of day.
 */
export function isDue(w: Pick<Watch, "status" | "nextAt" | "lastAt" | "at" | "problem">, now: number): boolean {
  if (w.status !== "on") return false;
  const at = w.nextAt ?? 0;
  if (at <= now + MINUTE / 2) return true;
  return !w.at && !w.problem && w.lastAt !== undefined && at < now + ROUND && now - w.lastAt >= EVERY_MIN * MINUTE - JITTER;
}

/**
 * What a clock that was wrong left behind, put right. When the last check is ahead of the clock, the clock was put back since: the times
 * of that stretch become now and the watch is looked at at once, or it would wait for the day the clock had shown. A watch that ended
 * on such a day goes on. And a check at a time of day follows the clock where the person is now. The same object when all is well.
 */
export function mended(w: Watch, now: number): Watch {
  const late = now + JITTER, past = <T extends number | undefined>(t: T): T => (t !== undefined && t > late ? now : t) as T;
  const ahead = Math.max(w.createdAt, w.updatedAt, w.lastAt ?? 0) > late, early = w.status === "ended" && w.until > late;
  if (ahead || early) {
    const on = early ? "on" as const : w.status, made = past(w.createdAt);
    return {
      ...w, status: on, createdAt: made, updatedAt: past(w.updatedAt), until: w.until - (w.createdAt - made), nextAt: on === "on" ? now : w.nextAt,
      ...(w.lastAt !== undefined ? { lastAt: past(w.lastAt) } : {}), ...(w.lastOkAt !== undefined ? { lastOkAt: past(w.lastOkAt) } : {}), ...(w.lastChangeAt !== undefined ? { lastChangeAt: past(w.lastChangeAt) } : {}),
      ...(w.lastMatch ? { lastMatch: { ...w.lastMatch, at: past(w.lastMatch.at) } } : {}), ...(w.confirm ? { confirm: { ...w.confirm, at: past(w.confirm.at) } } : {}), ...(w.noticed ? { noticed: { ...w.noticed, at: past(w.noticed.at) } } : {}),
      ...(w.problem ? { problem: { ...w.problem, since: past(w.problem.since), first: past(w.problem.first), at: past(w.problem.at) } } : {}),
      ...(w.gap && w.gap.to > late ? { gap: undefined } : {}),
    };
  }
  if (w.status !== "on" || !w.at || w.every < 1440 || w.problem || w.confirm || w.lastAt === undefined || w.lastAt !== w.lastOkAt || !w.nextAt || w.nextAt <= now) return w;
  const next = nextCheck(w, w.lastAt);
  return next === w.nextAt ? w : { ...w, nextAt: Math.max(now, next) };
}

/** Between two tries of a site that has been down for hours: this share of the time it has been down, and never longer than this. */
const DOWN_SHARE = 6, DOWN_APART = 3 * HOUR;
/**
 * After a failed one: sooner than usual at first, since most failures pass, then further apart the longer it goes on (`since`: when it
 * began), so that news is late by a sixth of the time the site was down, three hours at most, while a site that stays down is asked
 * less than a quarter as often as one that answers every quarter of an hour. A watch that
 * looks once a day or less is tried through the first day like the others, and then once a day.
 * On the battery the tries are an hour apart at least, as the checks are. `retryAfter` (ms) is what the site asked for. One that says it is asked too often is
 * left alone for longer each time. One that will not pass by itself is looked at once more, to be sure (`n`: times in a row for this
 * same reason), and then once a day. A site that gives no answer at all is asked at the watch's own pace for a day first: with one
 * watched page nobody can tell a dead site from a lost connection, and a long evening without one must not cost the next day's checks.
 */
export function nextAfterFail(w: Pick<Watch, "every" | "at">, fails: number, p: ProblemCode, now: number, { retryAfter = 0, n = fails, since = now, power }: { retryAfter?: number; n?: number; since?: number; power?: Power } = {}): number {
  const usual = w.every * MINUTE, often = power === "battery" ? HOUR : Math.min(usual, HOUR), down = Math.max(0, now - since), long = down >= DAY;
  // Two dead sites and nothing else to ask look like a lost connection for as long as they are watched.
  if (p === "no_connection") return now + (long ? HOUR : 15 * MINUTE);
  if (p === "blocked") return now + HOUR; // asks the policy, not the site
  const wait = lasting(p) ? (n < 2 ? (p === "human_check" ? HOUR : 20 * MINUTE) : Math.max(usual, DAY))
    : p === "slow_down" ? Math.min(Math.max(usual, HOUR) * 2 ** Math.min(fails - 1, 4), Math.max(DAY, usual))
    : fails <= 2 ? Math.min(usual, fails * 20 * MINUTE)
    : long ? Math.max(Math.min(usual, DAY), DOWN_APART)
    : p === "offline" || p === "no_site" ? often
    : Math.min(Math.max(often, down / DOWN_SHARE), DOWN_APART);
  return now + Math.max(wait, Math.min(retryAfter, 7 * DAY));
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
