// The times someone said they are in for (focusTogether.ts, repeatPlans.ts), as Focus's worker keeps them to say so when one begins,
// also with Focus closed. Import-free apart from the plans themselves, and it reads no clock: the moment is always given.
//
// A closed Focus follows no room. So this looks a week ahead and no further: a plan somebody stopped meanwhile is not said for long.
import { BLOCK_MIN } from "./moreTime";
import { cleanWords, minutesLeft, planRows } from "./focusTogether";
import { repeatRows, sorted, type PlansEntry } from "./repeatPlans";

const MINUTE = 60_000;
/** Where the worker keeps them. */
export const TIMES_KEY = "focus.together.times";
export const AHEAD_MS = 7 * 24 * 60 * MINUTE;
/** From one place, and from all of them. */
export const TIMES_MAX = 40, KEPT_MAX = 200;

/** `others`: how many more are in. `place`: the team or project it was planned in; a workspace has several. */
export interface TogetherTime { start: number; end: number; words: string; others: number; place?: string }

/** Every time from now on that `me` is in, within a week, soonest first. */
export function timesOf(entries: readonly PlansEntry[], me: string, now: number): TogetherTime[] {
  const found = new Map<string, TogetherTime>(), until = now + AHEAD_MS;
  const add = (rows: ReturnType<typeof planRows>) => {
    for (const r of rows) if (r.me && r.start <= until) found.set(r.key, { start: r.start, end: r.end, words: r.words, others: r.others.length });
  };
  add(planRows(sorted(entries).once, me, now));
  // A plan that repeats has a line for its next time alone, so it is asked again at each time there is.
  for (let at = now, i = 0; i < TIMES_MAX; i++) {
    const rows = repeatRows(entries, me, at);
    add(rows);
    const next = Math.min(...rows.map((r) => r.start).filter((s) => s > at));
    if (next > until) break;
    at = next;
  }
  return [...found.values()].sort((a, b) => a.start - b.start || a.end - b.end).slice(0, TIMES_MAX);
}

/** What was kept or handed over, read with care: only whole times that are not over. */
export function readTimes(value: unknown, now: number): TogetherTime[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v: unknown) => {
    const t = (typeof v === "object" && v !== null ? v : {}) as Partial<TogetherTime>;
    if (typeof t.start !== "number" || typeof t.end !== "number" || !Number.isSafeInteger(t.start) || !Number.isSafeInteger(t.end)) return [];
    if (t.start <= 0 || t.end <= t.start || t.end <= now || t.start > now + AHEAD_MS + MINUTE) return [];
    return [{ start: t.start, end: t.end, words: typeof t.words === "string" ? cleanWords(t.words) : "", others: typeof t.others === "number" && t.others > 0 ? Math.floor(t.others) : 0, ...(typeof t.place === "string" ? { place: t.place.slice(0, 200) } : {}) }];
  }).sort((a, b) => a.start - b.start || a.end - b.end).slice(0, KEPT_MAX);
}

/** Enough of it is left for a block. */
export const stillOn = (t: TogetherTime, now: number): boolean => t.start <= now && minutesLeft(t, now) >= BLOCK_MIN;
/** The first minute in which it is too late to begin. */
const tooLate = (t: TogetherTime) => (Math.floor(t.end / MINUTE) - BLOCK_MIN + 1) * MINUTE;

/** When to look again: the next time that begins, or the end of the one that is being said. */
export function nextLook(times: readonly TogetherTime[], told: number | undefined, now: number): number | undefined {
  const at = times.flatMap((t) => [t.start, ...(t.start === told ? [tooLate(t)] : [])]).filter((ms) => ms > now);
  return at.length ? Math.min(...at) : undefined;
}

/** That minute once a year, on the clock of UTC: the entry is made anew each time it has run. */
export const minuteOnce = (ms: number): string => {
  const d = new Date(Math.ceil(ms / MINUTE) * MINUTE);
  return `${d.getUTCMinutes()} ${d.getUTCHours()} ${d.getUTCDate()} ${d.getUTCMonth() + 1} *`;
};
