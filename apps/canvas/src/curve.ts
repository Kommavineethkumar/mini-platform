// The curved route of a line: one cubic Bézier that leaves each side straight out, as an elbow does, and bends in between. The
// curve itself is what the canvas strokes and the SVG export writes. Everything else (its label, a press on it, its bounds, the
// dots that run along it) works on `curvePoints`, a run of short straight pieces, as for any other line. Pure.
import type { Anchor } from "./connector";
import type { Pt } from "./transform";

/** A cubic Bézier: where it starts, its two handles, where it ends. */
export type Curve = readonly [Pt, Pt, Pt, Pt];

const along = (p: Pt, d: Pt, by: number): Pt => ({ x: p.x + d.x * by, y: p.y + d.y * by });
const mix = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The least a curve reaches straight out of a side, and what share of the way between the ends it may be on a short line. */
const LEAST = 80, SHARE = 0.4;

/** How far out of its side an end's handle stands: half the way across to the other end, and further round when that is behind it. */
function reach(p: Pt, dir: Pt, other: Pt): number {
  const ahead = (other.x - p.x) * dir.x + (other.y - p.y) * dir.y, least = Math.min(LEAST, Math.hypot(other.x - p.x, other.y - p.y) * SHARE);
  return Math.max(least, ahead >= 0 ? ahead / 2 : 6.25 * Math.sqrt(-ahead));
}

/** The curve between two ends. A free end has no side to leave by: the line comes to it in one bend, and between two free ends in a soft S. */
export function curveBetween(from: Anchor, to: Anchor): Curve {
  const a = from.p, b = to.p;
  if (!from.dir && !to.dir) {
    const across = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y), half: Pt = across ? { x: (b.x - a.x) / 2, y: 0 } : { x: 0, y: (b.y - a.y) / 2 };
    return [a, along(a, half, 1), along(b, half, -1), b];
  }
  const out = from.dir && along(a, from.dir, reach(a, from.dir, b)), back = to.dir && along(b, to.dir, reach(b, to.dir, a));
  return [a, out ?? mix(back ?? b, a, 0.5), back ?? mix(out ?? a, b, 0.5), b];
}

export function curveAt([a, b, c, d]: Curve, t: number): Pt {
  const u = 1 - t, k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
  return { x: a.x * k0 + b.x * k1 + c.x * k2 + d.x * k3, y: a.y * k0 + b.y * k1 + c.y * k2 + d.y * k3 };
}

/** The curve as short straight pieces: enough of them that a press, a label and a slide cannot tell. */
export function curvePoints(c: Curve): Pt[] {
  const [p, q, r, s] = c, long = Math.hypot(q.x - p.x, q.y - p.y) + Math.hypot(r.x - q.x, r.y - q.y) + Math.hypot(s.x - r.x, s.y - r.y);
  if (!(long > 0)) return [p];
  const n = Math.max(12, Math.min(48, Math.round(long / 14)));
  return Array.from({ length: n + 1 }, (_, i) => (i === 0 ? p : i === n ? s : curveAt(c, i / n)));
}

/** The part of a curve from `t0` to `t1`, as a curve. */
export function curvePart(c: Curve, t0: number, t1: number): Curve {
  const head = (k: Curve, t: number): Curve => {
    const ab = mix(k[0], k[1], t), bc = mix(k[1], k[2], t), cd = mix(k[2], k[3], t), abc = mix(ab, bc, t), bcd = mix(bc, cd, t);
    return [k[0], ab, abc, mix(abc, bcd, t)];
  };
  const turned = (k: Curve): Curve => [k[3], k[2], k[1], k[0]];
  const first = t1 >= 1 ? c : head(c, t1);
  return t0 <= 0 ? first : turned(head(turned(first), 1 - t0 / Math.max(t1, 1e-9)));
}

/** The curve with `from` taken off its start and `to` off its end, by length: where the marks at its ends stand. */
export function curveBetweenMarks(c: Curve, from: number, to: number): Curve {
  if (from <= 0 && to <= 0) return c;
  const points = curvePoints(c), n = points.length - 1;
  const at = (by: number, list: readonly Pt[]): number => {
    let left = by;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1] as Pt, b = list[i] as Pt, l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l >= left) return (i - 1 + (l ? left / l : 0)) / n;
      left -= l;
    }
    return 1;
  };
  const t0 = from > 0 ? at(from, points) : 0, t1 = 1 - (to > 0 ? at(to, [...points].reverse()) : 0);
  return t1 > t0 ? curvePart(c, t0, t1) : [c[0], c[0], c[0], c[0]];
}
