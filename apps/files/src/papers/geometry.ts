// Photos of papers to a PDF (Labs): the four corners of a paper in a photo and the arithmetic that lays it flat. Pure.

export interface Pt { x: number; y: number }
/** Top left, top right, bottom right, bottom left, as the photo is seen. */
export type Quad = readonly [Pt, Pt, Pt, Pt];
/** Red, green, blue and alpha of each pixel, row by row. */
export interface Raster { rgba: Uint8ClampedArray; w: number; h: number }

export const WHOLE: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

export const scaleQuad = (q: Quad, sx: number, sy: number): Quad => q.map((p) => ({ x: p.x * sx, y: p.y * sy })) as unknown as Quad;
export const distance = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export const areaOf = (q: readonly Pt[]): number => Math.abs(q.reduce((sum, p, i) => { const n = q[(i + 1) % q.length] ?? p; return sum + p.x * n.y - n.x * p.y; }, 0)) / 2;
export const isWhole = (q: Quad): boolean => q.every((p, i) => Math.abs(p.x - (WHOLE[i]?.x ?? 0)) < 1e-6 && Math.abs(p.y - (WHOLE[i]?.y ?? 0)) < 1e-6);

/** Every corner turns the same way, none of them nearly flat. */
export function isConvex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]] as [Pt, Pt, Pt];
    const turn = ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) / ((distance(a, b) * distance(b, c)) || 1);
    if (Math.abs(turn) < 0.09 || (sign && Math.sign(turn) !== sign)) return false;
    sign = Math.sign(turn);
  }
  return true;
}

/** Four points in any order as a Quad: round the middle, starting with the one nearest the top left. */
export function orderCorners(points: readonly Pt[]): Quad {
  const mid = { x: points.reduce((n, p) => n + p.x, 0) / points.length, y: points.reduce((n, p) => n + p.y, 0) / points.length };
  const round = [...points].sort((a, b) => Math.atan2(a.y - mid.y, a.x - mid.x) - Math.atan2(b.y - mid.y, b.x - mid.x));
  let first = 0;
  for (let i = 1; i < round.length; i++) { const p = round[i] as Pt, best = round[first] as Pt; if (p.x + p.y < best.x + best.y) first = i; }
  return [0, 1, 2, 3].map((i) => round[(first + i) % 4]) as unknown as Quad;
}

/** Eight numbers that take a point of the unit square to the photo: x = (ax + by + c) / (gx + hy + 1), and the same for y with d, e, f. */
export type Warp = readonly [a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number];

/** The one perspective that lays the unit square on `q`. Null when the four points are no proper shape. */
export function warpTo(q: Quad): Warp | null {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-9) return null;
  const g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det;
  const warp: Warp = [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
  // The horizon may not cross the paper: that happens only when the four points cross over or fold in.
  if (1 + g <= 1e-6 || 1 + h <= 1e-6 || 1 + g + h <= 1e-6) return null;
  return warp;
}
export function throughWarp([a, b, c, d, e, f, g, h]: Warp, x: number, y: number): Pt {
  const w = g * x + h * y + 1;
  return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w };
}

/** Moves every corner a little towards the middle, so no line of the table is left along the edges. */
export function inset(q: Quad, by: number): Quad {
  const warp = warpTo(q);
  if (!warp) return q;
  return [throughWarp(warp, by, by), throughWarp(warp, 1 - by, by), throughWarp(warp, 1 - by, 1 - by), throughWarp(warp, by, 1 - by)];
}

/**
 * Width over height of the paper itself, not of its slanted outline (Zhang and He, "Whiteboard scanning"): a page seen from
 * the foot of the table looks shorter than it is. `q` in pixels of a photo `w` by `h`.
 */
export function trueRatio(q: Quad, w: number, h: number): number {
  const [m1, m2, m4, m3] = q.map((p) => ({ x: p.x - w / 2, y: p.y - h / 2 })) as [Pt, Pt, Pt, Pt];
  const flat = (distance(m1, m2) + distance(m3, m4)) / ((distance(m1, m3) + distance(m2, m4)) || 1);
  const cross = (a: Pt, b: Pt, c: Pt) => (a.y - b.y) * c.x - (a.x - b.x) * c.y + a.x * b.y - a.y * b.x;
  const k2 = cross(m1, m4, m3) / cross(m2, m4, m3), k3 = cross(m1, m4, m2) / cross(m3, m4, m2);
  if (!Number.isFinite(k2) || !Number.isFinite(k3)) return flat;
  const n2 = { x: k2 * m2.x - m1.x, y: k2 * m2.y - m1.y, z: k2 - 1 }, n3 = { x: k3 * m3.x - m1.x, y: k3 * m3.y - m1.y, z: k3 - 1 };
  const long = Math.max(w, h);
  let focal = Math.sqrt(-(n2.x * n3.x + n2.y * n3.y) / (n2.z * n3.z));
  // Two sides that hardly lean say nothing about the lens; a phone's is taken then.
  if (!Number.isFinite(focal) || Math.abs(n2.z) < 0.03 || Math.abs(n3.z) < 0.03 || focal < 0.5 * long || focal > 3 * long) focal = 0.8 * long;
  const ratio = Math.hypot(n2.x, n2.y, n2.z * focal) / Math.hypot(n3.x, n3.y, n3.z * focal);
  return Number.isFinite(ratio) && ratio / flat > 0.6 && ratio / flat < 1.67 ? ratio : flat;
}

/** The most a finished page holds: A4 at 200 dots per inch. A long receipt may be longer, with no more pixels in all. */
export const PAGE_PIXELS = 1654 * 2339;
const LONGEST = 3508;

/** The size in pixels of the flat page: as sharp as the photo is there, never blown up, and within PAGE_PIXELS. */
export function flatSize(q: Quad, ratio: number, most = PAGE_PIXELS, longest = LONGEST): { w: number; h: number } {
  const [a, b, c, d] = q, across = Math.max(distance(a, b), distance(d, c)), down = Math.max(distance(a, d), distance(b, c));
  let h = Math.max(down, across / ratio), w = h * ratio;
  const less = Math.min(1, Math.sqrt(most / (w * h)), longest / Math.max(w, h));
  w *= less; h *= less;
  return { w: Math.max(16, Math.round(w)), h: Math.max(16, Math.round(h)) };
}

/** Rows `from` to `to` of the flat page, each pixel mixed from the four nearest in the photo. `q` in the photo's pixels. */
export function flattenRows(photo: Raster, warp: Warp, out: Raster, from: number, to: number): void {
  const { rgba: src, w: sw, h: sh } = photo, dst = out.rgba, [a, b, c, d, e, f, g, h] = warp;
  for (let y = from; y < to; y++) {
    const v = (y + 0.5) / out.h;
    for (let x = 0, at = y * out.w * 4; x < out.w; x++, at += 4) {
      const u = (x + 0.5) / out.w, k = g * u + h * v + 1;
      let sx = (a * u + b * v + c) / k - 0.5, sy = (d * u + e * v + f) / k - 0.5;
      sx = sx < 0 ? 0 : sx > sw - 1 ? sw - 1 : sx; sy = sy < 0 ? 0 : sy > sh - 1 ? sh - 1 : sy;
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, right = x0 < sw - 1 ? 4 : 0, below = y0 < sh - 1 ? sw * 4 : 0, i = (y0 * sw + x0) * 4;
      const p = (1 - fx) * (1 - fy), q = fx * (1 - fy), r = (1 - fx) * fy, s = fx * fy;
      for (let ch = 0; ch < 3; ch++) dst[at + ch] = (src[i + ch] ?? 0) * p + (src[i + right + ch] ?? 0) * q + (src[i + below + ch] ?? 0) * r + (src[i + right + below + ch] ?? 0) * s;
      dst[at + 3] = 255;
    }
  }
}

export type Turn = 0 | 90 | 180 | 270;
export const turned = (turn: Turn, by: 90 | -90): Turn => (((turn + by) % 360) + 360) % 360 as Turn;
/** The corners as they stand once the page is turned: a page turned once to the right starts at its old bottom left corner. */
export function turnQuad(q: Quad, turn: Turn): Quad {
  const by = turn / 90;
  return [0, 1, 2, 3].map((i) => q[(i + 4 - by) % 4]) as unknown as Quad;
}
