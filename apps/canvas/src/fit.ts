// Where shapes are on the board, and the viewport that shows them: what zoom to fit, a slide and a link target share.
// A shape without a box (one that is gone, or a kind that has none, as a connector) is skipped, never an error.
import type { Rect, ShapeId } from "./model";

/** What can say where a shape is drawn: the Layout, or anything shaped like it. */
export interface BoundsSource {
  bounds(id: ShapeId): Rect | undefined;
  /** When provided, the part that actually shows after clipping, or undefined when cut away. */
  visible?(id: ShapeId): Rect | undefined;
}

// Asked for every shape on the board at once (the overview, Zoom to fit), so it makes nothing along the way.
const usable = (r: Rect | undefined): r is Rect =>
  !!r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w >= 0 && r.h >= 0;

/** The shape's world box, or null when it has none. */
export function worldBounds(layout: BoundsSource, id: ShapeId): Rect | null {
  let r: Rect | undefined;
  try { r = layout.visible ? layout.visible(id) : layout.bounds(id); } catch { r = undefined; }
  return usable(r) ? { x: r.x, y: r.y, w: r.w, h: r.h } : null;
}

/** The world box around all of `ids` that have one, or null when none has. */
export function boundsOfAll(layout: BoundsSource, ids: Iterable<ShapeId>): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
  const useVisible = !!layout.visible;
  for (const id of ids) {
    let b: Rect | undefined;
    try { b = useVisible ? layout.visible!(id) : layout.bounds(id); } catch { b = undefined; }
    if (!usable(b)) continue;
    any = true;
    if (b.x < x0) x0 = b.x;
    if (b.y < y0) y0 = b.y;
    if (b.x + b.w > x1) x1 = b.x + b.w;
    if (b.y + b.h > y1) y1 = b.y + b.h;
  }
  return any ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export interface FitOptions { width: number; height: number; pad?: number; zoomMin: number; zoomMax: number }

/** The viewport (`x`, `y`: the world point at the stage's top-left) that centres `r` in a stage of this size. */
export function fitViewport(r: Rect, o: FitOptions): { x: number; y: number; zoom: number } {
  const w = Math.max(1, o.width), h = Math.max(1, o.height), pad = Math.max(0, o.pad ?? 40);
  const zoom = Math.min(o.zoomMax, Math.max(o.zoomMin, Math.min(Math.max(1, w - pad * 2) / Math.max(1, r.w), Math.max(1, h - pad * 2) / Math.max(1, r.h))));
  return { zoom, x: r.x + r.w / 2 - w / 2 / zoom, y: r.y + r.h / 2 - h / 2 / zoom };
}

/**
 * Where to look on a board too spread out to be seen whole, when the middle of it is empty: the shape nearest the middle of the shapes, by
 * their number and not by how far out the farthest is, so one stray shape does not take the view along. Null when none has a box.
 */
export function crowdedPart(layout: BoundsSource, ids: Iterable<ShapeId>): Rect | null {
  const boxes = [...ids].flatMap((id) => worldBounds(layout, id) ?? []);
  const middle = (at: (r: Rect) => number) => boxes.map(at).sort((a, b) => a - b)[boxes.length >> 1] ?? 0;
  const x = middle((r) => r.x + r.w / 2), y = middle((r) => r.y + r.h / 2), far = (r: Rect) => Math.hypot(r.x + r.w / 2 - x, r.y + r.h / 2 - y);
  return boxes.reduce<Rect | null>((best, r) => (!best || far(r) < far(best) ? r : best), null);
}
