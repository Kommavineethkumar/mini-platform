// 2D affine transforms. A shape's x, y are relative to its parent frame's origin, so where it is on the canvas is the
// product of the transforms up its parent chain (spatial.ts `Layout` keeps that product for every shape).

/** `[a, b, c, d, e, f]` as canvas `setTransform` takes it: x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = readonly [number, number, number, number, number, number];
export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number; rot: number }

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** `m` after `n`: apply `n` first. */
export function multiply(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export const apply = (m: Mat, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
/** An offset rather than a point: the translation does not apply. */
export const applyLinear = (m: Mat, v: Pt): Pt => ({ x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y });
export const isTranslation = (m: Mat): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;
/** How far `m` turns what it places, in radians (`m` is rigid: turned and moved). */
export const turnOf = (m: Mat): number => (isTranslation(m) ? 0 : Math.atan2(m[1], m[0]));
export const sameMat = (m: Mat, n: Mat): boolean => m[0] === n[0] && m[1] === n[1] && m[2] === n[2] && m[3] === n[3] && m[4] === n[4] && m[5] === n[5];

/** From a shape's own box (origin top-left) to its parent's space: placed at x, y and turned by `rot` about its centre. */
export function localMatrix(s: Box): Mat {
  if (!s.rot) return [1, 0, 0, 1, s.x, s.y];
  const c = Math.cos(s.rot), n = Math.sin(s.rot), cx = s.w / 2, cy = s.h / 2;
  return [c, n, -n, c, s.x + cx - (c * cx - n * cy), s.y + cy - (n * cx + c * cy)];
}

/** The x, y and rotation that `localMatrix` turns into `m`, for a box of this size (`m` is rigid: turned and moved). */
export function placementOf(m: Mat, w: number, h: number): { x: number; y: number; rot: number } {
  if (isTranslation(m)) return { x: m[4], y: m[5], rot: 0 };
  const rot = Math.atan2(m[1], m[0]), c = Math.cos(rot), n = Math.sin(rot), cx = w / 2, cy = h / 2;
  return { x: m[4] - (cx - (c * cx - n * cy)), y: m[5] - (cy - (n * cx + c * cy)), rot };
}

/** The axis-aligned box around a `w` by `h` box placed by `m`. */
export function boxBounds(m: Mat, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (isTranslation(m)) return { x: m[4], y: m[5], w, h };
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}
