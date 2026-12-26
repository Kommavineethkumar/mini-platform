// Side dots (Labs, `labsPorts`, off by default): while a line is being drawn, or one of its ends dragged, the shapes
// near the pointer show a small dot in the middle of each side, where a line can land. Aim at a dot and the line pins
// to that side, and stays there however the shapes move later; aim anywhere else on a shape and Mini picks the side
// nearest the other end, as it always has. A dot also catches the pointer from just outside its shape, so a line can
// be dropped onto a side without first finding the shape's inside. Pure geometry here: the pointer hook asks which side
// is aimed at, the draw loop asks which dots to show, and the renderer draws them.
import { sideAnchor } from "./connector";
import { SIDES, isBox, type Rect, type ShapeId, type Side } from "./model";
import type { Layout } from "./spatial";
import type { Pt } from "./transform";

/** The Canvas app's own Labs switch (manifest setting `labsPorts`): only an explicit `true` turns it on. */
export const portsLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsPorts === true;

/** How close the pointer must come to a dot to take it, in screen pixels: about a fingertip on a mouse. */
export const PORT_CATCH = 16;
/** Shapes this close to the pointer, in screen pixels, show their dots; nearer ones show them more strongly. */
export const PORT_NEAR = 72;
/** The most shapes that show dots at once: the shape under the pointer and its nearest neighbours. */
export const PORT_MAX_SHAPES = 5;
/** A dot's radius in screen pixels, at rest and fully grown. */
export const PORT_DOT = 3;
export const PORT_DOT_ON = 5.5;
/** Below this zoom the dots crowd their shapes, and a side is too small to aim at, so none are shown or taken. */
export const PORT_MIN_ZOOM = 0.25;

/** One side's dot: which shape and side, and where it is on the canvas. */
export interface Port { shape: ShapeId; side: Side; at: Pt }

/** The four dots of a box shape, in top, right, bottom, left order; none for a connector, a frame or a shape that is gone. */
export function portsOf(layout: Layout, id: ShapeId): Port[] {
  const s = layout.doc.get(id), b = layout.boxAt(id);
  if (!isBox(s) || s.kind === "frame" || !b) return [];
  return SIDES.map((side) => ({ shape: id, side, at: sideAnchor(b.m, b.shape.w, b.shape.h, side, b.shape.kind).p }));
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** How far a point is from a box, 0 inside it. */
function gap(r: Rect, p: Pt): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/** The box shapes whose bounds come within `reach` of a point, nearest first, the one under it (`over`) leading. */
function nearby(layout: Layout, at: Pt, reach: number, over: ShapeId | null, skip: ShapeId | null): { id: ShapeId; d: number }[] {
  const out: { id: ShapeId; d: number }[] = [];
  for (const id of layout.seen({ x: at.x - reach, y: at.y - reach, w: reach * 2, h: reach * 2 })) {
    const s = layout.doc.get(id), b = layout.bounds(id);
    if (id === skip || !isBox(s) || s.kind === "frame" || !b) continue;
    const d = id === over ? -1 : gap(b, at);
    if (d <= reach) out.push({ id, d });
  }
  return out.sort((a, b) => a.d - b.d);
}

/**
 * The side a line's end would pin to with the pointer at `at`: the nearest dot within `PORT_CATCH` of it, on the shape
 * under the pointer (`over`) or, when the pointer is over no shape, on a shape just beside it. Null where no dot is that
 * close, or the board is too far out to aim. `skip` is a shape the line cannot land on (the one it starts from).
 */
export function aimPort(layout: Layout, at: Pt, zoom: number, over: ShapeId | null, skip: ShapeId | null = null): Port | null {
  if (!(zoom >= PORT_MIN_ZOOM)) return null;
  const catchAt = PORT_CATCH / zoom;
  const ids = over ? [over] : nearby(layout, at, catchAt, null, skip).map((n) => n.id);
  let best: Port | null = null, d = catchAt;
  for (const id of ids) for (const p of portsOf(layout, id)) { const q = dist(p.at, at); if (q <= d) { d = q; best = p; } }
  return best;
}

/** One dot to draw: where, how strongly it shows (0..1, by how near its shape is) and whether it is taken. */
export interface PortMark { key: string; at: Pt; k: number; taken: boolean }

/** A shape and the side pinned on it, if any: what a line's end is on now. */
export type PortEnd = { shape: ShapeId; side?: Side } | null;

/**
 * The dots to show with the pointer at `at`: on the shape the dragged end is on (`aimed`, fully) and on the shapes near
 * it (fading out to `PORT_NEAR`), at most `PORT_MAX_SHAPES` of them; the side each end has pinned is taken. `fixed` is
 * the other end: its pinned side shows as taken even from afar, so both ends of the line in hand can be seen.
 */
export function portMarks(layout: Layout, at: Pt, zoom: number, aimed: PortEnd, fixed: PortEnd = null): PortMark[] {
  if (!(zoom >= PORT_MIN_ZOOM)) return [];
  const reach = PORT_NEAR / zoom, under = aimed?.shape ?? null;
  const shapes = nearby(layout, at, reach, under, fixed?.shape ?? null).slice(0, PORT_MAX_SHAPES);
  const out: PortMark[] = [];
  for (const { id, d } of shapes) {
    const k = id === under ? 1 : Math.max(0, 1 - d / reach);
    if (k <= 0) continue;
    for (const p of portsOf(layout, id)) out.push({ key: `${id}:${p.side}`, at: p.at, k, taken: id === under && aimed?.side === p.side });
  }
  if (fixed?.side) {
    const p = portsOf(layout, fixed.shape).find((q) => q.side === fixed.side);
    if (p) out.push({ key: `${fixed.shape}:${p.side}`, at: p.at, k: 1, taken: true });
  }
  return out;
}
