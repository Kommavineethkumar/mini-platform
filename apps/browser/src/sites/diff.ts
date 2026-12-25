// What a save changed on a page: the part in which two pictures of it differ. Pure: pixels in, a region out.
//
// New lines push what is below them down, so the pictures are compared from the top until they differ, and then from their ends
// until they differ: what is between is what changed, as a diff of a text file finds it. What moves by itself (a clock, a film)
// differs in two pictures of the same moment, and is left out.

export interface Px { w: number; h: number; /** RGBA. */ data: Uint8ClampedArray }
export interface Region { x: number; w: number; y: number; /** How high it was before, and is now: 0 when lines were only added, or taken away. */ was: number; now: number }

const FAR = 60;
/** The part of a wide page that can still be read on a small card, in the picture's px. */
const WIDE = 560;
/** Fewer than this in a row is the edge of a letter that was drawn a shade otherwise. */
const FEW = 2;

const apart = (a: Uint8ClampedArray, i: number, b: Uint8ClampedArray, j: number): boolean =>
  Math.abs((a[i] ?? 0) - (b[j] ?? 0)) + Math.abs((a[i + 1] ?? 0) - (b[j + 1] ?? 0)) + Math.abs((a[i + 2] ?? 0) - (b[j + 2] ?? 0)) > FAR;

/** The first and last place in which row `ya` of `a` and row `yb` of `b` differ, or null. `again`: another picture of `b`'s moment. */
function rowApart(a: Px, ya: number, b: Px, yb: number, again: Px | null): [number, number] | null {
  let from = -1, to = -1, n = 0;
  for (let x = 0, i = ya * a.w * 4, j = yb * b.w * 4; x < b.w; x++, i += 4, j += 4) {
    if (!apart(a.data, i, b.data, j) || (again && apart(again.data, j, b.data, j))) continue;
    if (from < 0) from = x;
    to = x; n++;
  }
  return n >= FEW ? [from, to] : null;
}

/** Where `b` differs from `a`. Null when nothing does, "all" when the two cannot be compared line by line. */
export function regionOf(a: Px, b: Px, again: Px | null = null): Region | "all" | null {
  if (a.w !== b.w) return "all";
  const twin = again && again.w === b.w && again.h === b.h ? again : null, low = Math.min(a.h, b.h);
  let y = 0;
  while (y < low && !rowApart(a, y, b, y, twin)) y++;
  if (y === low && a.h === b.h) return null;
  let end = 0;
  while (end < low - y && !rowApart(a, a.h - 1 - end, b, b.h - 1 - end, twin)) end++;
  const was = a.h - end - y, now = b.h - end - y;
  if (was !== now) return { x: 0, w: b.w, y, was, now };
  let x0 = b.w, x1 = 0;
  for (let k = 0; k < now; k++) { const r = rowApart(a, y + k, b, y + k, twin); if (r) { x0 = Math.min(x0, r[0]); x1 = Math.max(x1, r[1]); } }
  return { x: x0, w: Math.max(1, x1 - x0 + 1), y, was, now };
}

export interface Box { x: number; y: number; w: number; h: number }
/**
 * What of the page to show: the region with some of the page around it, no smaller than one can recognise and no higher than wide,
 * the same place in both pictures. In the picture's own px, which `scale` times the compared ones make.
 */
export function viewOf(r: Region | "all", b: Px, high: number, scale: number): Box {
  if (r === "all") return { x: 0, y: 0, w: b.w * scale, h: Math.min(high, b.w * scale * 0.75) };
  const W = b.w * scale, pad = Math.min(0.04 * W, 24), tall = Math.max(r.was, r.now) * scale;
  const w = Math.min(W, Math.max(r.w * scale + 2 * pad, Math.min(W * 0.72, WIDE))), h = Math.min(high, Math.max(Math.min(tall + 2 * pad, w), w * 0.55));
  const x = Math.min(W - w, Math.max(0, (r.x + r.w / 2) * scale - w / 2));
  const y = Math.min(high - h, Math.max(0, tall + 2 * pad > h ? r.y * scale - pad : (r.y * scale + tall / 2) - h / 2));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** The region inside what is shown of it, in parts of that. Null when it is all of it. */
export function spotIn(r: Region | "all", v: Box, scale: number): Box | null {
  if (r === "all" || !v.w || !v.h) return null;
  const x = Math.max(0, (r.x * scale - v.x) / v.w), y = Math.max(0, (r.y * scale - v.y) / v.h);
  const w = Math.min(1 - x, (r.w * scale) / v.w), h = Math.min(1 - y, (Math.max(r.was, r.now) * scale) / v.h);
  return w > 0 && h > 0 && w * h < 0.7 ? { x, y, w, h } : null;
}
