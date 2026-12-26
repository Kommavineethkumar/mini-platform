// When to start cooking, to eat at a chosen time: each dish counted back from it, the first one to begin on top. Pure.

export interface Timed { id: string; name: string; minutes: number }
export interface Start extends Timed { /** When it has to be begun. */ at: number }
const MIN = 60_000;
/** When dinner usually is, for the first time the field shows. */
const USUAL = 19 * 60;
/** Times are offered on the quarter hour. */
const STEP = 15;

const two = (n: number): string => String(n).padStart(2, "0");
export const clockOf = (at: number): string => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** The next time it is `eat` ("19:30"): today, or tomorrow once that has passed. By the clock on the wall, also when it changes that night. */
export function nextAt(eat: string, now: number): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(eat);
  if (!m) return null;
  const d = new Date(now); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
/** What the field starts with: seven, or the first quarter hour that can still be reached. */
export function firstOffer(minutes: number, now: number): string {
  const d = new Date(now), soonest = d.getHours() * 60 + d.getMinutes() + minutes, at = Math.max(USUAL, Math.ceil(soonest / STEP) * STEP) % (24 * 60);
  return `${two(Math.floor(at / 60))}:${two(at % 60)}`;
}

export interface Starts { rows: Start[]; /** The longest one should have been begun already: the soonest they can eat. */ soonest: number | null }
export function startsFor(dishes: readonly Timed[], eat: number, now: number): Starts {
  const rows = dishes.filter((d) => d.minutes > 0).map((d) => ({ ...d, at: eat - d.minutes * MIN })).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  // Within a minute is now.
  return { rows, soonest: rows[0] && rows[0].at < now - MIN ? now + rows[0].minutes * MIN : null };
}
/** Whole minutes until then, for a timer: never none, and never late. */
export const minutesUntil = (at: number, now: number): number => Math.max(1, Math.floor((at - now) / MIN));
