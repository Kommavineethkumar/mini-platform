// Where a diagram or web pages land when they are pasted: where the person asked for them, or, when shapes stand there
// already, the nearest place beside those that is free, so nothing is covered. Inside a frame they stay where they were put.
import { frameAt, isBox, type Rect, type World } from "./model";
import { boxBounds, localMatrix, type Pt } from "./transform";

/** The room left to what was in the way, in canvas units. */
export const CLEAR_GAP = 40;

/** The middle of the free place nearest to `at` for a block of `size`: `at` itself when nothing is in the way. */
export function clearSpot(w: World, at: Pt, size: { w: number; h: number }): Pt {
  if (frameAt(w, at) !== "root") return at;
  const others = (w.tree.children.get("root") ?? []).flatMap((id) => { const s = w.doc.get(id); return isBox(s) ? [boxBounds(localMatrix(s), s.w, s.h)] : []; }), want: Rect = { x: at.x - size.w / 2, y: at.y - size.h / 2, ...size };
  const inWay = (r: Rect, gap: number) => others.filter((o) => r.x < o.x + o.w + gap && o.x < r.x + r.w + gap && r.y < o.y + o.h + gap && o.y < r.y + r.h + gap);
  if (!inWay(want, 0).length) return at;
  let best = want, least = Infinity;
  for (const way of ["right", "down", "left", "up"] as const) {
    const r = { ...want };
    for (let i = 0; i <= others.length; i++) {
      const hit = inWay(r, CLEAR_GAP - 1);
      if (!hit.length) break;
      if (way === "right") r.x = Math.max(...hit.map((o) => o.x + o.w)) + CLEAR_GAP;
      else if (way === "down") r.y = Math.max(...hit.map((o) => o.y + o.h)) + CLEAR_GAP;
      else if (way === "left") r.x = Math.min(...hit.map((o) => o.x)) - CLEAR_GAP - r.w;
      else r.y = Math.min(...hit.map((o) => o.y)) - CLEAR_GAP - r.h;
    }
    const far = Math.abs(r.x - want.x) + Math.abs(r.y - want.y);
    if (far < least) { least = far; best = r; }
  }
  return { x: best.x + size.w / 2, y: best.y + size.h / 2 };
}
