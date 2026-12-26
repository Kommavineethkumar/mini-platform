// Resizing several selected shapes together by the corners and sides of the box round them: every shape grows, shrinks and moves with
// the box, and the lines joined to them follow. Pure: what was selected is read once, when the press begins (`groupStart`),
// so writes made part way through a long drag never add up their rounding, and Escape puts back exactly what was there.
import { isLocked } from "./layerFlags";
import { attached, isBox, isConnector, isOpaque, toLocal, topLevel, type BoxShape, type Connector, type DocOp, type End, type Rect, type Shape, type ShapeId } from "./model";
import { handlePoints, handleShown, type Layout } from "./spatial";
import type { Handle } from "./tools";
import type { Pt } from "./transform";

/** How far outside the shapes the dashed box round a selection is drawn, in screen pixels: its handles sit there too. */
export const GROUP_PAD = 4;
/** No shape is made smaller than this across or down by resizing a selection, unless it already was. */
export const GROUP_LEAST = 8;

interface GroupBox { id: ShapeId; at: Rect; was: Pick<BoxShape, "x" | "y" | "w" | "h"> }
interface GroupLine { id: ShapeId; from: Pt | null; to: Pt | null; was: Pick<Connector, "from" | "to"> }
/** A selection as it was when a handle of its box was pressed. */
export interface GroupStart {
  /** The box round it on the canvas, as the dashed outline shows it. */
  box: Rect;
  boxes: readonly GroupBox[];
  /** Selected lines with an end on the board itself: that end moves with the box. */
  lines: readonly GroupLine[];
  /** The smallest box that keeps every shape at least `GROUP_LEAST`. */
  least: { w: number; h: number };
  /** A turned shape cannot be stretched one way only and keep its corners square, so then the proportions always hold. */
  keep: boolean;
}

/** What a resize of these shapes together starts from; null when there are not two of them, or one has a size that is not ours to set. */
export function groupStart(layout: Layout, ids: readonly ShapeId[]): GroupStart | null {
  if (ids.length < 2) return null;
  const { doc, tree, hidden } = layout, boxes: GroupBox[] = [], lines: GroupLine[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, keep = false, sx = 0, sy = 0;
  for (const id of ids) {
    const b = hidden.has(id) ? undefined : layout.bounds(id);
    if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  }
  // A frame carries what it holds, so only the shapes at the top of the selection are written.
  for (const id of topLevel(tree, ids.filter((i) => doc.has(i)))) {
    const s = doc.get(id);
    if (isOpaque(s) || isLocked(s)) return null;
    if (isConnector(s)) {
      const line = layout.path(id), from = attached(s.from) || !line ? null : line.from.p, to = attached(s.to) || !line ? null : line.to.p;
      if (from || to) lines.push({ id, from, to, was: { from: s.from, to: s.to } });
      continue;
    }
    const at = layout.turned(id);
    if (!isBox(s) || !at) continue;
    if (Math.abs(at.rot) > 1e-9) keep = true;
    if (at.w > 0) sx = Math.max(sx, Math.min(1, GROUP_LEAST / at.w));
    if (at.h > 0) sy = Math.max(sy, Math.min(1, GROUP_LEAST / at.h));
    boxes.push({ id, at: { x: at.x, y: at.y, w: at.w, h: at.h }, was: { x: s.x, y: s.y, w: s.w, h: s.h } });
  }
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (boxes.length + lines.length < 2 || !boxes.length || !(box.w > 0 && box.h > 0)) return null;
  return { box, boxes, lines, least: { w: sx * box.w, h: sy * box.h }, keep };
}

const kept = new WeakMap<Layout, { doc: Layout["doc"]; ids: readonly ShapeId[]; start: GroupStart | null }>();
/** `groupStart`, read once for each board as it is and each selection: the pointer and the picture both ask on every move. */
export function groupNow(layout: Layout, ids: readonly ShapeId[]): GroupStart | null {
  const was = kept.get(layout);
  if (was && was.doc === layout.doc && was.ids === ids) return was.start;
  const start = groupStart(layout, ids);
  kept.set(layout, { doc: layout.doc, ids, start });
  return start;
}

/** The dashed box the handles sit on, a little outside the shapes. */
export const groupOutline = (box: Rect, zoom: number): Rect => {
  const pad = GROUP_PAD / zoom;
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
};

/** The corner or side of that outline under a canvas point, within `slop` canvas units of it. */
export function groupHandleAt(box: Rect, at: Pt, slop: number, zoom: number): Handle | null {
  const r = groupOutline(box, zoom);
  for (const [h, x, y] of handlePoints(r)) if (handleShown(r, h, zoom) && Math.abs(at.x - x) <= slop && Math.abs(at.y - y) <= slop) return h;
  return null;
}

/** The box with a size of `w` by `h`, held at the corner or side across from `h` or, with `middle`, about its middle. A side pulls one way, and any change the other way is about the middle. */
function held(box: Rect, corner: Handle, w: number, h: number, middle: boolean): Rect {
  if (middle) return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
  const at = (from: number, was: number, now: number, near: boolean, far: boolean) => (near ? from + was - now : far ? from : from + (was - now) / 2);
  return { x: at(box.x, box.w, w, corner.includes("w"), corner.includes("e")), y: at(box.y, box.h, h, corner.includes("n"), corner.includes("s")), w, h };
}

/** The box after a corner or side was dragged by (dx, dy). It never turns inside out: past the smallest size it stays there. */
export function dragGroup(start: GroupStart, corner: Handle, dx: number, dy: number, middle = false): Rect {
  const { box, least } = start, by = middle ? 2 : 1;
  return held(box, corner,
    Math.max(least.w, box.w + (corner.includes("w") ? -dx : corner.includes("e") ? dx : 0) * by),
    Math.max(least.h, box.h + (corner.includes("n") ? -dy : corner.includes("s") ? dy : 0) * by), middle);
}

/** `free`, as `dragGroup` gave it, with the proportions kept: a corner follows whichever way the pointer went further, a side takes the other way along. */
export function keepGroup(start: GroupStart, corner: Handle, free: Rect, middle = false): Rect {
  const { box, least } = start, kw = free.w / box.w, kh = free.h / box.h;
  const k = Math.max(corner.length === 2 ? Math.max(kw, kh) : corner === "e" || corner === "w" ? kw : kh, least.w / box.w, least.h / box.h);
  return held(box, corner, box.w * k, box.h * k, middle);
}

const sameBox = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** What each shape becomes when the box round them goes to `to`. `layout` gives the frames they sit in. */
export function groupPatches(layout: Layout, start: GroupStart, to: Rect): Map<ShapeId, Partial<Shape>> {
  const { box } = start, out = new Map<ShapeId, Partial<Shape>>(), kx = to.w / box.w, ky = to.h / box.h, back = sameBox(box, to);
  const put = (p: Pt): Pt => ({ x: to.x + (p.x - box.x) * kx, y: to.y + (p.y - box.y) * ky });
  const parentOf = (id: ShapeId) => layout.tree.parents.get(id) ?? "root";
  for (const { id, at, was } of start.boxes) {
    if (back) { out.set(id, { ...was }); continue; }
    let w: number, h: number, c: Pt;
    if (start.keep) {
      c = put({ x: at.x + at.w / 2, y: at.y + at.h / 2 }); w = Math.max(1, Math.round(at.w * kx)); h = Math.max(1, Math.round(at.h * ky));
    } else {
      // Sides are rounded, not sizes: two shapes that touched, or had the same space between them, still do.
      const a = put(at), b = put({ x: at.x + at.w, y: at.y + at.h }), x = Math.round(a.x), y = Math.round(a.y);
      w = Math.max(1, Math.round(b.x) - x); h = Math.max(1, Math.round(b.y) - y); c = { x: x + w / 2, y: y + h / 2 };
    }
    const p = toLocal(layout, parentOf(id), c);
    out.set(id, { x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2), w, h });
  }
  for (const { id, from, to: end, was } of start.lines) {
    const moved = (p: Pt): End => { const q = toLocal(layout, parentOf(id), put(p)); return { x: Math.round(q.x), y: Math.round(q.y) }; };
    out.set(id, back ? { ...was } : { ...(from ? { from: moved(from) } : {}), ...(end ? { to: moved(end) } : {}) });
  }
  return out;
}

/** The updates that put the shapes there: only those of shapes still on the board that change. */
export function groupOps(layout: Layout, start: GroupStart, to: Rect): DocOp[] {
  const ops: DocOp[] = [];
  for (const [id, patch] of groupPatches(layout, start, to)) {
    const s = layout.doc.get(id) as Record<string, unknown> | undefined;
    if (s && Object.entries(patch).some(([k, v]) => JSON.stringify(s[k]) !== JSON.stringify(v))) ops.push({ op: "update", id, patch });
  }
  return ops;
}
