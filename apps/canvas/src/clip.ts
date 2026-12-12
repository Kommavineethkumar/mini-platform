// Clipping. A frame with `clip` set (model.ts `BoxShape.clip`) shows what it holds only inside its own box. Each
// shape carries the list of such frames above it, outermost first; a frame turned inside another turned frame gives two
// boxes at different angles, so the list is kept as boxes and never flattened into one. Pure: no canvas, and the doc
// is only read, for the change that turns clipping on or off (`clipOps`).
import { isBox, type Doc, type DocOp, type Rect, type ShapeId } from "./model";
import { apply, invert, type Mat, type Pt } from "./transform";

/** One clipping frame's box: where it is on the canvas (`m`, from its own top-left corner), the way back, and its size. */
export interface Clip { readonly m: Mat; readonly inv: Mat; readonly w: number; readonly h: number }

/** No clipping frame above: what most shapes have, so they all share this one list. */
export const NO_CLIP: readonly Clip[] = Object.freeze<Clip[]>([]);

export const clipOf = (m: Mat, w: number, h: number): Clip => ({ m, inv: invert(m), w, h });

/** Whether two lists name the same frames. Lists are built down the tree, so the same length and last box mean the same list. */
export const sameClips = (a: readonly Clip[], b: readonly Clip[]): boolean => a === b || (a.length === b.length && a[a.length - 1] === b[b.length - 1]);

/** Whether a canvas point is inside every box of the list: a point outside one of them shows nothing of what they clip. */
export function inClips(clips: readonly Clip[], p: Pt): boolean {
  for (const c of clips) {
    const q = apply(c.inv, p);
    if (q.x < 0 || q.x > c.w || q.y < 0 || q.y > c.h) return false;
  }
  return true;
}

/** The boxes two lists both start with: what clips a line whose ends are under `a` and `b`. One of the lists itself when that is the answer. */
export function sharedClips(a: readonly Clip[], b: readonly Clip[]): readonly Clip[] {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n === a.length ? a : n === b.length ? b : n === 0 ? NO_CLIP : a.slice(0, n);
}

/** The part of a convex outline where `d` is not negative (one side of a straight edge). */
function cut(poly: readonly Pt[], d: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt, b = poly[(i + 1) % poly.length] as Pt, da = d(a), db = d(b);
    if (da >= 0) out.push(a);
    if (da < 0 !== db < 0) { const t = da / (da - db); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
  }
  return out;
}

/** The four corners on the canvas of a box of size `w` by `h` placed by `m`. */
export const cornersOf = (m: Mat, w: number, h: number): Pt[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }].map((p) => apply(m, p));

/**
 * The canvas box around what shows of a convex outline (a shape's four corners) once every box of the list has cut it,
 * or undefined when nothing is left. An outline that only touches an edge still shows: a line has no area to lose.
 */
export function shownBounds(corners: readonly Pt[], clips: readonly Clip[]): Rect | undefined {
  let poly = corners;
  for (const c of clips) {
    let own = poly.map((p) => apply(c.inv, p));
    own = cut(own, (p) => p.x);
    own = cut(own, (p) => c.w - p.x);
    own = cut(own, (p) => p.y);
    own = cut(own, (p) => c.h - p.y);
    if (!own.length) return undefined;
    poly = own.map((p) => apply(c.m, p));
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return poly.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : undefined;
}

/** Whether the frames among `ids` clip: all of them, none of them, some of them, or undefined when there is no frame. */
export function clipChoice(doc: Doc, ids: readonly ShapeId[]): "on" | "off" | "mixed" | undefined {
  let on = 0, off = 0;
  for (const id of new Set(ids)) { const s = doc.get(id); if (isBox(s) && s.kind === "frame") { if (s.clip === true) on++; else off++; } }
  return on && off ? "mixed" : on ? "on" : off ? "off" : undefined;
}

/**
 * The change that makes the frames among `ids` clip, or stop: one update for each frame it changes, written together so
 * it is one undo step. Off is the absence of `clip` and never a stored `false`, so a frame that was never clipped and
 * one that was and is not any more are the same shape.
 */
export function clipOps(doc: Doc, ids: readonly ShapeId[], on: boolean): DocOp[] {
  const ops: DocOp[] = [];
  for (const id of new Set(ids)) {
    const s = doc.get(id);
    if (isBox(s) && s.kind === "frame" && (s.clip === true) !== on) ops.push({ op: "update", id, patch: { clip: on ? true : undefined } });
  }
  return ops;
}
