import type { Fit, Rotation, ScrollMode, SpreadMode } from "../core";

export interface Size { w: number; h: number }
/** scale: CSS px per PDF point. */
export interface PageBox { page: number; row: number; x: number; y: number; w: number; h: number; scale: number }
export interface LayoutInput {
  pages: number;
  sizes: ReadonlyMap<number, Size>;
  rotation: Rotation;
  fit: Fit;
  zoom: number;
  scroll: ScrollMode;
  spread: SpreadMode;
  pane: Size;
  current: number;
}
export interface Layout { boxes: PageBox[]; width: number; height: number }
/** fy: fraction of the page above the top of the pane, 0..1. */
export interface Anchor { page: number; fy: number }

export const PAD = 12;
export const GAP = 12;
export const MIN_FIT = 240;
export const MAX_FIT = 1100;
export const CSS_PER_PT = 96 / 72;
export const DEFAULT_SIZE: Size = { w: 612, h: 792 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finite = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback);

/** Size of a page in unrotated points; unknown pages borrow the nearest known one (ties: lower page). */
export function sizeOf(sizes: ReadonlyMap<number, Size>, page: number): Size {
  const own = sizes.get(page);
  if (own) return own;
  let best: number | undefined;
  for (const key of sizes.keys()) {
    if (best === undefined) { best = key; continue; }
    const d = Math.abs(key - page);
    const bd = Math.abs(best - page);
    if (d < bd || (d === bd && key < best)) best = key;
  }
  return (best === undefined ? undefined : sizes.get(best)) ?? DEFAULT_SIZE;
}

export function rowsOf(pages: number, spread: SpreadMode): number[][] {
  const n = Math.max(0, Math.floor(finite(pages, 0)));
  const rows: number[][] = [];
  let p = 1;
  if (spread === "cover" && n > 0) { rows.push([1]); p = 2; }
  const per = spread === "none" ? 1 : 2;
  for (; p <= n; p += per) {
    const row: number[] = [];
    for (let k = 0; k < per && p + k <= n; k++) row.push(p + k);
    rows.push(row);
  }
  return rows;
}

/**
 * The page next/previous goes to from `page`. One-page mode shows a row at a time, so it steps by row: the first page of
 * the neighbouring row, or `page` itself at the first or last row. Scrolling modes step one page, clamped to 1..pages.
 */
export function stepPage(page: number, dir: 1 | -1, pages: number, scroll: ScrollMode, spread: SpreadMode): number {
  if (scroll === "page") {
    const rows = rowsOf(pages, spread);
    const i = rows.findIndex((r) => r.includes(page));
    if (i >= 0) return rows[i + dir]?.[0] ?? page;
  }
  return Math.max(1, Math.min(Math.max(1, pages), page + dir));
}

interface Slot { page: number; w: number; h: number; scale: number; dx: number; dy: number }
interface Row { index: number; slots: Slot[]; w: number; h: number }

export function layoutPages(i: LayoutInput): Layout {
  const pane: Size = { w: Math.max(0, finite(i.pane.w, 0)), h: Math.max(0, finite(i.pane.h, 0)) };
  const zoom = Number.isFinite(i.zoom) && i.zoom > 0 ? i.zoom : 1;
  const swap = i.rotation === 90 || i.rotation === 270;
  const heightLimit = Math.max(pane.h - 2 * PAD, MIN_FIT);
  const spread = i.spread;

  const sizeFor = (page: number): Size => {
    const s = sizeOf(i.sizes, page);
    const w = Number.isFinite(s.w) && s.w > 0 ? s.w : DEFAULT_SIZE.w;
    const h = Number.isFinite(s.h) && s.h > 0 ? s.h : DEFAULT_SIZE.h;
    return swap ? { w: h, h: w } : { w, h };
  };

  const build = (pageNums: number[], index: number): Row => {
    const cols = spread === "none" ? 1 : 2;
    const avail = clamp(pane.w - 2 * PAD - (cols - 1) * GAP, MIN_FIT * cols, MAX_FIT * cols) / cols;
    const slots: Slot[] = pageNums.map((page) => {
      const s = sizeFor(page);
      let scale: number;
      if (i.fit === "actual") scale = CSS_PER_PT;
      else if (i.fit === "page") scale = Math.min(avail / s.w, heightLimit / s.h);
      else scale = avail / s.w;
      scale *= zoom;
      return { page, w: s.w * scale, h: s.h * scale, scale, dx: 0, dy: 0 };
    });
    let w: number;
    if (cols === 1) {
      w = slots[0].w;
    } else if (slots.length === 2) {
      slots[1].dx = slots[0].w + GAP;
      w = slots[0].w + GAP + slots[1].w;
    } else {
      // Lone page: the empty slot is sized as if its partner had the same width.
      const only = slots[0];
      if (spread === "cover" && index === 0) only.dx = only.w + GAP;
      w = 2 * only.w + GAP;
    }
    const h = Math.max(...slots.map((s) => s.h));
    for (const s of slots) s.dy = (h - s.h) / 2;
    return { index, slots, w, h };
  };

  const all = rowsOf(i.pages, spread);
  if (all.length === 0) return { boxes: [], width: pane.w, height: pane.h };

  const place = (row: Row, x: number, y: number): PageBox[] =>
    row.slots.map((s) => ({ page: s.page, row: row.index, x: x + s.dx, y: y + s.dy, w: s.w, h: s.h, scale: s.scale }));

  if (i.scroll === "page") {
    const cur = clamp(Math.floor(finite(i.current, 1)), 1, i.pages);
    const index = Math.max(0, all.findIndex((r) => r.includes(cur)));
    const row = build(all[index], index);
    const width = Math.max(pane.w, row.w + 2 * PAD);
    const height = Math.max(pane.h, row.h + 2 * PAD);
    return { boxes: place(row, (width - row.w) / 2, (height - row.h) / 2), width, height };
  }

  const rows = all.map(build);

  if (i.scroll === "horizontal") {
    const tallest = Math.max(...rows.map((r) => r.h));
    const height = Math.max(pane.h, tallest + 2 * PAD);
    const boxes: PageBox[] = [];
    let x = PAD;
    for (const row of rows) {
      boxes.push(...place(row, x, (height - row.h) / 2));
      x += row.w + GAP;
    }
    return { boxes, width: Math.max(pane.w, x - GAP + PAD), height };
  }

  const width = Math.max(pane.w, Math.max(...rows.map((r) => r.w)) + 2 * PAD);
  const boxes: PageBox[] = [];
  let y = PAD;
  for (const row of rows) {
    boxes.push(...place(row, (width - row.w) / 2, y));
    y += row.h + GAP;
  }
  return { boxes, width, height: y - GAP + PAD };
}

/**
 * Slack, in CSS px, for "fully visible" and for ties between visible fractions: sub-pixel scroll and layout rounding
 * stay well under one pixel, so a box cut by less than this still counts as whole and fractions closer than one
 * pixel's worth of the box count as equal. A row with no more than this showing at the leading edge does not lead.
 */
export const VISIBLE_TOLERANCE_PX = 1;

/**
 * The leading row at `edge` along `axis` (the scroll position: a top, or a left when scrolling horizontally): the
 * boxes of the first row that reaches more than `VISIBLE_TOLERANCE_PX` past the edge (by its tallest box, or widest
 * along x); none when every row ends before that. A jump puts a row's top `PAD` below the edge, and as `PAD` equals
 * `GAP` a scroll rounded down leaves a fraction of a pixel of the row above showing, which does not make it lead.
 */
function leadingRow(l: Layout, edge: number, axis: "x" | "y" = "y"): PageBox[] {
  const ends = new Map<number, number>();
  for (const b of l.boxes) ends.set(b.row, Math.max(ends.get(b.row) ?? -Infinity, axis === "y" ? b.y + b.h : b.x + b.w));
  const row = l.boxes.find((b) => (ends.get(b.row) ?? -Infinity) > edge + VISIBLE_TOLERANCE_PX)?.row;
  return row === undefined ? [] : l.boxes.filter((b) => b.row === row);
}

const firstOf = (row: PageBox[]): PageBox => row.reduce((a, b) => (b.page < a.page ? b : a));

/**
 * The page at the pane's leading edge (`at`, its top; its left along x), how far into it the edge is: the first page of
 * the leading row. When the edge is before that page (in the gap before its row, or inside the row above a shorter first
 * page, or in a cover page's empty slot) `fy` is 0 and the caller keeps the remainder.
 */
export function anchorAt(l: Layout, at: number, axis: "x" | "y" = "y"): Anchor {
  if (l.boxes.length === 0) return { page: 1, fy: 0 };
  const edge = finite(at, 0), row = leadingRow(l, edge, axis);
  if (row.length === 0) return { page: l.boxes[l.boxes.length - 1].page, fy: 1 };
  const box = firstOf(row);
  return { page: box.page, fy: clamp(axis === "y" ? (edge - box.y) / box.h : (edge - box.x) / box.w, 0, 1) };
}

export function scrollTopFor(l: Layout, a: Anchor): number {
  const box = l.boxes.find((b) => b.page === a.page);
  return box ? box.y + clamp(a.fy, 0, 1) * box.h : 0;
}

/** `scrollTopFor` along x. */
export function scrollLeftFor(l: Layout, a: Anchor): number {
  const box = l.boxes.find((b) => b.page === a.page);
  return box ? box.x + clamp(a.fy, 0, 1) * box.w : 0;
}

/** A point on a page as fractions of its box as shown (0..1 from the left and the top); an axis may be left out. */
export interface PagePos { x?: number; y?: number }

/** `v` clamped to 0..1, with a value that is not finite read as 0. */
export const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Where a jump to `box` puts the scroller, before the layout's origin is added. A point's coordinates are fractions of
 *  the box, clamped to it; without a y the top is PAD above the box. Without an x the left is PAD before the box in
 *  horizontal mode and left alone (undefined) otherwise. Given `centreIn`, the visible area's size, a coordinate the
 *  point gives lands at that area's centre instead of its top or left edge (the scroller clamps what it cannot reach). */
export function jumpOffsets(box: PageBox, pos: PagePos | undefined, mode: ScrollMode, centreIn?: Size): { top: number; left?: number } {
  const top = pos?.y !== undefined ? box.y + clamp01(pos.y) * box.h - (centreIn ? centreIn.h / 2 : 0) : box.y - PAD;
  if (pos?.x !== undefined) return { top, left: box.x + clamp01(pos.x) * box.w - (centreIn ? centreIn.w / 2 : 0) };
  if (mode === "horizontal") return { top, left: box.x - PAD };
  return { top };
}

/**
 * Where the view is, to keep it as a place (place.ts): the page at its leading edge and the point on that page
 * at the pane's top-left, as fractions of its box. `x` only when the pages are wider than the pane, or along a horizontal
 * scroll, where it is the leading edge; `y` there only when the pages are taller than the pane. Null on an empty layout.
 * `top` and `left` are the layout point at the pane's top-left, `room` the pane's inner size.
 */
export function viewPointAt(l: Layout, top: number, left: number, room: Size, horizontal: boolean): { page: number; y: number; x?: number } | null {
  if (l.boxes.length === 0) return null;
  const frac = (v: number, from: number, size: number) => clamp01(size > 0 ? (v - from) / size : 0);
  if (horizontal) {
    const edge = finite(left, 0);
    // A horizontal spread can straddle the pane, but a saved point belongs to one page, not the whole row.
    const box = l.boxes.find((b) => b.x + b.w > edge + VISIBLE_TOLERANCE_PX) ?? l.boxes[l.boxes.length - 1]!;
    return { page: box.page, y: l.height > room.h + 1 ? frac(top, box.y, box.h) : 0, x: frac(edge, box.x, box.w) };
  }
  const { page, fy: y } = anchorAt(l, top);
  const box = l.boxes.find((b) => b.page === page);
  if (!box) return null;
  return l.width > room.w + 1 ? { page, y, x: frac(left, box.x, box.w) } : { page, y };
}

const along = (l: Layout, a: Anchor, axis: "x" | "y"): number => (axis === "y" ? scrollTopFor(l, a) : scrollLeftFor(l, a));

/** The boxes of the row holding `page` on `l`; none when `l` has no such page. */
function rowWith(l: Layout, page: number): PageBox[] {
  const row = l.boxes.find((b) => b.page === page)?.row;
  return row === undefined ? [] : l.boxes.filter((b) => b.row === row);
}

/** The pages of `row` in page order. */
const pagesOf = (row: PageBox[]): number[] => row.map((b) => b.page).sort((x, y) => x - y);

const samePages = (a: number[], b: number[]): boolean => a.length === b.length && a.every((p, i) => p === b[i]);

/** The top of `row`: the top of its tallest box. */
const topOf = (row: PageBox[]): number => Math.min(...row.map((b) => b.y));

/**
 * A position along the scroll axis: an anchor and `d`, the remainder in px from the anchor's page when the edge is
 * outside it. Along y, when the edge is at or before the start of the anchor's row (the top of its tallest box: in the gap
 * or padding before the row), `start` also measures the edge from that row start, with the row's pages when noted: the gap
 * before a row is fixed, while a shorter page's offset inside its row scales, so a zoom or rotation that keeps the row
 * keeps the edge the same pixels before it.
 */
export interface Spot { a: Anchor; d: number; start?: { row: number[]; d: number } }

/**
 * The top edge measured on the reported page, and `row`, the pages of its row when noted, in page order. Its `d` is from
 * the page's own top: when noted it is never its row's first page, and it is restored only on a layout that puts it in
 * another row.
 */
export interface AltSpot extends Spot { row: number[] }

/** The `Spot` at `edge` (a top, or a left along x): `anchorAt`'s anchor, the remainder, and along y the row start. */
export function spotAt(l: Layout, edge: number, axis: "x" | "y" = "y"): Spot {
  const at = finite(edge, 0), a = anchorAt(l, at, axis), d = at - along(l, a, axis);
  if (axis !== "y" || a.fy !== 0) return { a, d };
  const row = rowWith(l, a.page);
  return row.length > 0 && at <= topOf(row) ? { a, d, start: { row: pagesOf(row), d: at - topOf(row) } } : { a, d };
}

/**
 * Where a `Spot` puts the edge on layout `l`: from the start of the anchor's row when the spot has one and the row still
 * has the same pages, otherwise from the anchor's page.
 */
export function edgeOf(l: Layout, s: Spot, axis: "x" | "y" = "y"): number {
  const row = s.start && axis === "y" ? rowWith(l, s.a.page) : [];
  if (s.start && row.length > 0 && samePages(pagesOf(row), s.start.row)) return topOf(row) + s.start.d;
  return along(l, s.a, axis) + s.d;
}

/**
 * The reading position at `scrollTop`: `anchorAt`'s anchor, and, beside it, `alt`: the same edge measured on the reported
 * page, noted when that page is in the leading row (the same row the anchor comes from) and is not the anchor's page.
 */
export function readingAt(l: Layout, scrollTop: number, reported: number): Spot & { alt?: AltSpot } {
  const top = finite(scrollTop, 0), at = spotAt(l, top), a = at.a;
  const row = leadingRow(l, top), box = row.find((b) => b.page === reported);
  if (!box || reported === a.page) return at;
  const b = { page: box.page, fy: clamp((top - box.y) / box.h, 0, 1) };
  return { ...at, alt: { a: b, d: top - scrollTopFor(l, b), row: pagesOf(row) } };
}

/** The spot `spotFor` picks, and which of the two it is. */
export type Chosen = { kind: "at"; s: Spot } | { kind: "alt"; s: AltSpot };

/**
 * The spot to restore on layout `l`: `alt` (the reported page) only when `l` regroups that page's row, putting it with
 * other pages than when noted, as a change of spread or a resize across the narrow width does; otherwise `at`, so a
 * relayout that keeps the rows (zoom, rotation, any other resize) restores exactly as before. The test is whether the
 * reported page's row has new members; with at most two pages in a row that is the same as "the anchor and the reported
 * page are now in different rows". `alt` counts only if it was noted for `reported`, the page reported now: one noted
 * for another page (the report moved on after the note) is ignored, and `at` is used. `kind` says which of the two it
 * is.
 */
export function spotFor(l: Layout, at: Spot, alt: AltSpot | undefined, reported: number): Chosen {
  const row = alt && alt.a.page === reported ? rowWith(l, alt.a.page) : [];
  return alt && row.length > 0 && !samePages(pagesOf(row), alt.row) ? { kind: "alt", s: alt } : { kind: "at", s: at };
}

/**
 * The edge to restore on layout `l` (along `axis`, the reading's own) and the page it is measured on (`spotFor`). `alt`
 * is noted only along y (`readingAt`), so it is measured from its page's top.
 */
export function restoredEdge(
  l: Layout,
  at: Spot,
  alt: AltSpot | undefined,
  reported: number,
  axis: "x" | "y" = "y",
): { page: number; edge: number } {
  const f = spotFor(l, at, alt, reported);
  return { page: f.s.a.page, edge: f.kind === "alt" ? scrollTopFor(l, f.s.a) + f.s.d : edgeOf(l, f.s, axis) };
}

/**
 * The page the reader reports (indicator, `onPage`). Keeps `current` while it is fully visible; otherwise the page
 * showing the largest fraction of its own area (ties: the lower page); with nothing visible, the box nearest the centre.
 */
export function reportedPage(l: Layout, scrollTop: number, scrollLeft: number, pane: Size, current: number): number {
  if (l.boxes.length === 0) return 1;
  const y0 = finite(scrollTop, 0), x0 = finite(scrollLeft, 0);
  const y1 = y0 + Math.max(0, finite(pane.h, 0)), x1 = x0 + Math.max(0, finite(pane.w, 0));
  // Visible extent along one axis, snapped to the whole size when no more than the tolerance is hidden.
  const shown = (lo: number, size: number, a: number, b: number): number => {
    const v = Math.max(0, Math.min(lo + size, b) - Math.max(lo, a));
    return v > 0 && size - v <= VISIBLE_TOLERANCE_PX ? size : v;
  };
  let best: PageBox | undefined;
  let bestF = 0;
  for (const b of l.boxes) {
    const w = shown(b.x, b.w, x0, x1), h = shown(b.y, b.h, y0, y1);
    if (w <= 0 || h <= 0) continue;
    if (b.page === current && w === b.w && h === b.h) return current;
    const f = (w * h) / Math.max(b.w * b.h, Number.MIN_VALUE);
    const tie = VISIBLE_TOLERANCE_PX / Math.max(b.w, b.h, best?.w ?? 0, best?.h ?? 0, 1);
    if (!best || f > bestF + tie || (Math.abs(f - bestF) <= tie && b.page < best.page)) { best = b; bestF = f; }
  }
  return best ? best.page : centrePage(l, y0, x0, pane);
}

/** The page covering the pane's centre, or the nearest box when the centre is in a gap or margin. */
export function centrePage(l: Layout, scrollTop: number, scrollLeft: number, pane: Size): number {
  if (l.boxes.length === 0) return 1;
  const cx = finite(scrollLeft, 0) + finite(pane.w, 0) / 2;
  const cy = finite(scrollTop, 0) + finite(pane.h, 0) / 2;
  let best = l.boxes[0];
  let bestD = Infinity;
  for (const b of l.boxes) {
    const dx = Math.max(b.x - cx, 0, cx - (b.x + b.w));
    const dy = Math.max(b.y - cy, 0, cy - (b.y + b.h));
    const d = dx * dx + dy * dy;
    if (d < bestD) { best = b; bestD = d; }
  }
  return best.page;
}

/** Pages whose box lies within one pane of the visible area (`top`/`left` in layout coordinates), in layout order. */
export function nearPages(l: Layout, top: number, left: number, pane: Size): number[] {
  const y0 = top - pane.h, y1 = top + 2 * pane.h, x0 = left - pane.w, x1 = left + 2 * pane.w;
  return l.boxes.filter((b) => b.y < y1 && b.y + b.h > y0 && b.x < x1 && b.x + b.w > x0).map((b) => b.page);
}

/**
 * What a scroll position shows, in page numbers alone: the pages near the visible area (the mounted ones) and the page
 * nearest the pane centre (where drawing starts). A position means something only on the layout it was measured on;
 * page numbers mean the same on every layout of the document, so a relayout that keeps the reader's place keeps these.
 */
export interface Shown { near: readonly number[]; centre: number }

export function shownAt(l: Layout, top: number, left: number, pane: Size): Shown {
  return { near: nearPages(l, top, left, pane), centre: centrePage(l, top, left, pane) };
}

export function sameShown(a: Shown, b: Shown): boolean {
  return a.centre === b.centre && a.near.length === b.near.length && a.near.every((p, i) => p === b.near[i]);
}
