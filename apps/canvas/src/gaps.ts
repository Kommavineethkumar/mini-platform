// Distances while moving (`labsGaps`, on unless turned off): while a shape is moved, the space to the nearest shape on each
// side is marked with its size, and among others in a row or a column it also snaps to the place where the space beside
// it matches a space already there: halfway between two neighbours, or one step further along a row whose shapes are
// already evenly spaced. All the equal spaces of that row are then marked, so a row of cards can be laid out evenly by
// hand without opening Distribute. Snapping only: nothing is written to the board but where the shape is let go.
import { measureAround, type MeasureSpan } from "./measure";
import type { Rect } from "./model";

/** The Canvas app's own switch (manifest setting `labsGaps`): only an explicit `false` turns it off. */
export const gapsLab = (settings: unknown): boolean =>
  !(settings && typeof settings === "object" && (settings as Record<string, unknown>).labsGaps === false);

/** How far away, in screen pixels, a shape beside the one in hand still has its distance shown. */
export const NEAR_PX = 240;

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
  return best && { ...best as GapSnap, spans: evenRun(row, me, best as GapSnap) };
}

/** Two spaces that differ by less than this read as the same one. */
const SAME = 0.5;

/** The spaces of the whole run the box joins, when its row goes on in the same step past the pair it matched; else that pair's. */
function evenRun(row: readonly Seen[], me: Seen, g: GapSnap): GapSpan[] {
  const at: Seen = { ...me, lo: me.lo + g.shift, hi: me.hi + g.shift };
  const all = [...row, at].sort((a, b) => a.lo - b.lo || a.hi - b.hi), mine = all.indexOf(at), spans: GapSpan[] = [];
  const even = (i: number): boolean => {
    const a = all[i], b = all[i + 1];
    if (!a || !b || Math.abs(b.lo - a.hi - g.size) >= SAME) return false;
    spans.push({ from: a.hi, to: b.lo, at: b === at ? midAcross(b, a) : midAcross(a, b) });
    return true;
  };
  for (let i = mine - 1; even(i); i--);
  spans.reverse();
  for (let i = mine; even(i); i++);
  return spans.length > g.spans.length ? spans : g.spans;
}

/** The spaces from `box` to the nearest of `others` on each side, those within `reach`; none along an axis in `not`, which has its own marks. */
export function nearSpans(others: readonly Rect[], box: Rect, reach: number, not: { x: boolean; y: boolean }): MeasureSpan[] {
  const round = others.filter((o) => o.x < box.x + box.w + reach && o.x + o.w > box.x - reach && o.y < box.y + box.h + reach && o.y + o.h > box.y - reach);
  return measureAround(box, round).filter((s) => s.size >= GAP_MIN && s.size <= reach && !(s.side === "left" || s.side === "right" ? not.x : not.y));
}
