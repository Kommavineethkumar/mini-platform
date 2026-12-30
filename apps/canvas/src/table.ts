// A table of the board's own: one shape of kind "table", with its cells in one field, `table`. This file is the stored form, how it
// is read, how large it is drawn, and every change as a new value of that field. Pure: no screen, no clipboard.
//
// WHAT IS STORED (and what another feature, such as a chart, may read with `tableOf` and `tableRows`):
//
//   { v: 1,
//     cols:  { "k3f9": { p: "V", w: 140, a?: "center" | "right" }, … },   a column: its place, its width, how its words stand
//     rows:  { "q81z": { p: "V", h?: 48 }, … },                           a row: its place, and the least height it was given
//     cells: { "q81z.k3f9": "Priya", … },                                  the words of a cell, by "row.column"; an empty cell is not there
//     fills: { "q81z.k3f9": "ok", … },                                     its colour, when it has one of its own
//     head?: true, side?: true }                                           the first row, the first column, are headings
//
// The table's name is the shape's `text`. Every key is written on its own because the portal merges a shape's fields one inside the
// other (collab_merge.rs): two people typing in different cells, or one typing while another adds a row, both keep their work. For
// the same reason rows and columns are in order of `p` (a fractional index, fractional.ts), not in a list, and the size of a table is
// not a thing anybody writes: it is the sum of its columns and rows (`sizedTable`), so two people cannot disagree about it. How tall a
// row is follows from its words by a width of letters that is the same on every device (`lettersWide`), never from a screen's font.
import { between, validPos } from "./fractional";
import type { BoxShape, DocOp, Fill, Shape, ShapeId } from "./model";
import { cutText, wrapLines } from "./textLayout";

export type CellAlign = "left" | "center" | "right";
interface StoredCol { p: string; w: number; a?: CellAlign }
interface StoredRow { p: string; h?: number }
export interface StoredTable {
  v: 1;
  cols: Record<string, StoredCol>;
  rows: Record<string, StoredRow>;
  cells: Record<string, string>;
  fills: Record<string, Fill>;
  head?: true;
  side?: true;
}

/** Most rows and columns, the longest cell, and the most a table takes in all: a shape is one room entry of 64 KB, history keeps 48 and a board file 32. */
export const TABLE_MAX = { rows: 200, cols: 30, cell: 2000, bytes: 30_000 } as const;
export const COL_W = 140, COL_MIN = 48, COL_WIDEST = 800;
export const ROW_H = 38, ROW_MIN = 24;
/** The room inside a cell, and the strip above the cells that holds the table's name. */
export const CELL_PAD = { x: 12, y: 9 } as const, TITLE_H = 40;
/** The line height of a cell's words, as a share of their size. */
export const CELL_LINE = 1.35;
/** What an empty new table has: a heading row and three under it. */
export const NEW_TABLE = { cols: 3, rows: 4 } as const;

// ------------------------------------------------------------------ reading

export interface TableCol { id: string; w: number; align: CellAlign }
export interface TableRow { id: string; h: number }
/** A table as it is read: its columns and rows in order, and what stands in each cell. */
export interface Table {
  raw: StoredTable;
  cols: readonly TableCol[];
  rows: readonly TableRow[];
  /** The first row is headings; the first column is. */
  head: boolean;
  side: boolean;
}

const KEY = /^[a-z0-9]{1,12}$/;
const FILLED: ReadonlySet<string> = new Set(["neutral", "accent", "ok", "progress", "danger", "private"]);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
export const cellKey = (row: string, col: string): string => `${row}.${col}`;

const known = new WeakMap<object, Table | null>();
/** A stored table, or null for anything that is not one. A row, column or cell that does not read is left out, and the rest stands. */
export function parseTable(v: unknown): Table | null {
  if (!obj(v) || v.v !== 1 || !obj(v.cols) || !obj(v.rows)) return null;
  const had = known.get(v);
  if (had !== undefined) return had;
  const placed = <T,>(from: Record<string, unknown>, most: number, one: (id: string, x: Record<string, unknown>) => T): T[] =>
    Object.entries(from).flatMap(([id, x]) => (KEY.test(id) && obj(x) && validPos(x.p) ? [{ id, p: x.p, x }] : []))
      .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : a.id < b.id ? -1 : 1)).slice(0, most).map(({ id, x }) => one(id, x));
  const cols = placed(v.cols, TABLE_MAX.cols, (id, x): TableCol => ({ id, w: num(x.w) ? clamp(x.w, COL_MIN, COL_WIDEST) : COL_W, align: x.a === "center" || x.a === "right" ? x.a : "left" }));
  const rows = placed(v.rows, TABLE_MAX.rows, (id, x): TableRow => ({ id, h: num(x.h) ? clamp(x.h, ROW_MIN, 2000) : ROW_H }));
  const raw = { ...v, cells: obj(v.cells) ? v.cells : {}, fills: obj(v.fills) ? v.fills : {} } as unknown as StoredTable;
  const t: Table | null = cols.length && rows.length ? { raw, cols, rows, head: v.head === true, side: v.side === true } : null;
  known.set(v, t);
  return t;
}
/** The table a shape is, or null. */
export const tableOf = (s: { kind: string; table?: unknown } | undefined): Table | null => (s?.kind === "table" ? parseTable(s.table) : null);

/** The words of a cell; none reads as "". */
export const cellText = (t: Table, row: string, col: string): string => { const v = t.raw.cells[cellKey(row, col)]; return typeof v === "string" ? v : ""; };
/** A cell's own colour, or null. */
export const cellFill = (t: Table, row: string, col: string): Fill | null => { const v = t.raw.fills[cellKey(row, col)]; return typeof v === "string" && FILLED.has(v) ? v : null; };
/** The words as plain rows, top to bottom: what a chart or a copy reads. */
export const tableRows = (t: Table): string[][] => t.rows.map((r) => t.cols.map((c) => cellText(t, r.id, c.id)));

// ------------------------------------------------------------------ how large it is

/** The size of a table's words: a little smaller than a shape's, and larger or smaller with the shape's own text size. */
export const tablePx = (s: { textSize?: unknown }): number => (s.textSize === "large" ? 20 : s.textSize === "small" ? 12 : 14);

const NARROW = /[iIl|!.,:;'`ıíìïjf()[\]{}tr\- ]/, WIDE = /[mwMW@%&—…]/, CAPITAL = /[A-ZÀ-ÞΑ-ΩА-Я0-9#$€£₹+=<>_?~^*]/, MARK = /\p{Mn}/u, FULL = /[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\u{1f000}-\u{3ffff}]/u;
const EM = new Map<string, number>();
const em = (ch: string): number => {
  let w = EM.get(ch);
  if (w === undefined) {
    w = MARK.test(ch) ? 0 : FULL.test(ch) ? 1.02 : NARROW.test(ch) ? 0.36 : WIDE.test(ch) ? 0.92 : CAPITAL.test(ch) ? 0.68 : ch < "\u0250" ? 0.57 : 0.72;
    if (EM.size < 4000) EM.set(ch, w);
  }
  return w;
};
/** About how wide a piece of text is at `px`, the same on every device and a little generous, so words wrapped by it always fit. */
export function lettersWide(text: string, px: number, bold = false): number {
  let sum = 0;
  for (const ch of text) sum += em(ch);
  return sum * px * (bold ? 1.05 : 1);
}

export interface TableLayout {
  /** Where each column and row starts, and at the end where the last one stops: one more than there are. In the shape's own box. */
  xs: readonly number[];
  ys: readonly number[];
  /** The strip for the name is this tall; 0 without one. */
  top: number;
  w: number;
  h: number;
  px: number;
  /** The lines of a cell's words, by row and column index. */
  lines(r: number, c: number): readonly string[];
}
const laid = new WeakMap<Table, Map<string, TableLayout>>();
/** Where everything in a table stands. */
export function layoutTable(t: Table, px: number, named: boolean): TableLayout {
  const key = `${px}${named ? "n" : ""}`, mine = laid.get(t) ?? new Map<string, TableLayout>();
  const had = mine.get(key);
  if (had) return had;
  const wrapped = t.rows.map((r, ri) => t.cols.map((c, ci) => {
    const text = cellText(t, r.id, c.id), room = c.w - CELL_PAD.x * 2, bold = (t.head && ri === 0) || (t.side && ci === 0);
    return text ? wrapLines(text, room, (x) => lettersWide(x, px, bold), room) : [];
  }));
  const xs = [0], top = named ? TITLE_H : 0, ys = [top];
  for (const c of t.cols) xs.push(xs[xs.length - 1]! + c.w);
  t.rows.forEach((r, i) => {
    const most = Math.max(1, ...wrapped[i]!.map((l) => l.length));
    ys.push(ys[ys.length - 1]! + Math.max(r.h, Math.ceil(most * px * CELL_LINE + CELL_PAD.y * 2)));
  });
  const out: TableLayout = { xs, ys, top, w: xs[xs.length - 1]!, h: ys[ys.length - 1]!, px, lines: (r, c) => wrapped[r]?.[c] ?? [] };
  mine.set(key, out); laid.set(t, mine);
  return out;
}
export const layoutOf = (s: BoxShape, t: Table): TableLayout => layoutTable(t, tablePx(s), !!s.text?.trim());

/** A table with the size its columns and rows give it; any other shape as it is. Everything the board holds has been through this. */
export function sizedTable<S extends Shape>(s: S): S {
  const t = s.kind === "table" ? tableOf(s as unknown as BoxShape) : null;
  if (!t) return s;
  const box = s as unknown as BoxShape, { w, h } = layoutOf(box, t);
  return box.w === w && box.h === h ? s : { ...s, w, h };
}

/** The cell at a point of the shape's own box: the nearest one, so a point just outside still finds a cell. Null in the name's strip. */
export function cellAt(l: TableLayout, x: number, y: number): { r: number; c: number } | null {
  if (y < l.top) return null;
  const at = (edges: readonly number[], v: number) => { let i = 0; while (i < edges.length - 2 && v >= edges[i + 1]!) i++; return i; };
  return { r: at(l.ys, y), c: at(l.xs, x) };
}

// ------------------------------------------------------------------ making one

/** A new key, not one of `taken`: short, as it is written with every cell, and random, as two people add rows at once. */
export function newKey(taken: { has(k: string): boolean }): string {
  for (;;) {
    const k = Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, "0");
    if (!taken.has(k)) return k;
  }
}
const keys = (n: number, had: Iterable<string> = []): string[] => {
  const taken = new Set(had), out: string[] = [];
  for (let i = 0; i < n; i++) { const k = newKey(taken); taken.add(k); out.push(k); }
  return out;
};
/** `n` places between two others, in order. */
const places = (n: number, after: string | null, before: string | null): string[] => {
  const out: string[] = [];
  let last = after;
  for (let i = 0; i < n; i++) { last = between(last, before); out.push(last); }
  return out;
};

// Digits of any script, a money sign on either side or the short name of a currency before it, and the long minus that sheets type.
const NUMBER = /^[-+(\u2212]?\s*(?:\p{Sc}|(?:Rs\.?|INR|USD|EUR|GBP|CHF|JPY|CNY|AUD|CAD|SGD|AED)(?=[\s\d]))?\s*[-+\u2212]?\p{Nd}[\p{Nd}\s.,'\u2019]*\s*(?:%|\p{Sc}|[a-zA-Z]{1,3})?\)?$/iu;
/** Whether a cell reads as a number: with a currency, a percent or a short unit too. */
export const isNumber = (s: string): boolean => NUMBER.test(s.trim());

/** A table of these rows (short ones are filled up). A column of numbers stands to the right; a wider one is as wide as its words, within reason. */
export function makeTable(rows: readonly (readonly string[])[], o: { head: boolean; width?: number | undefined; height?: number | undefined; fit?: boolean }): StoredTable {
  const across = clamp(Math.max(1, ...rows.map((r) => r.length)), 1, TABLE_MAX.cols), down = rows.slice(0, TABLE_MAX.rows);
  const cs = keys(across), rs = keys(down.length), cp = places(across, null, null), rp = places(down.length, null, null);
  const t: StoredTable = { v: 1, cols: {}, rows: {}, cells: {}, fills: {}, ...(o.head ? { head: true } : {}) };
  cs.forEach((c, i) => {
    const words = down.map((r) => r[i] ?? ""), body = (o.head ? words.slice(1) : words).filter((x) => x.trim());
    const wide = o.fit ? clamp(Math.ceil(Math.max(0, ...words.flatMap((x, r) => x.split("\n").map((l) => lettersWide(l, 14, o.head && r === 0)))) + CELL_PAD.x * 2 + 4), 72, 280) : o.width ?? COL_W;
    t.cols[c] = { p: cp[i]!, w: Math.round(wide), ...(body.length && body.every(isNumber) ? { a: "right" as const } : {}) };
  });
  rs.forEach((r, i) => {
    t.rows[r] = { p: rp[i]!, ...(o.height && o.height > ROW_H ? { h: Math.round(o.height) } : {}) };
    cs.forEach((c, j) => { const x = tidyCell(down[i]?.[j] ?? ""); if (x) t.cells[cellKey(r, c)] = x; });
  });
  return t;
}
/** An empty table for a box drawn this large: as many cells as fit in it, sharing it evenly. */
export function drawnTable(w: number, h: number): StoredTable {
  const cols = clamp(Math.round(w / COL_W), 1, 12), rows = clamp(Math.round(h / ROW_H), 1, 40);
  return makeTable(Array.from({ length: rows }, () => Array.from({ length: cols }, () => "")), { head: rows > 1, width: clamp(w / cols, COL_MIN, COL_WIDEST), height: h / rows });
}

/** A cell's words as they are kept: no control characters, no space at the end, never too long. */
export const tidyCell = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  cutText(s.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trimEnd(), TABLE_MAX.cell);

/** How much room a table takes when it is written, and whether that is more than one may. */
export const tableBytes = (t: StoredTable): number => new TextEncoder().encode(JSON.stringify(t)).length;
export const tooLarge = (t: StoredTable): boolean => tableBytes(t) > TABLE_MAX.bytes;
export const TABLE_FULL = `A table holds up to ${TABLE_MAX.rows} rows and ${TABLE_MAX.cols} columns, and about 30,000 characters. Start another table for more.`;

// ------------------------------------------------------------------ changing one: each gives a new stored table

/** Cells from (r0, c0) to (r1, c1), both in it. */
export interface CellRange { r0: number; c0: number; r1: number; c1: number }
export const rangeOf = (a: { r: number; c: number }, b: { r: number; c: number }): CellRange => ({ r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) });
const eachCell = (t: Table, g: CellRange, f: (key: string, r: number, c: number) => void): void => {
  for (let r = g.r0; r <= g.r1; r++) for (let c = g.c0; c <= g.c1; c++) { const row = t.rows[r], col = t.cols[c]; if (row && col) f(cellKey(row.id, col.id), r, c); }
};

/** Words in cells; "" empties one. */
export function withCells(t: Table, set: Iterable<readonly [key: string, text: string]>): StoredTable {
  const cells = { ...t.raw.cells };
  for (const [k, text] of set) { const x = tidyCell(text); if (x) cells[k] = x; else delete cells[k]; }
  return { ...t.raw, cells };
}
/** The cells of a range emptied. Their colours stay. */
export function cleared(t: Table, g: CellRange): StoredTable {
  const set: [string, string][] = [];
  eachCell(t, g, (k) => set.push([k, ""]));
  return withCells(t, set);
}
export function withFill(t: Table, g: CellRange, fill: Fill | null): StoredTable {
  const fills = { ...t.raw.fills };
  eachCell(t, g, (k) => { if (fill && fill !== "none") fills[k] = fill; else delete fills[k]; });
  return { ...t.raw, fills };
}
/** The colour all cells of a range have: null for none, undefined when they differ. */
export function fillNow(t: Table, g: CellRange): Fill | null | undefined {
  const seen = new Set<Fill | null>();
  eachCell(t, g, (_, r, c) => { seen.add(cellFill(t, t.rows[r]!.id, t.cols[c]!.id)); });
  return seen.size === 1 ? [...seen][0] : undefined;
}
export function withAlign(t: Table, g: CellRange, align: CellAlign): StoredTable {
  const cols = { ...t.raw.cols };
  for (let c = g.c0; c <= g.c1; c++) { const id = t.cols[c]?.id, was = id && cols[id]; if (id && was) { const { a: _, ...rest } = was; cols[id] = align === "left" ? rest : { ...rest, a: align }; } }
  return { ...t.raw, cols };
}
export const alignNow = (t: Table, g: CellRange): CellAlign | null => { const seen = new Set(t.cols.slice(g.c0, g.c1 + 1).map((c) => c.align)); return seen.size === 1 ? [...seen][0]! : null; };
/** The first row, or the first column, made headings or plain again. */
export function withHeading(t: Table, which: "head" | "side", on: boolean): StoredTable {
  const { [which]: _, ...rest } = t.raw;
  return on ? { ...rest, [which]: true } as StoredTable : rest as StoredTable;
}

export type Axis = "rows" | "cols";
const listOf = (t: Table, axis: Axis): readonly { id: string }[] => t[axis];
const placeAt = (t: Table, axis: Axis, i: number): string | null => { const id = listOf(t, axis)[i]?.id; return id === undefined ? null : t.raw[axis][id]?.p ?? null; };
/** `n` places before the one at `at`. Two people can add a row at the same place, and the two then share one: what is put between them goes after both. */
function placesAt(t: Table, axis: Axis, at: number, n: number): string[] {
  const after = placeAt(t, axis, at - 1);
  let i = at, before = placeAt(t, axis, i);
  while (after !== null && before !== null && before <= after) before = placeAt(t, axis, ++i);
  return places(n, after, before);
}
/** Whether `n` more rows or columns still fit. */
export const roomFor = (t: Table, axis: Axis, n = 1): boolean => t[axis].length + n <= TABLE_MAX[axis];

/** `n` empty rows or columns put before place `at`. A row takes the colours, and a column the width, of the one beside it. */
export function inserted(t: Table, axis: Axis, at: number, n = 1): { table: StoredTable; ids: string[] } {
  const ids = keys(n, Object.keys(t.raw[axis])), ps = placesAt(t, axis, at, n);
  // The one it was asked for from: the row above, or for the very first the one it pushes down.
  const like = listOf(t, axis)[at > 0 ? at - 1 : 0]?.id, was = like === undefined ? undefined : t.raw[axis][like];
  const next = { ...t.raw[axis] } as Record<string, StoredRow & StoredCol>, fills = { ...t.raw.fills };
  ids.forEach((id, i) => { next[id] = { ...(axis === "cols" ? { w: COL_W, ...was } : {}), p: ps[i]! } as StoredRow & StoredCol; });
  if (axis === "rows" && like !== undefined && at !== 1 && at !== 0) for (const c of t.cols) { const f = t.raw.fills[cellKey(like, c.id)]; if (f) for (const id of ids) fills[cellKey(id, c.id)] = f; }
  return { table: { ...t.raw, [axis]: next, fills }, ids };
}

/** Rows or columns `from` to `to` taken off, with what they held; at least one always stays, so taking all of them does nothing. */
export function removed(t: Table, axis: Axis, from: number, to: number): StoredTable | null {
  const gone = new Set(listOf(t, axis).slice(from, to + 1).map((x) => x.id));
  if (!gone.size || gone.size >= t[axis].length) return null;
  const part = axis === "rows" ? 0 : 1, stays = ([k]: [string, unknown]) => !gone.has(k.split(".")[part] ?? "");
  return {
    ...t.raw, [axis]: Object.fromEntries(Object.entries(t.raw[axis]).filter(([id]) => !gone.has(id))),
    cells: Object.fromEntries(Object.entries(t.raw.cells).filter(stays)), fills: Object.fromEntries(Object.entries(t.raw.fills).filter(stays)),
  };
}

/** Rows or columns `from` to `to` put before the one at `at` (a place in the table as it is now). Null when they are there already. */
export function moved(t: Table, axis: Axis, from: number, to: number, at: number): StoredTable | null {
  if (at >= from && at <= to + 1) return null;
  const list = listOf(t, axis), hand = list.slice(from, to + 1);
  if (!hand.length || at < 0 || at > list.length) return null;
  const ps = placesAt(t, axis, at, hand.length), next = { ...t.raw[axis] } as Record<string, StoredCol>;
  hand.forEach((x, i) => { next[x.id] = { ...next[x.id]!, p: ps[i]! }; });
  return { ...t.raw, [axis]: next };
}

/** Columns made `w` wide, or rows at least `h` tall. */
export function withSize(t: Table, axis: Axis, ids: readonly string[], size: number): StoredTable {
  const next = { ...t.raw[axis] } as unknown as Record<string, Record<string, unknown>>, v = Math.round(axis === "cols" ? clamp(size, COL_MIN, COL_WIDEST) : clamp(size, ROW_MIN, 2000));
  for (const id of ids) if (next[id]) next[id] = { ...next[id], [axis === "cols" ? "w" : "h"]: v };
  return { ...t.raw, [axis]: next } as unknown as StoredTable;
}
/** How wide a column has to be for its longest line, within reason. */
export function fitWidth(t: Table, c: number, px: number): number {
  const col = t.cols[c];
  if (!col) return COL_W;
  const most = Math.max(0, ...t.rows.flatMap((r, ri) => cellText(t, r.id, col.id).split("\n").map((l) => lettersWide(l, px, (t.head && ri === 0) || (t.side && c === 0)))));
  return clamp(Math.ceil(most + CELL_PAD.x * 2 + 2), COL_MIN, 480);
}

/** The table drawn out to `w` by `h`: its columns and rows keep their share. Words are never cut, so it may stay taller than asked. */
export function stretched(s: BoxShape, t: Table, to: { w?: number | undefined; h?: number | undefined }): StoredTable {
  const l = layoutOf(s, t);
  let cols = t.raw.cols, rows = t.raw.rows;
  if (to.w !== undefined && Math.abs(to.w - l.w) >= 0.5) {
    const k = to.w / l.w;
    cols = { ...cols };
    // Whole units, with what rounding leaves carried on, so the sum is what was asked for.
    let owed = 0;
    for (const c of t.cols) { const want = c.w * k + owed, w = clamp(Math.round(want), COL_MIN, COL_WIDEST); owed = w === Math.round(want) ? want - w : 0; cols[c.id] = { ...cols[c.id]!, w }; }
  }
  if (to.h !== undefined && Math.abs(to.h - l.h) >= 0.5) {
    const k = Math.max(0, to.h - l.top) / (l.h - l.top);
    rows = { ...rows };
    let owed = 0;
    t.rows.forEach((r, i) => { const want = (l.ys[i + 1]! - l.ys[i]!) * k + owed, h = clamp(Math.round(want), ROW_MIN, 2000); owed = h === Math.round(want) ? want - h : 0; rows[r.id] = { ...rows[r.id]!, h }; });
  }
  return cols === t.raw.cols && rows === t.raw.rows ? t.raw : { ...t.raw, cols, rows };
}

/** The same for a list of edits: a size asked of a table becomes the size of its columns and rows, and one pulled from its left or its top keeps its other side where it is. */
export function stretchedOps(doc: ReadonlyMap<string, Shape>, ops: DocOp[]): DocOp[] {
  if (!ops.some((o) => o.op === "update" && ("w" in o.patch || "h" in o.patch) && doc.get(o.id)?.kind === "table")) return ops;
  return ops.map((o): DocOp => {
    const s = o.op === "update" ? doc.get(o.id) as BoxShape | undefined : undefined, t = tableOf(s);
    if (o.op !== "update" || !s || !t) return o;
    const { w, h, ...rest } = o.patch as Partial<BoxShape>;
    if (w === undefined && h === undefined) return o;
    const table = stretched(s, rest.table !== undefined ? parseTable(rest.table) ?? t : t, { w, h }), is = sizedTable({ ...s, table });
    const x = rest.x !== undefined && w !== undefined && rest.x !== s.x && Math.abs(rest.x + w - (s.x + s.w)) < 1.5 ? Math.round(rest.x + w - is.w) : rest.x;
    const y = rest.y !== undefined && h !== undefined && rest.y !== s.y && Math.abs(rest.y + h - (s.y + s.h)) < 1.5 ? Math.round(rest.y + h - is.h) : rest.y;
    return { ...o, patch: { ...rest, ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }), table } as Partial<Shape> };
  });
}

/** A shape at the box a hand is pulling it to: a table with its columns and rows as they will be once it is let go, any other as asked. */
export function pulledTo<S extends Shape>(s: S, patch: Partial<Pick<BoxShape, "x" | "y" | "w" | "h">>): S {
  const id = "a:1" as ShapeId, [op] = stretchedOps(new Map<string, Shape>([[id, s]]), [{ op: "update", id, patch: patch as Partial<Shape> }]);
  return sizedTable({ ...s, ...(op?.op === "update" ? op.patch : patch) } as S);
}

/**
 * Rows of words put down from cell (r, c): the table grows to hold them. One cell pasted on a range fills all of it. Null when the
 * table would be larger than one may be.
 */
export function pasted(t: Table, g: CellRange, words: readonly (readonly string[])[]): { table: StoredTable; range: CellRange } | null {
  const down = words.length, across = Math.max(0, ...words.map((r) => r.length));
  if (!down || !across) return null;
  if (down === 1 && across === 1) {
    const set: [string, string][] = [];
    eachCell(t, g, (k) => set.push([k, words[0]![0]!]));
    const table = withCells(t, set);
    return tooLarge(table) ? null : { table, range: g };
  }
  let now = t;
  for (const [axis, need] of [["rows", g.r0 + down], ["cols", g.c0 + across]] as const) {
    const more = need - now[axis].length;
    if (more <= 0) continue;
    if (!roomFor(now, axis, more)) return null;
    now = parseTable(inserted(now, axis, now[axis].length, more).table) ?? now;
  }
  const range = { r0: g.r0, c0: g.c0, r1: g.r0 + down - 1, c1: g.c0 + across - 1 }, set: [string, string][] = [];
  eachCell(now, range, (k, r, c) => set.push([k, words[r - g.r0]?.[c - g.c0] ?? ""]));
  const table = withCells(now, set);
  return tooLarge(table) ? null : { table, range };
}

// ------------------------------------------------------------------ undo beside a teammate

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!obj(a) || !obj(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
};
/**
 * `mine` with what others changed since `base` kept, field by field as the portal merges a shape; null where both changed the same
 * thing. An Undo in a table goes through this (edits.ts), so it takes back my cell and leaves the ones a teammate has typed in since.
 */
export function mergeTables(base: unknown, mine: unknown, theirs: unknown): unknown | null {
  if (same(mine, theirs) || same(base, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (!obj(base) || !obj(mine) || !obj(theirs)) return null;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base[k], m = mine[k], t = theirs[k];
    const v = same(m, t) || same(b, t) ? m : same(b, m) ? t : obj(b) && obj(m) && obj(t) ? mergeTables(b, m, t) : null;
    if (v === null) return null;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ------------------------------------------------------------------ words in and out

const inRange = (t: Table, g?: CellRange): string[][] => { const rows = tableRows(t); return g ? rows.slice(g.r0, g.r1 + 1).map((r) => r.slice(g.c0, g.c1 + 1)) : rows; };
const quoted = (s: string): string => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** Cells as a spreadsheet takes them: a tab between columns, a line for each row. */
export const cellsText = (rows: readonly (readonly string[])[]): string => rows.map((r) => r.map(quoted).join("\t")).join("\n");
export const tableText = (t: Table, g?: CellRange): string => cellsText(inRange(t, g));
const html = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");
/** The same for a document or a mail: a plain table with its headings. */
export function tableHtml(t: Table, g?: CellRange): string {
  const rows = inRange(t, g), headed = t.head && (g?.r0 ?? 0) === 0, sided = t.side && (g?.c0 ?? 0) === 0;
  return `<table>${rows.map((r, i) => `<tr>${r.map((x, j) => { const tag = (headed && i === 0) || (sided && j === 0) ? "th" : "td"; return `<${tag}>${html(x)}</${tag}>`; }).join("")}</tr>`).join("")}</table>`;
}
/** The same as Markdown, for a note or the Agent. */
export function tableMarkdown(t: Table): string {
  const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n+/g, " ").trim() || " ";
  const rows = tableRows(t).map((r) => r.map(cell)), across = t.cols.length;
  const head = t.head ? rows[0]! : Array.from({ length: across }, () => " "), body = t.head ? rows.slice(1) : rows;
  const line = (r: readonly string[]) => `| ${r.join(" | ")} |`;
  return [line(head), line(t.cols.map((c) => (c.align === "right" ? "---:" : c.align === "center" ? ":---:" : "---"))), ...body.map(line)].join("\n");
}
/** Every word of the table, its name first, a line for each cell: what finding on the board looks through. */
export function wordsIn(s: { kind: string; text?: unknown; table?: unknown }): string | undefined {
  const text = typeof s.text === "string" ? s.text : undefined, t = tableOf(s);
  if (!t) return text;
  return [text ?? "", ...tableRows(t).flat()].filter((x) => x.trim()).join("\n") || undefined;
}
/** The table on one line for each row, for a reader of plain words. */
export const tableLines = (t: Table): string[] => tableRows(t).filter((r) => r.some((x) => x.trim())).map((r) => r.map((x) => x.replace(/\s*\n\s*/g, " ").trim()).join(" | "));

/** Cells copied from a spreadsheet: rows of tab-separated cells, a cell with a tab, a line break or a quote in it in quotes. */
export function readCells(text: string): string[][] {
  const src = text.replace(/\r\n?/g, "\n"), rows: string[][] = [[]];
  let cell = "", i = 0;
  const end = () => { rows[rows.length - 1]!.push(cell); cell = ""; };
  while (i < src.length) {
    const ch = src[i]!;
    // A quote opens a quoted cell only at its start, and only where it closes before the next cell or line begins.
    if (ch === '"' && !cell) {
      const m = /^"((?:[^"]|"")*)"(?=\t|\n|$)/.exec(src.slice(i));
      if (m) { cell = m[1]!.replace(/""/g, '"'); i += m[0].length; if (i >= src.length) break; if (src[i] === "\t") { end(); i++; } else if (src[i] === "\n") { end(); rows.push([]); i++; } continue; }
    }
    if (ch === "\t") end();
    else if (ch === "\n") { end(); rows.push([]); }
    else cell += ch;
    i++;
  }
  end();
  // A spreadsheet ends its last row with a line break.
  const last = rows[rows.length - 1]!;
  if (rows.length > 1 && last.length === 1 && !last[0]) rows.pop();
  return rows;
}

const RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const pipes = (line: string): string[] => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((x) => x.replace(/\\([\\|])/g, "$1").trim());
/** A Markdown table, or null: a row of names, a row of dashes, the rest. */
export function readMarkdown(text: string): string[][] | null {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2 || !lines[0]!.includes("|") || !RULE.test(lines[1]!) || !lines[1]!.includes("|") || !lines.every((l) => l.includes("|"))) return null;
  return [lines[0]!, ...lines.slice(2)].map(pipes);
}

/** Words that are plainly a table: Markdown, or rows with the same number of tabs in each. Null for anything else, so an outline or code stays what it is. */
export function readsAsTable(text: string): string[][] | null {
  if (!text.trim()) return null;
  const md = readMarkdown(text);
  if (md) return md;
  if (!text.includes("\t")) return null;
  const rows = readCells(text), across = rows[0]?.length ?? 0;
  if (rows.length < 2 || across < 2 || rows.some((r) => r.length !== across)) return null;
  // Lines that all begin with a tab are indented words, not a table with an empty first column.
  return rows.every((r) => !r[0]) ? null : rows;
}
/** Whether the first of these rows reads as headings: every cell has words, none is a number, and the rows under it are not all like that in every way. */
export function readsAsHead(rows: readonly (readonly string[])[]): boolean {
  const [first, ...rest] = rows;
  return !!first && rest.length > 0 && first.every((x) => x.trim() && !isNumber(x) && x.length <= 60 && !x.includes("\n"));
}

/** "3 columns, 4 rows". */
export const tableWords = (t: Pick<Table, "cols" | "rows">): string => `${t.cols.length} ${t.cols.length === 1 ? "column" : "columns"}, ${t.rows.length} ${t.rows.length === 1 ? "row" : "rows"}`;
