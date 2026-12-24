// How many times in an hour what happens in an app may start one routine. Its own wait (`cooldownSec`) keeps a burst apart; this
// ends a circle that goes on and on, with nobody watching. A file, an event on Schedule and a download have their own
// (when.ts `FLOOD_STARTS`), since those have no wait. Pure.
export const HOUR_STARTS = 60;
const HOUR_MS = 60 * 60_000;
export const OFTEN_REASON = `It ran ${HOUR_STARTS} times in an hour, so Mini paused it. Turn it on again when you are ready.`;

/** The starts of the last hour with this one, or null when it is one too many. */
export function countHour(last: unknown, now: number): number[] | null {
  const kept = (Array.isArray(last) ? last : []).filter((t): t is number => typeof t === "number" && t <= now && now - t < HOUR_MS);
  return kept.length >= HOUR_STARTS ? null : [...kept, now];
}
