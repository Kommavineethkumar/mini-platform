// Work with a table on the page (Labs): where a column of figures stands on its page, which cell a point is in, and the page's own
// turn. Everything is a share of the page as it is meant to be seen; the page view turns the whole sheet at once. Pure.
import type { TableBox } from "../labs/tables";
import type { NumberColumn } from "./columns";

/** One row of a column: its band runs halfway to its neighbours, so the bands of rows next to each other meet. */
export interface Band { row: number; top: number; bottom: number }
export interface ColumnPlace { x0: number; x1: number; bands: Band[]; /** Where its last figure ends. */ under: number; /** How tall its figures are set. */ tall: number; cell(row: number): TableBox | null }

type Spots = readonly (readonly (TableBox | null)[])[];
const middle = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;

export function placeColumn(c: NumberColumn, spots: Spots): ColumnPlace | null {
  const cell = (row: number) => spots[row]?.[c.at] ?? null, rows = c.cells.flatMap((x, r) => (x.is !== "blank" && r <= c.last && cell(r) ? [r] : []));
  const boxes = rows.map((r) => cell(r) as TableBox);
  if (!boxes.length) return null;
  const lines = spots.map((r) => { const b = r.filter((x): x is TableBox => x !== null); return b.length ? { top: Math.min(...b.map((x) => x.y)), bottom: Math.max(...b.map((x) => x.y + x.h)) } : null; });
  const bands = rows.map((row): Band => {
    const own = lines[row] as { top: number; bottom: number }, over = lines[row - 1], below = lines[row + 1], near = (own.bottom - own.top) * 0.6;
    return { row, top: over ? Math.max(own.top - near, (over.bottom + own.top) / 2) : own.top, bottom: below ? Math.min(own.bottom + near, (own.bottom + below.top) / 2) : own.bottom };
  });
  const last = cell(c.last) as TableBox | null, figures = c.cells.flatMap((x, r) => (x.is === "figure" && cell(r) ? [(cell(r) as TableBox).h] : []));
  return { x0: Math.min(...boxes.map((b) => b.x)), x1: Math.max(...boxes.map((b) => b.x + b.w)), bands, under: last ? last.y + last.h : (bands.at(-1) as Band).bottom, tall: middle(figures), cell };
}

/** Whether `x` is on the column, or within `reach` of it. */
export const across = (p: ColumnPlace, x: number, reach: number): boolean => x >= p.x0 - reach && x <= p.x1 + reach;
/** The row whose band `y` is in, or the nearest one. */
export function rowAt(p: ColumnPlace, y: number): number {
  const away = (b: Band) => Math.max(b.top - y, 0, y - b.bottom);
  return p.bands.reduce((a, b) => (away(b) < away(a) ? b : a)).row;
}
export const within = (p: ColumnPlace, x: number, y: number, reach: number): boolean =>
  across(p, x, reach) && y >= (p.bands[0] as Band).top && y <= (p.bands.at(-1) as Band).bottom;

/** Bands of rows next to each other as one, so a run of cells is one shade and one guide. */
export function runs(p: ColumnPlace, rows: ReadonlySet<number>): { top: number; bottom: number }[] {
  const out: { top: number; bottom: number }[] = [];
  let open = false;
  for (const b of p.bands) {
    const last = out.at(-1), on = rows.has(b.row);
    if (on && open && last && b.top - last.bottom < 0.5 * (b.bottom - b.top)) last.bottom = b.bottom; else if (on) out.push({ top: b.top, bottom: b.bottom });
    open = on;
  }
  return out;
}

/** A point on the page as it is drawn, turned by `turn`, back to the page as it is meant to be seen. */
export function straighten(x: number, y: number, turn: number): { x: number; y: number } {
  switch (((turn % 360) + 360) % 360) {
    case 90: return { x: y, y: 1 - x };
    case 180: return { x: 1 - x, y: 1 - y };
    case 270: return { x: 1 - y, y: x };
    default: return { x, y };
  }
}
/** The straight page laid over the turned one: its size, and the turn that brings it there (as the words layer is turned). */
export function sheetStyle(w: number, h: number, turn: number): Record<string, string> {
  const t = ((turn % 360) + 360) % 360, side = t === 90 || t === 270;
  const move: Record<number, string> = { 90: "rotate(90deg) translateY(-100%)", 180: "rotate(180deg) translate(-100%, -100%)", 270: "rotate(270deg) translateX(-100%)" };
  return { width: `${side ? h : w}px`, height: `${side ? w : h}px`, ...(move[t] ? { transform: move[t] } : {}) };
}
