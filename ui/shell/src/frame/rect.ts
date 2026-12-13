// The iframe rectangle the shell reports to apps (`rect`, CONTRACT § 5), which native pages are placed by.
// Pure, so the coordinate math is unit tested (rect.test.ts).

export interface Rect { x: number; y: number; w: number; h: number }
interface Box { left: number; top: number; right: number; bottom: number }

/**
 * A DOMRect (CSS pixels of the shell's viewport) → window CSS pixels at zoom 1, which is what
 * `host.webview` bounds are in. `zoom` is any zoom the shell applies to itself (CSS `zoom` on the root).
 * Edges are rounded, not sizes, so neighbouring panes stay flush and a pane never grows by rounding.
 */
export function toWindowRect(r: Box, zoom = 1): Rect {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const x0 = Math.round(r.left * z), y0 = Math.round(r.top * z);
  const x1 = Math.round(r.right * z), y1 = Math.round(r.bottom * z);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

export const sameRect = (a: Rect | null | undefined, b: Rect | null | undefined) =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Do two rects overlap (by more than a hairline)? */
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
}

/** The zoom the shell applies to its root element (1 when none). */
export function shellZoom(doc: Document = document): number {
  try {
    const z = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue("zoom"));
    return Number.isFinite(z) && z > 0 ? z : 1;
  } catch { return 1; }
}

/**
 * The radius a native page needs at its bottom corners: the smaller of the two bottom radii of the frame's host box
 * (its `border-radius`, which the frame layer sets from the pane's computed corners; a split pane's tightened facing corner
 * lowers it), in the same window pixels as `toWindowRect`. 0 for a square or percentage-shaped box.
 */
export function bottomRadius(style: Pick<CSSStyleDeclaration, "borderBottomLeftRadius" | "borderBottomRightRadius">, zoom = 1): number {
  const px = (v: string) => { const n = /px\s*$/.test(v) ? parseFloat(v) : 0; return Number.isFinite(n) && n > 0 ? n : 0; };
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.round(Math.min(px(style.borderBottomLeftRadius), px(style.borderBottomRightRadius)) * z);
}
