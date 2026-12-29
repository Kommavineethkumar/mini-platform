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

function parsePxRange(v: string, start: number, end: number): number {
  while (start < end && v.charCodeAt(start) <= 32) start++;
  while (end > start && v.charCodeAt(end - 1) <= 32) end--;
  if (end - start < 3 || v.charCodeAt(end - 1) !== 120 /* 'x' */ || v.charCodeAt(end - 2) !== 112 /* 'p' */) return 0;
  const numEnd = end - 2;
  let intPart = 0;
  let i = start;
  let sawDigit = false;
  while (i < numEnd) {
    const c = v.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      intPart = intPart * 10 + (c - 48);
      sawDigit = true;
      i++;
    } else break;
  }
  if (i === numEnd) return sawDigit && intPart > 0 ? intPart : 0;
  if (v.charCodeAt(i) === 46 /* '.' */) {
    i++;
    let frac = 0;
    let scale = 1;
    while (i < numEnd) {
      const c = v.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        frac = frac * 10 + (c - 48);
        scale *= 10;
        sawDigit = true;
        i++;
      } else break;
    }
    if (i === numEnd && sawDigit) {
      const n = intPart + frac / scale;
      // `|| 0` keeps the old answer of 0 for NaN (a fraction too long to hold), which Math.max alone would pass through.
      return Math.max(n, 0) || 0;
    }
  }
  const n = parseFloat(v.slice(start, numEnd));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * The radius a native page needs at its bottom corners: the smaller of the two bottom radii of the frame's host box
 * (its `border-radius`, which the frame layer sets from the pane's computed corners; a split pane's tightened facing corner
 * lowers it), in the same window pixels as `toWindowRect`. 0 for a square or percentage-shaped box.
 */
export function bottomRadius(style: Pick<CSSStyleDeclaration, "borderBottomLeftRadius" | "borderBottomRightRadius">, zoom = 1): number {
  const bl = style.borderBottomLeftRadius;
  const l = parsePxRange(bl, 0, bl.length);
  if (l === 0) return 0;
  const br = style.borderBottomRightRadius;
  const r = parsePxRange(br, 0, br.length);
  if (r === 0) return 0;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.round(Math.min(l, r) * z);
}

/**
 * Parse the bottom-corner radius directly from a `frameRadius()` CSS `border-radius` shorthand
 * ("0", "14px", or "tl tr br bl") without calling `getComputedStyle` or allocating substrings.
 */
export function bottomRadiusFromCss(cssRadius: string | undefined, zoom = 1): number {
  if (!cssRadius || cssRadius === "0") return 0;
  const len = cssRadius.length;
  const sp1 = cssRadius.indexOf(" ");
  let l: number;
  let r: number;
  if (sp1 === -1) {
    l = r = parsePxRange(cssRadius, 0, len);
  } else {
    const sp2 = cssRadius.indexOf(" ", sp1 + 1);
    const sp3 = sp2 === -1 ? -1 : cssRadius.indexOf(" ", sp2 + 1);
    if (sp2 === -1) {
      // 2-value shorthand: tl+br tr+bl
      r = parsePxRange(cssRadius, 0, sp1);
      l = parsePxRange(cssRadius, sp1 + 1, len);
    } else if (sp3 === -1) {
      // 3-value shorthand: tl tr+bl br
      l = parsePxRange(cssRadius, sp1 + 1, sp2);
      r = parsePxRange(cssRadius, sp2 + 1, len);
    } else {
      // 4-value shorthand: tl tr br bl
      r = parsePxRange(cssRadius, sp2 + 1, sp3);
      l = parsePxRange(cssRadius, sp3 + 1, len);
    }
  }
  if (l === 0 || r === 0) return 0;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.round(Math.min(l, r) * z);
}

/** The corners of a box in window pixels: top left, top right, bottom right, bottom left (the order of CSS `border-radius`). */
export type Corners = readonly [number, number, number, number];
export const NO_CORNERS: Corners = [0, 0, 0, 0];
export const sameCorners = (a: Corners, b: Corners): boolean => a.every((v, i) => v === b[i]);

/** Every corner of a frame's host box, from the `border-radius` shorthand the frame layer gives it ("0", "14px", "0 0 14px 14px"). */
export function cornersFromCss(css: string | undefined, zoom = 1): Corners {
  if (!css || css === "0") return NO_CORNERS;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const v = css.trim().split(/\s+/).map((p) => Math.round(parsePxRange(p, 0, p.length) * z));
  const [tl = 0, tr = tl, br = tl, bl = tr] = v;
  return [tl, tr, br, bl];
}

/**
 * The corners a native page at `b` needs inside its frame. A page is square except where it fills a corner of the frame that is
 * itself round: each corner by its own, because a frame beside a second pane is round on its outer side only, and one number for
 * both left the outer corner square, past the card's edge.
 */
export function pageCorners(frame: Rect, corners: Corners, b: Rect): Corners {
  const near = (d: number) => Math.abs(d) <= 1;
  const left = near(b.x - frame.x), right = near(b.x + b.w - (frame.x + frame.w));
  const top = near(b.y - frame.y), bottom = near(b.y + b.h - (frame.y + frame.h));
  const half = Math.max(0, Math.floor(Math.min(b.w, b.h) / 2));
  const at = (i: number, on: boolean) => (on ? Math.min(corners[i] ?? 0, half) : 0);
  return [at(0, top && left), at(1, top && right), at(2, bottom && right), at(3, bottom && left)];
}

/** Cached offset of an app's active native page inside its iframe (for 0-hop shell→desktop placement). */
export interface PageInset {
  pageId: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function computePageInset(pageId: string, page: Rect, frame: Rect): PageInset {
  return {
    pageId,
    left: Math.max(0, page.x - frame.x),
    top: Math.max(0, page.y - frame.y),
    right: Math.max(0, frame.x + frame.w - (page.x + page.w)),
    bottom: Math.max(0, frame.y + frame.h - (page.y + page.h)),
  };
}

export function predictPageBounds(
  frame: Rect & { radius: number },
  inset: PageInset,
): { x: number; y: number; w: number; h: number; radius: number } | null {
  const w = frame.w - inset.left - inset.right;
  const h = frame.h - inset.top - inset.bottom;
  if (w < 2 || h < 2) return null;
  const flush = inset.left <= 1 && inset.right <= 1 && inset.bottom <= 1;
  const half = w < h ? w * 0.5 : h * 0.5;
  const radius = flush ? Math.max(0, frame.radius < half ? frame.radius : Math.floor(half)) : 0;
  return { x: frame.x + inset.left, y: frame.y + inset.top, w, h, radius };
}
