// Grid math: pure functions, no DOM. The Dashboard places every card with a transform computed here, so moving or
// resizing a widget animates `transform` (and the card's size) instead of making the browser re-flow a CSS grid.
import type { Size } from "./types";
import { SIZES } from "./types";

export type Cols = 1 | 2 | 4;
/** Cells (columns × rows) per size: s 1×1, m 2×1, l 2×2, xl 4×2 (CONTRACT § 3.7). */
export const SIZE_CELLS: Record<Size, [number, number]> = { s: [1, 1], m: [2, 1], l: [2, 2], xl: [4, 2] };

/** 4 columns when there is room for four 170 px cards, then 2, then 1. */
export function columnsFor(width: number): Cols {
  if (width >= 720) return 4;
  if (width >= 420) return 2;
  return 1;
}

/** Cells a size covers in a grid that is `cols` wide: wider widgets shrink to the grid, never overflow it. `low`: what it shows is
 *  one line across a full row (the Greeting), so extra large takes a single row, and a narrow grid does not open on empty space. `rest`: it has
 *  nothing to show but one line saying so, at any size: one row until there is something. */
export function cellsFor(size: Size, cols: Cols, low = false, rest = false): { w: number; h: number } {
  const [w, h] = SIZE_CELLS[size];
  return { w: Math.min(w, cols), h: rest || (low && size === "xl") ? 1 : h };
}

export interface Placed { id: string; col: number; row: number; w: number; h: number }
export interface PackResult { placed: Placed[]; rows: number }

/** Dense, order-preserving packing: each widget takes the earliest free spot that fits it (row by row, left to right). */
export function pack(items: { id: string; size: Size; low?: boolean; rest?: boolean }[], cols: Cols): PackResult {
  const taken: boolean[][] = [];
  const free = (r: number, c: number, w: number, h: number) => {
    if (c + w > cols) return false;
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (taken[y]?.[x]) return false;
    return true;
  };
  const placed: Placed[] = [];
  let rows = 0;
  for (const it of items) {
    const { w, h } = cellsFor(it.size, cols, it.low, it.rest);
    let r = 0, c = 0;
    search: for (r = 0; ; r++) for (c = 0; c < cols; c++) if (free(r, c, w, h)) break search;
    for (let y = r; y < r + h; y++) { taken[y] ??= []; for (let x = c; x < c + w; x++) taken[y][x] = true; }
    placed.push({ id: it.id, col: c, row: r, w, h });
    rows = Math.max(rows, r + h);
  }
  return { placed, rows };
}

/** The first `band` widgets packed by themselves, and the rest under them from row `from`. */
export function packBand(items: Parameters<typeof pack>[0], cols: Cols, band: number): PackResult & { from: number } {
  const top = pack(items.slice(0, band), cols), under = pack(items.slice(band), cols), from = under.rows ? top.rows : 0;
  return { placed: [...top.placed, ...under.placed.map((p) => ({ ...p, row: p.row + top.rows }))], rows: top.rows + under.rows, from };
}

export interface Metrics { width: number; cols: Cols; gap: number; rowH: number }
export interface Rect { x: number; y: number; w: number; h: number }

export function cellWidth(m: Metrics): number { return Math.max(40, (m.width - m.gap * (m.cols - 1)) / m.cols); }

export function rectOf(p: Placed, m: Metrics): Rect {
  const cw = cellWidth(m);
  return { x: p.col * (cw + m.gap), y: p.row * (m.rowH + m.gap), w: p.w * cw + (p.w - 1) * m.gap, h: p.h * m.rowH + (p.h - 1) * m.gap };
}

export function totalHeight(rows: number, m: Metrics): number { return rows === 0 ? 0 : rows * m.rowH + (rows - 1) * m.gap; }

/** Which widget the point is over, or the nearest one by centre. -1 when there are none. */
export function indexAtPoint(rects: Rect[], x: number, y: number): number {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return i;
    const dx = x - (r.x + r.w / 2), dy = y - (r.y + r.h / 2);
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Move one element of a list to a new index (returns a new array; the same one when nothing changes). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const t = Math.max(0, Math.min(list.length - 1, to));
  if (t === from) return list;
  const out = list.slice();
  const [it] = out.splice(from, 1);
  out.splice(t, 0, it);
  return out;
}

export type Dir = "left" | "right" | "up" | "down";

/** Arrow key → new index. Left/right step through the order; up/down jump to the widget above or below in the layout. */
export function keyboardTarget(rects: Rect[], index: number, dir: Dir, gap = 14): number {
  const n = rects.length;
  if (index < 0 || index >= n) return index;
  if (dir === "left") return Math.max(0, index - 1);
  if (dir === "right") return Math.min(n - 1, index + 1);
  const r = rects[index];
  const px = r.x + Math.min(r.w / 2, 40);
  const py = dir === "up" ? r.y - gap - 1 : r.y + r.h + gap + 1;
  if (py < 0) return index;
  let hit = -1;
  for (let i = 0; i < n; i++) {
    if (i === index) continue;
    const o = rects[i];
    if (px >= o.x && px <= o.x + o.w && py >= o.y && py <= o.y + o.h) { hit = i; break; }
  }
  return hit < 0 ? index : hit;
}

/** Next larger / smaller allowed size (stays put at the ends). A size that is not allowed steps to its nearest allowed neighbour. */
export function stepSize(size: Size, delta: 1 | -1, allowed: Size[] = SIZES): Size {
  const order = SIZES.filter((s) => allowed.includes(s));
  if (!order.length) return size;
  const rank = SIZES.indexOf(size);
  if (delta === 1) return order.find((s) => SIZES.indexOf(s) > rank) ?? order[order.length - 1];
  return [...order].reverse().find((s) => SIZES.indexOf(s) < rank) ?? order[0];
}

/** The allowed size whose cell box is closest to a dragged corner, in cells (wCells × hCells may be fractional). */
export function sizeForCells(wCells: number, hCells: number, allowed: Size[], cols: Cols): Size {
  const options = SIZES.filter((s) => allowed.includes(s));
  if (!options.length) return "m";
  let best = options[0], bestD = Infinity;
  for (const s of options) {
    const c = cellsFor(s, cols);
    const d = (c.w - wCells) ** 2 + (c.h - hCells) ** 2;
    if (d < bestD - 1e-9) { bestD = d; best = s; }
  }
  return best;
}

/** Hold the dragged widget's place: where the others would be if it were dropped at `to`. */
export function previewOrder(ids: string[], dragged: string, to: number): string[] {
  return moveItem(ids, ids.indexOf(dragged), to);
}

export interface Cell { col: number; row: number }

/**
 * Where in the order a new widget of `size` must go so that `pack` puts it on `cell` (0-based column and row of a grid `cols` wide).
 * The dropped widget takes the spot; whatever was there flows on after it (the same dense, order-preserving packing as everywhere else).
 * When the packing cannot put it exactly there (a hole it would never leave, a cell past the end, a column the widget does not fit in)
 * it is the index whose result is nearest; ties go to the earlier index. `cell` is clamped into the grid. An empty list gives 0.
 */
export function insertIndexForCell(items: { id: string; size: Size; low?: boolean }[], size: Size, cell: Cell, cols: Cols): number {
  const want = { col: Math.max(0, Math.min(cols - 1, Math.trunc(Number.isFinite(cell.col) ? cell.col : 0))), row: Math.max(0, Math.trunc(Number.isFinite(cell.row) ? cell.row : 0)) };
  const probe = "\u0000new";
  let best = items.length, bestD = Infinity;
  for (let i = 0; i <= items.length; i++) {
    const at = pack([...items.slice(0, i), { id: probe, size }, ...items.slice(i)], cols).placed.find((p) => p.id === probe)!;
    const d = (at.row - want.row) ** 2 * 2 + (at.col - want.col) ** 2;   // a row off counts more than a column off: the eye reads rows first
    if (d < bestD) { bestD = d; best = i; }
    if (d === 0) break;
  }
  return best;
}
