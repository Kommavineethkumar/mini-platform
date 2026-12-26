// Snapping for a move or a resize: the targets are collected once when the drag starts, in the space
// of the frame the selection lives in, and every pointer move after that is a binary search over them.
// Neighbours (edges and centres of siblings, and of the parent frame itself) win within a few screen
// pixels; otherwise the leading edge lands on the grid. Nothing here touches the document.

import { gapSnap, nearSpans, NEAR_PX, type GapSnap } from "./gaps";
import type { GroupStart } from "./groupResize";
import { measureGuides } from "./measure";
import { boxOf, topLevel, type ParentId, type Rect, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import type { Ctx, Handle } from "./tools";
import { IDENTITY, apply, applyLinear, boxBounds, invert, isTranslation, localMatrix, multiply, turnOf, type Mat } from "./transform";

/** Grid pitch, in the units of the frame the selection lives in (canvas units at the root). */
export const GRID = 8;
/** How near, in screen pixels, an edge has to be to a neighbour's line to snap to it. */
export const SNAP_PX = 6;

/** "all": neighbours, then the grid. "grid": the grid only. "off": the pointer is followed exactly. */
export type SnapMode = "all" | "grid" | "off";

/**
 * A guide line to draw, in canvas (world) coordinates. With `gap` (gaps.ts) it is not a line but one of the
 * equal spaces a move snapped to, marked end to end, and `gap` is its size in the frame's units, to label it.
 */
export interface Guide {
  x1: number; y1: number; x2: number; y2: number; gap?: number;
  /** Measure spacing (Labs): this space matches the one on the opposite side, so it is drawn in the "ok" colour. */
  even?: boolean;
  /** The distance to the nearest shape on one side of the one being moved: drawn quietly, as nothing snapped to it. */
  near?: boolean;
}

/** A line a selection can snap to: its coordinate on one axis and how far it reaches on the other. */
export interface SnapLine { at: number; lo: number; hi: number }

export interface SnapTargets {
  /** The parent's space → canvas, to draw guides and to convert canvas offsets. */
  space: Mat;
  /** Vertical lines (an x each), sorted by `at`. */
  xs: SnapLine[];
  /** Horizontal lines (a y each), sorted by `at`. */
  ys: SnapLine[];
  grid: number;
}

export interface MoveSnap extends SnapTargets {
  /** The selection's bounding box in the parent's space when the drag began. */
  box: Rect;
  /** The boxes of the siblings, in the parent's space, to show how far they are and match the spaces between them (gaps.ts). */
  others?: readonly Rect[];
}

export interface ResizeSnap extends SnapTargets {
  /** The shape's box in the parent's space when the resize began. */
  rect: Rect;
  /** The shape is itself rotated: no neighbour lines (`xs`, `ys` are empty), only its size snaps, to the grid. */
  turned?: boolean;
  /** For a `turned` shape, how far it is turned on the canvas, its frames' turns counted: the way its own sides run. */
  rot?: number;
  /** The upright shapes beside it, in the parent's space: a side also settles where it makes the shape as wide or as tall as one of them. */
  others?: readonly Rect[];
}

/** How far outside a shape, in screen pixels, the mark that says its size sits. */
const SIZE_OFF = 10;

export interface Snapped { dx: number; dy: number; guides: Guide[] }

const EPS = 1e-6;

const addLine = (into: Map<number, SnapLine>, at: number, lo: number, hi: number) => {
  const key = Math.round(at * 1000);
  const had = into.get(key);
  if (had) { had.lo = Math.min(had.lo, lo); had.hi = Math.max(had.hi, hi); }
  else into.set(key, { at, lo, hi });
};

const sorted = (m: Map<number, SnapLine>) => [...m.values()].sort((a, b) => a.at - b.at);

/** A shape's bounding box in its parent's space, its own rotation included. */
const boxIn = (layout: Layout, id: ShapeId): Rect | undefined => {
  const s = boxOf(layout.doc, id);
  return s ? boxBounds(localMatrix(s), s.w, s.h) : undefined;
};

/** Above this many siblings in one parent, collect snap targets from the spatial neighborhood instead of scanning all 1M siblings. */
const SNAP_SPATIAL_THRESHOLD = 1_000;
/** World-space neighborhood margin around the dragged selection when using spatial target lookup. */
const SNAP_NEIGHBOR_PAD = 1_600;

/** Candidate siblings of `moving` inside `parent`: all children for normal frames, or nearby indexed siblings for huge boards. */
function candidateSiblings(layout: Layout, parent: ParentId, moving: ReadonlySet<ShapeId>, near?: Rect): readonly ShapeId[] {
  const kids = layout.tree.children.get(parent) ?? [];
  if (kids.length <= SNAP_SPATIAL_THRESHOLD || !near) return kids;
  const search: Rect = {
    x: near.x - SNAP_NEIGHBOR_PAD,
    y: near.y - SNAP_NEIGHBOR_PAD,
    w: near.w + SNAP_NEIGHBOR_PAD * 2,
    h: near.h + SNAP_NEIGHBOR_PAD * 2,
  };
  const out: ShapeId[] = [];
  for (const id of layout.seen(search)) {
    if (!moving.has(id) && (layout.tree.parents.get(id) ?? "root") === parent) out.push(id);
  }
  return out;
}

/** The lines siblings of `moving` (and the parent frame itself) offer, in `parent`'s space. */
export function collectTargets(layout: Layout, parent: ParentId, moving: ReadonlySet<ShapeId>, grid = GRID, near?: Rect): SnapTargets {
  const xs = new Map<number, SnapLine>(), ys = new Map<number, SnapLine>();
  const add = (b: Rect) => {
    for (const x of [b.x, b.x + b.w / 2, b.x + b.w]) addLine(xs, x, b.y, b.y + b.h);
    for (const y of [b.y, b.y + b.h / 2, b.y + b.h]) addLine(ys, y, b.x, b.x + b.w);
  };
  for (const id of candidateSiblings(layout, parent, moving, near)) {
    if (moving.has(id) || !layout.visible(id)) continue; // hidden altogether by a clipping frame: no line to offer
    const b = boxIn(layout, id);
    if (b) add(b);
  }
  const frame = parent === "root" ? undefined : boxOf(layout.doc, parent);
  if (frame) add({ x: 0, y: 0, w: frame.w, h: frame.h });
  return { space: layout.space(parent), xs: sorted(xs), ys: sorted(ys), grid };
}

/** Whether `m` keeps a box's edges on the canvas axes: no turn, or a quarter turn (edges swap axes). */
const axisAligned = (m: Mat): boolean =>
  (Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9) || (Math.abs(m[0]) < 1e-9 && Math.abs(m[3]) < 1e-9);

/**
 * The lines the neighbours of a selection spread over several frames offer, in canvas coordinates:
 * the children of every frame the selection touches, and those frames themselves. Walks each such
 * frame's children once, when the gesture starts; a pointer move still only searches the sorted lines.
 * World-space edge snapping only means something for a box whose edges lie on the canvas axes, so a
 * neighbour that is rotated, or that sits in a frame turned by anything but quarter turns, offers
 * nothing and is skipped (it never produces a line that is not on screen).
 */
function collectWorldTargets(layout: Layout, parents: ReadonlySet<ParentId>, moving: ReadonlySet<ShapeId>, grid: number, near?: Rect): SnapTargets {
  const xs = new Map<number, SnapLine>(), ys = new Map<number, SnapLine>();
  const add = (b: Rect) => {
    for (const x of [b.x, b.x + b.w / 2, b.x + b.w]) addLine(xs, x, b.y, b.y + b.h);
    for (const y of [b.y, b.y + b.h / 2, b.y + b.h]) addLine(ys, y, b.x, b.x + b.w);
  };
  for (const parent of parents) {
    const space = layout.space(parent);
    for (const id of candidateSiblings(layout, parent, moving, near)) {
      if (moving.has(id) || !layout.visible(id)) continue; // hidden altogether by a clipping frame: no line to offer
      const s = boxOf(layout.doc, id);
      if (!s) continue;
      const m = multiply(space, localMatrix(s));
      if (axisAligned(m)) add(boxBounds(m, s.w, s.h));
    }
    const frame = parent === "root" ? undefined : boxOf(layout.doc, parent);
    if (frame && axisAligned(space)) add(boxBounds(space, frame.w, frame.h));
  }
  return { space: IDENTITY, xs: sorted(xs), ys: sorted(ys), grid };
}

/** The boxes of the visible children of `parent` but `moving`, in its space. */
function siblingBoxes(layout: Layout, parent: ParentId, moving: ReadonlySet<ShapeId>, near?: Rect): Rect[] {
  const out: Rect[] = [];
  for (const id of candidateSiblings(layout, parent, moving, near)) {
    if (moving.has(id) || !layout.visible(id)) continue;
    const b = boxIn(layout, id);
    if (b) out.push(b);
  }
  return out;
}

/**
 * Start snapping a move of `ids`. A selection in one parent snaps in that parent's space; one spread over
 * several frames snaps in canvas space, to the axis-aligned neighbours of every frame it touches.
 */
export function beginMove(layout: Layout, ids: readonly ShapeId[], grid = GRID, gaps = false): MoveSnap | null {
  const top = topLevel(layout.tree, ids.filter((id) => layout.doc.has(id)));
  if (!top.length) return null;
  const parents = new Set(top.map((id) => layout.tree.parents.get(id) ?? "root"));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (b: Rect | undefined) => {
    if (!b) return;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  };
  if (parents.size === 1) {
    for (const id of top) grow(boxIn(layout, id));
    // Connectors can move without offering a box to snap. Keep the real pointer delta in that case.
    if (x0 === Infinity) return null;
    const [parent] = parents as unknown as [ParentId];
    const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, moving = new Set(top);
    const worldNear = boxBounds(layout.space(parent), box.w, box.h);
    const near: Rect = parent === "root" ? box : { x: apply(layout.space(parent), box).x, y: apply(layout.space(parent), box).y, w: worldNear.w, h: worldNear.h };
    return { ...collectTargets(layout, parent, moving, grid, near), box, ...(gaps ? { others: siblingBoxes(layout, parent, moving, near) } : {}) };
  }
  for (const id of top) grow(layout.bounds(id));
  if (x0 === Infinity) return null;
  const worldBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  return { ...collectWorldTargets(layout, new Set(parents), new Set(top), grid, worldBox), box: worldBox };
}

/**
 * Start snapping a resize of `id`, in its parent's space (so a shape in a rotated frame snaps to its
 * siblings there, as a move does). A shape that is itself rotated has no axis-aligned edge to line up with
 * a neighbour's line, so it gets no lines: only the size it is resized to snaps, to the grid (`snapTurned`).
 */
export function beginResize(layout: Layout, id: ShapeId, grid = GRID): ResizeSnap | null {
  const s = boxOf(layout.doc, id);
  if (!s) return null;
  const rect = { x: s.x, y: s.y, w: s.w, h: s.h };
  const parent = layout.tree.parents.get(id) ?? "root";
  if (s.rot) return { space: layout.space(parent), xs: [], ys: [], grid, rect, turned: true, rot: turnOf(layout.transform(id) ?? IDENTITY) };
  const near = layout.bounds(id);
  return { ...collectTargets(layout, parent, new Set([id]), grid, near), rect, others: uprightSiblings(layout, parent, id, near) };
}

/** The boxes of the visible shapes beside `id` that are not turned: the ones whose width and height are what is seen. */
function uprightSiblings(layout: Layout, parent: ParentId, id: ShapeId, near?: Rect): Rect[] {
  const out: Rect[] = [];
  for (const o of candidateSiblings(layout, parent, new Set([id]), near)) {
    const s = o === id || !layout.visible(o) ? undefined : boxOf(layout.doc, o);
    if (s && !s.rot && s.w > 0 && s.h > 0) out.push({ x: s.x, y: s.y, w: s.w, h: s.h });
  }
  return out;
}

/** Of `others` with a side within `reach` of `size`, the one whose side is nearest it, and of those the one nearest `box`. */
function sizeLike(others: readonly Rect[], box: Rect, side: "w" | "h", size: number, reach: number): Rect | null {
  let best: Rect | null = null, off = Infinity, far = Infinity;
  for (const o of others) {
    const d = Math.abs(o[side] - size);
    if (d > reach || d > off + EPS) continue;
    const away = Math.hypot(o.x + o.w / 2 - box.x - box.w / 2, o.y + o.h / 2 - box.y - box.h / 2);
    if (d < off - EPS || away < far) { best = o; off = d; far = away; }
  }
  return best;
}

/** The marks that say two shapes are as wide (under each) or as tall (to the right of each) as one another, drawn quietly. */
function sizeGuides(space: Mat, boxes: readonly Rect[], side: "w" | "h", off: number): Guide[] {
  return boxes.map((b) => {
    const a = apply(space, side === "w" ? { x: b.x, y: b.y + b.h + off } : { x: b.x + b.w + off, y: b.y });
    const z = apply(space, side === "w" ? { x: b.x + b.w, y: b.y + b.h + off } : { x: b.x + b.w + off, y: b.y + b.h });
    return { x1: a.x, y1: a.y, x2: z.x, y2: z.y, gap: Math.round(b[side]), near: true };
  });
}

/** Start snapping a resize of several shapes by the box round them, on the canvas, to the neighbours of every frame they sit in. */
export function beginGroupResize(layout: Layout, group: GroupStart, grid = GRID): ResizeSnap {
  const ids = group.boxes.map((b) => b.id);
  return { ...collectWorldTargets(layout, new Set(ids.map((id) => layout.tree.parents.get(id) ?? "root")), new Set(ids), grid), rect: group.box };
}

/** The line nearest `v`, by binary search. */
function nearest(lines: readonly SnapLine[], v: number): SnapLine | undefined {
  if (!lines.length) return undefined;
  let lo = 0, hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].at < v) lo = mid + 1; else hi = mid;
  }
  const after = lines[lo], before = lines[lo - 1];
  return before && Math.abs(before.at - v) <= Math.abs(after.at - v) ? before : after;
}

/**
 * How far to shift so one of `edges` meets a line (the smallest shift within `reach` wins), or, with no line near, so
 * `edges[0]` meets the grid; and whether it meets a neighbour's line (`line`) rather than the grid.
 */
function shiftOf(edges: readonly number[], lines: readonly SnapLine[], reach: number, grid: number, mode: SnapMode): { d: number; line: boolean } {
  if (mode === "off") return { d: 0, line: false };
  if (mode === "all") {
    let best: number | undefined;
    for (const e of edges) {
      const l = nearest(lines, e);
      if (!l) continue;
      const d = l.at - e;
      if (Math.abs(d) <= reach && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
    }
    if (best !== undefined) return { d: best, line: true };
  }
  const first = edges[0] ?? 0;
  return { d: grid > 0 ? Math.round(first / grid) * grid - first : 0, line: false };
}

/**
 * Along one axis, the gap snap to use in place of `edge` (the neighbour-line or grid shift), when there is one within
 * reach and it is no further than a neighbour's line. A tie goes to the line, unless both lead to the same place.
 */
function gapOver(others: readonly Rect[] | undefined, box: Rect, axis: "x" | "y", reach: number, edge: { d: number; line: boolean }): GapSnap | null {
  if (!others?.length) return null;
  const g = gapSnap(others, box, axis, reach);
  return g && (!edge.line || Math.abs(g.shift) < Math.abs(edge.d) - EPS || Math.abs(g.shift - edge.d) < 1e-3) ? g : null;
}

/** The guides for a box at rest: one per edge or centre that sits on a neighbour's line. */
function guidesFor(t: SnapTargets, box: Rect, xEdges: readonly number[], yEdges: readonly number[]): Guide[] {
  const out: Guide[] = [];
  const seg = (ax: number, ay: number, bx: number, by: number) => {
    const a = apply(t.space, { x: ax, y: ay }), b = apply(t.space, { x: bx, y: by });
    out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  };
  for (const x of xEdges) {
    const l = nearest(t.xs, x);
    if (l && Math.abs(l.at - x) < 1e-3) seg(l.at, Math.min(l.lo, box.y), l.at, Math.max(l.hi, box.y + box.h));
  }
  for (const y of yEdges) {
    const l = nearest(t.ys, y);
    if (l && Math.abs(l.at - y) < 1e-3) seg(Math.min(l.lo, box.x), l.at, Math.max(l.hi, box.x + box.w), l.at);
  }
  return out;
}

const thirds = (from: number, size: number) => [from, from + size / 2, from + size];

/** The equal spaces of a gap snap as guides in canvas coordinates, each labelled with its size. */
function gapGuides(space: Mat, g: GapSnap, axis: "x" | "y"): Guide[] {
  const size = Math.round(g.size);
  return g.spans.map((sp) => {
    const a = apply(space, axis === "x" ? { x: sp.from, y: sp.at } : { x: sp.at, y: sp.from });
    const b = apply(space, axis === "x" ? { x: sp.to, y: sp.at } : { x: sp.at, y: sp.to });
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, gap: size };
  });
}

/** The way a straight move does not go (Shift held): it neither shifts nor meets a line. */
const HELD = { d: 0, line: false };

/**
 * Snap a move. `dx, dy` is the pointer's offset in canvas coordinates since the drag began; the result
 * is the offset to use instead, with the guides to show. `zoom` turns the pixel threshold into canvas units.
 */
export function snapMove(s: MoveSnap, dx: number, dy: number, zoom: number, mode: SnapMode = "all", along?: "x" | "y"): Snapped {
  // In a turned frame the board's across and down are not the frame's, so a straight move there is left as it is.
  if (mode === "off" || (along && !isTranslation(s.space))) return { dx, dy, guides: [] };
  const p = applyLinear(invert(s.space), { x: dx, y: dy });
  const reach = SNAP_PX / zoom;
  const ex = along === "y" ? HELD : shiftOf(thirds(s.box.x + p.x, s.box.w), s.xs, reach, s.grid, mode);
  const ey = along === "x" ? HELD : shiftOf(thirds(s.box.y + p.y, s.box.h), s.ys, reach, s.grid, mode);
  let px = p.x + ex.d, py = p.y + ey.d;
  // Each axis looks for a matching space with the box where the other axis put it.
  const gx = mode === "all" && along !== "y" ? gapOver(s.others, { x: s.box.x + p.x, y: s.box.y + py, w: s.box.w, h: s.box.h }, "x", reach, ex) : null;
  const gy = mode === "all" && along !== "x" ? gapOver(s.others, { x: s.box.x + px, y: s.box.y + p.y, w: s.box.w, h: s.box.h }, "y", reach, ey) : null;
  if (gx) px = p.x + gx.shift;
  if (gy) py = p.y + gy.shift;
  const box = { x: s.box.x + px, y: s.box.y + py, w: s.box.w, h: s.box.h };
  const guides = mode === "all" ? guidesFor(s, box, thirds(box.x, box.w), thirds(box.y, box.h)) : [];
  if (gx) guides.push(...gapGuides(s.space, gx, "x"));
  if (gy) guides.push(...gapGuides(s.space, gy, "y"));
  if (mode === "all" && s.others) {
    for (const g of measureGuides(s.space, nearSpans(s.others, box, NEAR_PX / zoom, { x: !!gx, y: !!gy }))) guides.push({ ...g, near: true });
  }
  if (Math.abs(px - p.x) < EPS && Math.abs(py - p.y) < EPS) return { dx, dy, guides };
  const d = applyLinear(s.space, { x: px, y: py });
  return { dx: d.x, dy: d.y, guides };
}

/** `size` on the grid; a size that would land on nothing (zero) is left as it is, so a shape never snaps away. */
const gridSize = (size: number, grid: number) => {
  const g = grid > 0 ? Math.round(size / grid) * grid : size;
  return g === 0 ? size : g;
};

/**
 * Snap the resize of a rotated shape. The tool reads the pointer's offset along the shape's own sides
 * (tools.ts `resizeTurned`) and adds it to the width (east, west) and height (south, north) the resize began
 * with, so the offset is turned to those sides here, the sizes land on the grid, and it is turned back. The
 * opposite side stays where `resizeTurned` holds it. No neighbour lines, and so no guides: a line across the
 * board would not be where anything snapped.
 */
function snapTurned(s: ResizeSnap, handle: Handle, dx: number, dy: number): Snapped {
  const c = Math.cos(s.rot ?? 0), n = Math.sin(s.rot ?? 0);
  const ox = c * dx + n * dy, oy = c * dy - n * dx;
  const along = (start: number, d: number, back: boolean) => {
    const size = back ? start - d : start + d;
    const snapped = gridSize(size, s.grid);
    return back ? start - snapped : snapped - start;
  };
  const sx = handle.includes("w") ? along(s.rect.w, ox, true) : handle.includes("e") ? along(s.rect.w, ox, false) : ox;
  const sy = handle.includes("n") ? along(s.rect.h, oy, true) : handle.includes("s") ? along(s.rect.h, oy, false) : oy;
  if (Math.abs(sx - ox) < EPS && Math.abs(sy - oy) < EPS) return { dx, dy, guides: [] };
  return { dx: c * sx - n * sy, dy: n * sx + c * sy, guides: [] };
}

/**
 * Snap a resize by `handle`. `dx, dy` is the pointer's offset since the resize began; only the edges the
 * handle drags are snapped, so the opposite edges stay where they are. A neighbour's line comes first, then a neighbour's
 * width or height (but not the one it began with, so a small change is not held back), then the grid; `free` says the sizes count, as only then is the size dragged out the one it gets.
 */
export function snapResize(s: ResizeSnap, handle: Handle, dx: number, dy: number, zoom: number, mode: SnapMode = "all", free = true): Snapped {
  if (mode === "off") return { dx, dy, guides: [] };
  if (s.turned) return snapTurned(s, handle, dx, dy);
  const reach = SNAP_PX / zoom;
  const r = s.rect;
  // Work in the parent's space, as snapMove does: the pointer's canvas offset becomes an offset in the frame.
  const raw = { dx, dy };
  const p = applyLinear(invert(s.space), { x: dx, y: dy });
  dx = p.x; dy = p.y;
  const west = handle.includes("w"), east = handle.includes("e"), north = handle.includes("n"), south = handle.includes("s");
  const ex = west ? r.x + dx : r.x + r.w + dx, ey = north ? r.y + dy : r.y + r.h + dy;
  const onX = west || east ? shiftOf([ex], s.xs, reach, s.grid, mode) : HELD, onY = north || south ? shiftOf([ey], s.ys, reach, s.grid, mode) : HELD;
  const like = (side: "w" | "h", on: boolean, line: boolean, size: number) => (on && !line && free && mode === "all" && s.others?.length ? sizeLike(s.others.filter((o) => Math.abs(o[side] - r[side]) > EPS), r, side, size, reach) : null);
  const w = west ? r.w - dx : r.w + dx, h = north ? r.h - dy : r.h + dy;
  const asWide = like("w", west || east, onX.line, w), asTall = like("h", north || south, onY.line, h);
  const sx = dx + (asWide ? (west ? w - asWide.w : asWide.w - w) : onX.d);
  const sy = dy + (asTall ? (north ? h - asTall.h : asTall.h - h) : onY.d);
  const back = (guides: Guide[]): Snapped => {
    if (Math.abs(sx - p.x) < EPS && Math.abs(sy - p.y) < EPS) return { ...raw, guides };
    const d = applyLinear(s.space, { x: sx, y: sy });
    return { dx: d.x, dy: d.y, guides };
  };
  if (mode !== "all") return back([]);
  const xa = west ? r.x + sx : r.x, xb = east ? r.x + r.w + sx : r.x + r.w;
  const ya = north ? r.y + sy : r.y, yb = south ? r.y + r.h + sy : r.y + r.h;
  const box = { x: Math.min(xa, xb), y: Math.min(ya, yb), w: Math.abs(xb - xa), h: Math.abs(yb - ya) };
  const guides = guidesFor(s, box, west ? [xa] : east ? [xb] : [], north ? [ya] : south ? [yb] : []);
  if (asWide) guides.push(...sizeGuides(s.space, [box, asWide], "w", SIZE_OFF / zoom));
  if (asTall) guides.push(...sizeGuides(s.space, [box, asTall], "h", SIZE_OFF / zoom));
  return back(guides);
}

/** Which snapping the held keys ask for: backtick turns it off, Cmd/Ctrl keeps the grid only. */
export const snapModeFor = (keys: { mod: boolean; off: boolean }): SnapMode => (keys.off ? "off" : keys.mod ? "grid" : "all");

/**
 * One gesture's snapping, for the tool machine's `Ctx.snap`: the targets are collected on the gesture's
 * first move (before anything is written) and kept until `end`.
 */
export interface Snapper {
  /** The `Ctx.snap` for one pointer event, reading the layout only when a gesture starts. */
  bind(layout: Layout, zoom: number, mode: SnapMode): NonNullable<Ctx["snap"]>;
  /** The guides of the last snap, to draw. */
  guides(): readonly Guide[];
  /** The gesture is over: forget its targets and guides. */
  end(): void;
}

/** The same move for a copy in hand (Alt, leaveCopy.ts): it lines up with the shapes it was copied from as with any neighbour. */
export function withOriginal(m: MoveSnap): MoveSnap {
  const { box: b } = m, xs = new Map<number, SnapLine>(), ys = new Map<number, SnapLine>();
  for (const l of [...m.xs, ...[b.x, b.x + b.w / 2, b.x + b.w].map((at) => ({ at, lo: b.y, hi: b.y + b.h }))]) addLine(xs, l.at, l.lo, l.hi);
  for (const l of [...m.ys, ...[b.y, b.y + b.h / 2, b.y + b.h].map((at) => ({ at, lo: b.x, hi: b.x + b.w }))]) addLine(ys, l.at, l.lo, l.hi);
  return { ...m, xs: sorted(xs), ys: sorted(ys), ...(m.others ? { others: [...m.others, b] } : {}) };
}

const NO_GUIDES: readonly Guide[] = [];

export function createSnapper(grid = GRID, gaps: () => boolean = () => false): Snapper {
  let move: MoveSnap | null | undefined, copied: MoveSnap | null = null, resize: ResizeSnap | null | undefined;
  let guides = NO_GUIDES;
  const keep = (s: Snapped) => { guides = s.guides.length ? s.guides : NO_GUIDES; return { dx: s.dx, dy: s.dy }; };
  return {
    bind: (layout, zoom, mode) => ({
      move(ids, dx, dy, copy, along) {
        if (move === undefined) move = beginMove(layout, ids, grid, gaps());
        if (copy && move) { copied ??= withOriginal(move); return keep(snapMove(copied, dx, dy, zoom, mode, along)); }
        return move ? keep(snapMove(move, dx, dy, zoom, mode, along)) : { dx, dy };
      },
      resize(id, handle, dx, dy, group, free) {
        if (resize === undefined) resize = group ? beginGroupResize(layout, group, grid) : beginResize(layout, id, grid);
        return resize ? keep(snapResize(resize, handle, dx, dy, zoom, mode, free)) : { dx, dy };
      },
    }),
    guides: () => guides,
    end() { move = undefined; copied = null; resize = undefined; guides = NO_GUIDES; },
  };
}
