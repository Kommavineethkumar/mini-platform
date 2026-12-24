// A site's rhythm: how many posts came in each of the last eight weeks, oldest first. A week before the oldest post we hold is
// unknown (a busy site's older posts are not kept), so it is null and never drawn as "none".
import type { Post } from "../core/types";
import { plural } from "./words";

export const WEEKS = 8;
const WEEK = 7 * 86_400_000;

export function weeksOf(posts: Pick<Post, "at">[], now = Date.now()): (number | null)[] {
  const counts: (number | null)[] = Array.from({ length: WEEKS }, () => 0);
  let oldest = Number.POSITIVE_INFINITY;
  for (const { at } of posts) {
    oldest = Math.min(oldest, at);
    const back = Math.floor(Math.max(0, now - at) / WEEK);
    if (back < WEEKS) counts[WEEKS - 1 - back] = (counts[WEEKS - 1 - back] ?? 0) + 1;
  }
  const known = Math.floor(Math.max(0, now - oldest) / WEEK);
  return counts.map((n, i) => (WEEKS - 1 - i > known ? null : n));
}
/** Three weeks are the least that make a rhythm; fewer say nothing. */
export const hasRhythm = (weeks: (number | null)[]): boolean => weeks.filter((n) => n !== null).length >= 3;

/** The height of a week's tick, 0 to 1. The same scale for every site, so a busy one stands taller than a quiet one. */
export const tickHeight = (n: number): number => (n <= 0 ? 0.14 : Math.min(1, 0.32 + 0.17 * Math.log2(n) + (n > 1 ? 0.06 : 0)));

export function rhythmWords(weeks: (number | null)[]): string {
  const known = weeks.filter((n): n is number => n !== null);
  const all = known.reduce((a, b) => a + b, 0);
  return `${plural(all, "post")} in the last ${plural(known.length, "week")}, ${Math.max(...known)} in the busiest`;
}
