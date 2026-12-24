// Where the agent stops and asks the person (Live board, Labs): the place of a stop point on its cable, and amounts of money in words.
import { distanceTo, type ConnectorPath } from "./connector";
import type { Pt } from "./transform";
import { SPEND } from "./run";

/** The point this far along a line, from 0 to 1. */
export function along(points: readonly Pt[], part: number): Pt {
  let left = points.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - points[i].x, q.y - points[i].y), 0) * part;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i], l = Math.hypot(q.x - p.x, q.y - p.y);
    if (left <= l && l > 0) return { x: p.x + (q.x - p.x) * left / l, y: p.y + (q.y - p.y) * left / l };
    left -= l;
  }
  return points[points.length - 1];
}
/** Half of a stop point and the air round it, in board units. */
const ROOM = 26;
/** Where a stop point stands: near the middle of its cable, clear of the cable's words and of the stop points placed before it. */
export function spotOn(path: Pick<ConnectorPath, "points" | "label">, taken: readonly Pt[] = []): Pt {
  const { label } = path, spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((t) => along(path.points, t));
  const free = (p: Pt): boolean => !taken.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < ROOM * 1.5);
  const clear = (p: Pt): boolean => !label || p.x < label.x - ROOM || p.x > label.x + label.w + ROOM || p.y < label.y - ROOM || p.y > label.y + label.h + ROOM;
  return spots.find((p) => free(p) && clear(p)) ?? spots.find(free) ?? spots[0];
}
/** The cable nearest to a point, when it is within reach. */
export function cableAt<T extends { path: Pick<ConnectorPath, "points"> }>(cables: readonly T[], at: Pt, reach: number): T | undefined {
  let best: T | undefined, d = reach;
  for (const c of cables) { const k = distanceTo(c.path.points, at); if (k <= d) { d = k; best = c; } }
  return best;
}

export const dollars = (usd: number): string => (usd > 0 && usd < 0.01 ? "under $0.01" : `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
/** The next round amount up or down. With no limit yet, the first one that the task has not reached. */
export const nextAmount = (from: number | undefined, way: 1 | -1, spent: number): number =>
  from === undefined ? STEPS.find((s) => s > Math.max(spent * 1.5, 0.4)) ?? SPEND.max : way > 0 ? STEPS.find((s) => s > from) ?? SPEND.max : [...STEPS].reverse().find((s) => s < from) ?? SPEND.min;
/** An amount as somebody types it: "2", "$2.50", "2,5". Null when it is none that can be set. */
export function readAmount(typed: string): number | null {
  const t = typed.replace(/[\s$]/g, ""), n = /^\d{1,4}([.,]\d{1,2})?$/.test(t) ? Number(t.replace(",", ".")) : /^\d,\d{3}(\.\d{1,2})?$/.test(t) ? Number(t.replace(",", "")) : NaN;
  return n >= SPEND.min && n <= SPEND.max ? n : null;
}
