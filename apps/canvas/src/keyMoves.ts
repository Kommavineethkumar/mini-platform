// What the board's keys do in place of a pointer (keymap.ts): pan with the arrows, resize by a step, and put a new shape
// in the middle of the view. Pure: each returns where the view goes, the ops to write, or where the shape lands.
import type { Dir } from "./connectorOps";
import { isBox, type Doc, type DocOp, type Rect, type ShapeId } from "./model";
import type { Viewport } from "./tools";
import { localMatrix, placementOf, type Pt } from "./transform";

/** How far one arrow press moves the view, in screen pixels, and with Shift held. */
export const PAN_STEP = 64, PAN_FAR = 320;
/** How much one press changes a shape's width or height, in canvas units: the grid a resize snaps to (snap.ts). */
export const RESIZE_STEP = 8;
/** How far a new shape steps aside from one already at the very same place. */
export const STACK_STEP = 24;

const STEP: Record<Dir, Pt> = { up: { x: 0, y: -1 }, right: { x: 1, y: 0 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

/** The view one step over in `dir`, by the same distance on screen at any zoom. */
export function panned(v: Viewport, dir: Dir, far: boolean): Viewport {
  const by = (far ? PAN_FAR : PAN_STEP) / v.zoom;
  return { ...v, x: v.x + STEP[dir].x * by, y: v.y + STEP[dir].y * by };
}

/** Right and down grow the shape, left and up shrink it; its top-left corner stays where it is, as with a drag of the bottom-right handle. */
export function resizeStepOps(doc: Doc, id: ShapeId, dir: Dir): DocOp[] {
  const s = doc.get(id);
  if (!isBox(s)) return [];
  const by = STEP[dir], to = (now: number, d: number) => (d < 0 && now <= RESIZE_STEP ? now : Math.max(RESIZE_STEP, now + d * RESIZE_STEP));
  const w = to(s.w, by.x), h = to(s.h, by.y);
  if (w === s.w && h === s.h) return [];
  if (!s.rot) return [{ op: "update", id, patch: { w, h } }];
  // A turned shape turns about its middle, which a new size moves: its place is worked out again so the corner holds.
  const p = placementOf(localMatrix(s), w, h);
  return [{ op: "update", id, patch: { w, h, x: Math.round(p.x), y: Math.round(p.y) } }];
}

/** A box of `size` around `middle`, stepped down and right past any box in `taken` that starts at the same place, so shapes placed one after another do not hide each other. */
export function placedRect(middle: Pt, size: { w: number; h: number }, taken: Iterable<Rect>): Rect {
  const at = new Set([...taken].map((r) => `${Math.round(r.x)},${Math.round(r.y)}`));
  const r = { x: Math.round(middle.x - size.w / 2), y: Math.round(middle.y - size.h / 2), ...size };
  // One place more than are taken is enough; so far out that a step is lost in rounding, no number of them would be.
  for (let tries = at.size; tries > 0 && at.has(`${r.x},${r.y}`); tries--) { r.x += STACK_STEP; r.y += STACK_STEP; }
  return r;
}
