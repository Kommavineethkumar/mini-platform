// Even gaps (Labs, `labsGaps`, off by default): while a shape is moved among others in a row or a column, it also snaps
// to the place where the space beside it matches a space already there: halfway between two neighbours, or one step
// further along a row whose shapes are already evenly spaced. The equal spaces are marked while it is held, each with
// its size, so a row of cards can be laid out evenly by hand without opening Distribute. Snapping only: nothing is
// written to the board but where the shape is let go, as with any other snap.
import type { Rect } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsGaps`): only an explicit `true` turns it on. */
export const gapsLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsGaps === true;

/** A row or column with more shapes than this beside the one in hand is not looked at for gaps. */
export const GAP_MAX_ROW = 200;
/** The smallest space that counts as a gap, in the frame's units: shapes that touch have no gap to match. */
export const GAP_MIN = 1;

/** One equal space to mark, along the axis that snapped: from `from` to `to`, at `at` across it (the frame's units). */
export interface GapSpan { from: number; to: number; at: number }

/** A gap snap: how far to shift the box along the axis, the spaces it made equal, and their size. */
export interface GapSnap { shift: number; spans: GapSpan[]; size: number }

type Axis = "x" | "y";
/** A box seen along `axis`: where it starts and ends on it, and across it. */
interface Seen { lo: number; hi: number; across0: number; across1: number }
const seen = (r: Rect, axis: Axis): Seen =>
  axis === "x" ? { lo: r.x, hi: r.x + r.w, across0: r.y, across1: r.y + r.h } : { lo: r.y, hi: r.y + r.h, across0: r.x, across1: r.x + r.w };

/** Across the axis, the middle of where two boxes overlap; where they do not, the middle of the first. */
const midAcross = (a: Seen, b: Seen): number => {
  const lo = Math.max(a.across0, b.across0), hi = Math.min(a.across1, b.across1);
  return hi > lo ? (lo + hi) / 2 : (a.across0 + a.across1) / 2;
};

/**
 * The gap snap for `box` among `others` along `axis`, within `reach` of where it is, or null. Only the shapes level
 * with it count (they overlap it across the axis), in the order they sit along it. Three kinds of place are offered:
 * halfway between two neighbours, and one gap after or before a pair of neighbours, that pair's gap repeated. A place
 * where the box would overlap one of them is not offered. The nearest place wins.
 */
export function gapSnap(others: readonly Rect[], box: Rect, axis: Axis, reach: number): GapSnap | null {
  const me = seen(box, axis), size = me.hi - me.lo;
  const row: Seen[] = [];
  for (const r of others) {
    const o = seen(r, axis);
    if (o.across0 < me.across1 && o.across1 > me.across0) row.push(o);
    if (row.length > GAP_MAX_ROW) return null;
  }
  if (row.length < 2) return null;
  row.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
  const free = (lo: number) => row.every((o) => o.hi <= lo + 1e-6 || o.lo >= lo + size - 1e-6);
  let best: GapSnap | null = null;
  const offer = (lo: number, gap: number, spans: GapSpan[]) => {
    const shift = lo - me.lo;
    if (Math.abs(shift) > reach || gap < GAP_MIN || !free(lo)) return;
    if (!best || Math.abs(shift) < Math.abs(best.shift)) best = { shift, spans, size: gap };
  };
  for (let i = 0; i + 1 < row.length; i++) {
    const a = row[i], b = row[i + 1];
    if (!a || !b || a.hi > b.lo) continue;
    const gap = b.lo - a.hi, between = midAcross(a, b);
    // Halfway between the two.
    const mid = (a.hi + b.lo - size) / 2;
    offer(mid, mid - a.hi, [{ from: a.hi, to: mid, at: midAcross(me, a) }, { from: mid + size, to: b.lo, at: midAcross(me, b) }]);
    // The pair's gap repeated after the second, and before the first.
    offer(b.hi + gap, gap, [{ from: a.hi, to: b.lo, at: between }, { from: b.hi, to: b.hi + gap, at: midAcross(me, b) }]);
    offer(a.lo - gap - size, gap, [{ from: a.lo - gap, to: a.lo, at: midAcross(me, a) }, { from: a.hi, to: b.lo, at: between }]);
  }
  return best;
}
