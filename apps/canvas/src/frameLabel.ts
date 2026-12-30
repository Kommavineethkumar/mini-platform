// A frame's name as something to press and to type: which frame's name is under a point (it is drawn above the frame's
// top-left corner, outside its box, so the ordinary hit test does not see it), where the field that edits it goes, and the
// one line a name is kept as. Pure: the width of a piece of text comes from whoever calls.
import { inClips } from "./clip";
import type { Rect, ShapeId } from "./model";
import type { Layout } from "./spatial";
import { FRAME_LABEL, LINE, TEXT_SIZE, cutText } from "./textLayout";
import type { Pt, Viewport } from "./tools";
import { apply, invert } from "./transform";

/** The longest name the field takes. */
export const FRAME_NAME_MAX = 120;
/** The zoom under which the board leaves the names out (render.ts), so there is none to press either. */
export const FRAME_NAME_ZOOM = 0.15;
/** How wide the field is on screen, at the least and the most, whatever the frame's own width. */
const FIELD = { min: 160, max: 360 } as const;

/** A name as a frame keeps it: one line, single spaces, none at the ends. */
export const frameNameOf = (typed: string): string => cutText(typed.replace(/\s+/g, " ").trim(), FRAME_NAME_MAX).trimEnd();

/**
 * The frontmost frame whose name is under a board point, or null. The name reaches from the frame's left side as far as its
 * words do (never past the right side, where the board cuts it), turned with the frame, and down to the frame itself, so
 * there is no dead strip between the two. `width` measures at the board's text size.
 */
export function frameNameAt(layout: Layout, at: Pt, zoom: number, width: (text: string) => number): ShapeId | null {
  if (zoom < FRAME_NAME_ZOOM) return null;
  const tall = (FRAME_LABEL.size * LINE + FRAME_LABEL.gap) / zoom;
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: at.x - tall, y: at.y - tall, w: 2 * tall, h: 2 * tall })) {
    const s = layout.doc.get(id), m = layout.transform(id), rank = layout.tree.rank.get(id) ?? -1;
    if (s?.kind !== "frame" || !m || rank <= top) continue;
    const own = s as { w: number; text?: string }, p = apply(invert(m), at);
    if (p.y > 0 || p.y < -tall || p.x < 0 || p.x > own.w || !inClips(layout.clipOf(id), at)) continue;
    if (p.x > (width(own.text || FRAME_LABEL.fallback) * FRAME_LABEL.size) / TEXT_SIZE / zoom) continue;
    best = id; top = rank;
  }
  return best;
}

/**
 * Where the field over a frame's name goes, on screen: just above the frame's top-left corner, at the name's own size (a
 * name does not grow with the zoom), and kept inside the stage when the corner is out of view.
 */
export function frameNameField(box: Rect, vp: Viewport): { left: number; top: number; width: number; height: number; fontSize: number } {
  const height = Math.ceil(FRAME_LABEL.size * LINE);
  return {
    left: Math.max(FRAME_LABEL.gap, (box.x - vp.x) * vp.zoom), top: Math.max(FRAME_LABEL.gap, (box.y - vp.y) * vp.zoom - FRAME_LABEL.gap - height),
    width: Math.min(FIELD.max, Math.max(FIELD.min, box.w * vp.zoom)), height, fontSize: FRAME_LABEL.size,
  };
}
