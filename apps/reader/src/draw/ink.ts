// Draw on the pages: the pen. Where it went and how hard becomes a few points that are kept, and the points become the outline of
// the ink, the same on screen and in the saved copy. Everything is in points of the page. Pure.
import { blot, inked, smoothed, type Dot, type Path } from "../fill/look";

/** x, y and how wide there (1 is the width chosen), one after another. */
export type Points = readonly number[];
/** A longer stroke is kept as several, taken back together. */
export const MAX_POINTS = 1500;

/** How wide the ink is at each dot, against the width chosen: by how hard the pen is pressed where it says so, else by how fast it goes. */
export function weights(dots: readonly Dot[], zoom: number): number[] {
  let k = 0.85;
  const out = dots.map((d, i) => {
    const a = dots[i - 1], speed = a ? (Math.hypot(d.x - a.x, d.y - a.y) * zoom) / Math.max(4, d.t - a.t) : 0;
    // A mouse and a finger say 0.5 or nothing, whatever they do.
    const want = d.p && d.p !== 0.5 ? 0.35 + 1.25 * Math.min(1, d.p) : 1.1 - 0.5 * Math.min(1, speed / 2.2);
    k += (want - k) * 0.35;
    return k;
  });
  const last = out.length - 1;
  return out.map((v, i) => v * Math.min(1, 0.55 + 0.15 * Math.min(i, last - i)));
}

/** Only the points a line needs to stay within `off` of where it went, and as wide to a tenth or so. */
export function thinned(p: Points, off: number, width = 1): number[] {
  const n = Math.floor(p.length / 3);
  if (n < 3) return [...p];
  const keep = new Uint8Array(n), todo: [number, number][] = [[0, n - 1]];
  keep[0] = keep[n - 1] = 1;
  const at = (i: number, j: number) => p[i * 3 + j] as number;
  while (todo.length) {
    const [a, b] = todo.pop() as [number, number], dx = at(b, 0) - at(a, 0), dy = at(b, 1) - at(a, 1), long = dx * dx + dy * dy;
    let far = off, which = 0;
    for (let i = a + 1; i < b; i++) {
      const t = long ? Math.max(0, Math.min(1, ((at(i, 0) - at(a, 0)) * dx + (at(i, 1) - at(a, 1)) * dy) / long)) : 0;
      const away = Math.hypot(at(i, 0) - at(a, 0) - t * dx, at(i, 1) - at(a, 1) - t * dy), wide = Math.abs(at(i, 2) - at(a, 2) - t * (at(b, 2) - at(a, 2))) * width * 0.4;
      const d = Math.max(away, wide);
      if (d > far) { far = d; which = i; }
    }
    if (which) { keep[which] = 1; todo.push([a, which], [which, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(at(i, 0), at(i, 1), at(i, 2));
  return out;
}

const tenth = (v: number) => Math.round(v * 10) / 10, step = (k: number) => Math.round(Math.min(3, Math.max(0.05, k)) * 20) / 20;
/** A finished stroke of the pen as what is kept of it: in one piece, or in several that meet when it is very long. */
export function strokeOf(dots: readonly Dot[], width: number, zoom: number, even = false): Points[] {
  const z = Math.max(0.1, zoom), line = smoothed(dots, Math.min(1.2, 0.9 / z)), k = even ? null : weights(line, z);
  const all = thinned(line.flatMap((d, i) => [d.x, d.y, k ? (k[i] as number) : 1]), Math.min(0.25, Math.max(0.06, 0.3 / z)), width).map((v, i) => (i % 3 === 2 ? step(v) : tenth(v)));
  const out: Points[] = [];
  for (let i = 0; i === 0 || i < all.length - 3; i += (MAX_POINTS - 1) * 3) out.push(all.slice(i, i + MAX_POINTS * 3));
  return out.filter((p) => p.length);
}

/** Straight lines between points become the curve the pen made: smooth where it bent, sharp where it turned. */
export function curved(p: Points): Dot[] {
  const n = Math.floor(p.length / 3), at = (i: number) => ({ x: p[i * 3] as number, y: p[i * 3 + 1] as number, k: p[i * 3 + 2] as number });
  if (!n) return [];
  const out: Dot[] = [{ x: at(0).x, y: at(0).y, t: at(0).k }], unit = (x: number, y: number) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
  /** Which way the pen goes through a point, or null where it turns sharply. */
  const way = (i: number) => {
    if (i <= 0 || i >= n - 1) return null;
    const a = unit(at(i).x - at(i - 1).x, at(i).y - at(i - 1).y), b = unit(at(i + 1).x - at(i).x, at(i + 1).y - at(i).y);
    return a.x * b.x + a.y * b.y < 0.55 ? null : unit(a.x + b.x, a.y + b.y);
  };
  /** How long it is to the next point, 0 past the end. */
  const gap = (i: number) => (i < 0 || i >= n - 1 ? 0 : Math.hypot(at(i + 1).x - at(i).x, at(i + 1).y - at(i).y));
  for (let i = 1; i < n; i++) {
    const a = at(i - 1), b = at(i), dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy);
    if (!long) continue;
    // Beside a much shorter piece a bend belongs to that one: a long straight stroke is not bowed by the corner at its end.
    const la = Math.min(long, 1.5 * (gap(i - 2) || long)), lb = Math.min(long, 1.5 * (gap(i) || long));
    const u = way(i - 1) ?? { x: dx / long, y: dy / long }, v = way(i) ?? { x: dx / long, y: dy / long }, steps = Math.min(24, Math.max(1, Math.ceil(long / 2)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t, h = 3 * t2 - 2 * t3, from = (t3 - 2 * t2 + t) * la, to = (t3 - t2) * lb;
      out.push({ x: a.x + dx * h + u.x * from + v.x * to, y: a.y + dy * h + u.y * from + v.y * to, t: a.k + (b.k - a.k) * t });
    }
  }
  return out;
}
/** The ink of a stroke as an outline to fill. */
export function inkPath(p: Points, width: number): Path {
  const dots = curved(p), first = dots[0];
  if (!first) return [];
  if (dots.length < 3 && dots.every((d) => Math.hypot(d.x - first.x, d.y - first.y) < width / 2)) return blot(first.x, first.y, width * 0.62);
  return inked(dots, dots.map((d) => d.t * width));
}
/** The middle of a stroke as a line: what a highlighter leaves is as wide all along. */
export function linePath(p: Points): Path {
  const dots = curved(p), first = dots[0];
  if (!first) return [];
  // A highlighter only pressed down leaves a dab.
  return [["M", first.x, first.y], ...(dots.length > 1 ? dots.slice(1).map((d) => ["L", d.x, d.y] as const) : [["L", first.x + 0.1, first.y] as const])];
}

/** A highlighter drawn along a line of words, or down a margin, is meant straight. Anything that bends more stays as it was drawn. */
export function straightened(p: Points, width: number): Points {
  const n = p.length / 3, [x0 = 0, y0 = 0] = p, x1 = p[p.length - 3] ?? x0, y1 = p[p.length - 2] ?? y0, long = Math.hypot(x1 - x0, y1 - y0);
  if (n < 2 || long < width * 1.5) return p;
  for (let i = 1; i < n - 1; i++) if (Math.abs(((p[i * 3] as number) - x0) * (y1 - y0) - ((p[i * 3 + 1] as number) - y0) * (x1 - x0)) / long > Math.max(2, width * 0.35)) return p;
  const lean = Math.atan2(Math.abs(y1 - y0), Math.abs(x1 - x0)), mx = tenth((x0 + x1) / 2), my = tenth((y0 + y1) / 2);
  return lean < 0.09 ? [x0, my, 1, x1, my, 1] : lean > Math.PI / 2 - 0.09 ? [mx, y0, 1, mx, y1, 1] : [x0, y0, 1, x1, y1, 1];
}

// ---------------------------------------------------------------- kept small: a letter or two for each number, from one point to the next

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function packed(p: Points): string {
  let out = "";
  const was = [0, 0, 0];
  p.forEach((v, i) => {
    const now = Math.round(v * (i % 3 === 2 ? 20 : 10)), d = now - (was[i % 3] as number);
    was[i % 3] = now;
    let z = d < 0 ? -2 * d - 1 : 2 * d;
    do { out += LETTERS[(z & 31) | (z > 31 ? 32 : 0)]; z >>>= 5; } while (z);
  });
  return out;
}
/** The points again; null for anything that is not a stroke. */
export function unpacked(s: string): number[] | null {
  const out: number[] = [], was = [0, 0, 0];
  let z = 0, shift = 0;
  for (const c of s) {
    const v = LETTERS.indexOf(c);
    if (v < 0 || shift > 25) return null;
    z |= (v & 31) << shift;
    shift += 5;
    if (v & 32) continue;
    const i = out.length % 3, now = (was[i] as number) + (z & 1 ? -(z + 1) / 2 : z / 2);
    was[i] = now;
    out.push(now / (i === 2 ? 20 : 10));
    z = shift = 0;
  }
  return shift === 0 && out.length >= 3 && out.length % 3 === 0 && out.length <= MAX_POINTS * 3 && out.every((v, i) => (i % 3 === 2 ? v > 0 && v <= 3 : Math.abs(v) < 20_000)) ? out : null;
}
