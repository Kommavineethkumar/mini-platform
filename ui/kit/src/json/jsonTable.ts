// A list of like objects as a table (no view): which lists read well as one, the columns, a row's cells, and an order.
import { childrenOf, holds, jsonKind, type JsonTree, keyOf, rawOf, tellingOf, textOf } from "./jsonTree";

export interface JsonColumn { key: string; /** In characters. */ width: number; numeric: boolean }
export interface JsonTable { node: number; rows: Int32Array; columns: JsonColumn[]; at: ReadonlyMap<string, number>; /** Columns past COLUMNS_MAX, left out. */ more: number }
export type JsonSort = { column: number; down: boolean } | null;

export const COLUMNS_MAX = 60;
const SAMPLE = 60;

/** Whether a list reads well as a table: two or more objects that mostly have the same names. */
export function fitsTable(t: JsonTree, node: number): boolean {
  if (!holds(t, node) || jsonKind(t, node) !== "array" || t.count[node] < 2) return false;
  const names = new Map<string, number>();
  let n = 0, cells = 0;
  for (let c = node + 1; n < Math.min(t.count[node], SAMPLE); c = t.after[c], n++) {
    if (jsonKind(t, c) !== "object" || !t.count[c] || t.count[c] > 200) return false;
    for (const f of childrenOf(t, c)) { const k = keyOf(t, f) ?? ""; names.set(k, (names.get(k) ?? 0) + 1); cells++; }
  }
  // At least half of the table would be filled.
  return cells >= (names.size * n) / 2;
}

export function tableOf(t: JsonTree, node: number): JsonTable {
  const rows = childrenOf(t, node), at = new Map<string, number>(), columns: JsonColumn[] = [];
  const width: number[] = [], numeric: boolean[] = [];
  let more = 0;
  const order: string[] = [];
  // Rows mostly repeat the names of the one before in the same order, so a name is only read when it differs.
  let guess: string[] = [];
  const late = new Set<string>();
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (jsonKind(t, row) !== "object") continue;
    const names: string[] = [];
    for (let c = row + 1, i = 0; i < t.count[row]; i++, c = t.after[c]) {
      const known = guess[i];
      const key = known !== undefined && t.text.startsWith(`${known}"`, t.keyAt[c] + 1) ? known : keyOf(t, c) ?? "";
      names.push(key);
      let col = at.get(key);
      if (col === undefined) {
        if (order.length >= COLUMNS_MAX) { late.add(key); continue; }
        col = order.length; at.set(key, col); order.push(key); width.push(key.length + 3); numeric.push(true);
      }
      if (jsonKind(t, c) !== "number" && jsonKind(t, c) !== "null") numeric[col] = false;
      if (r < 200) width[col] = Math.max(width[col], cellLength(t, c));
    }
    guess = names;
  }
  more = late.size;
  order.forEach((key, i) => { columns.push({ key, width: Math.min(44, Math.max(5, width[i])), numeric: numeric[i] }); });
  return { node, rows, columns, at, more };
}

const cellLength = (t: JsonTree, c: number): number => {
  if (!holds(t, c)) return t.end[c] - t.start[c] - (jsonKind(t, c) === "string" ? 2 : 0);
  const told = tellingOf(t, c, 2);
  return told.length ? Math.min(40, told.reduce((n, f) => n + Math.min(20, t.end[f] - t.start[f]) + (keyOf(t, f) ?? "").length + 2, 0)) : 10;
};

/** The cell of each column in one row, or -1. */
export function cellsOf(t: JsonTree, table: JsonTable, row: number): Int32Array {
  const out = new Int32Array(table.columns.length).fill(-1);
  if (jsonKind(t, row) !== "object") return out;
  for (let c = row + 1, i = 0; i < t.count[row]; i++, c = t.after[c]) { const col = table.at.get(keyOf(t, c) ?? ""); if (col !== undefined) out[col] = c; }
  return out;
}

export const nextJsonSort = (now: JsonSort, column: number): JsonSort => (now?.column !== column ? { column, down: false } : now.down ? null : { column, down: true });

/** The rows in the order of one column: numbers by size, words by the alphabet, and rows without a value last either way. */
export function sortTable(t: JsonTree, table: JsonTable, sort: JsonSort): Int32Array {
  if (!sort) return table.rows;
  const col = table.columns[sort.column];
  if (!col) return table.rows;
  const keys = Array.from(table.rows, (row): { row: number; n?: number; s?: string } => {
    const c = cellsOf(t, table, row)[sort.column];
    if (c < 0 || jsonKind(t, c) === "null") return { row };
    if (jsonKind(t, c) === "number") return { row, n: Number(rawOf(t, c)) };
    return { row, s: holds(t, c) ? String(t.count[c]).padStart(9, "0") : jsonKind(t, c) === "string" ? textOf(t, c, 200) : rawOf(t, c) };
  });
  const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }), way = sort.down ? -1 : 1;
  const rank = (k: { n?: number; s?: string }) => (k.n !== undefined ? 0 : k.s !== undefined ? 1 : 2);
  keys.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra === 2 || rb === 2 ? ra - rb : (ra - rb) * way;
    return (ra === 0 ? (a.n ?? 0) - (b.n ?? 0) : ra === 1 ? words.compare(a.s ?? "", b.s ?? "") : 0) * way || a.row - b.row;
  });
  return Int32Array.from(keys, (k) => k.row);
}
