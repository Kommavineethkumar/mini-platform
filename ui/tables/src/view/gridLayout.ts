// How the grid is laid out: which columns are on screen and in what order, which of them stay in sight, how tall a row is, what
// stands under the columns, how the rows are grouped and which cells are coloured. All of it is the view's: the sheet's own columns
// keep their order, so nothing here is a change to the file. The app keeps it and names columns by their place in the sheet; inside
// the grid a column is its place on screen, and `seenAs` is the sheet as it is then read. Pure: nothing here draws.
import { split, type Total, total } from "../ask";
import type { FileSheet, RowSort, Sheet } from "../types";
import type { Rule } from "./gridRules";
import { suits } from "./words";

export type Height = "compact" | "tall";
export interface GridLayout {
  /** The columns on screen, from the left, by their place in the sheet. Left out: all of them, in the sheet's order. */
  shown?: readonly number[];
  /** How many of them stay in sight at the left, up to three. Left out: the first, where the pane has room for it. */
  freeze?: number;
  /** Left out: as tall as the person's text asks. */
  height?: Height;
  /** By the sheet's columns: the figure under each. */
  totals?: readonly (Total | undefined)[];
  /** The first that fits a cell colours it. */
  rules?: readonly Rule[];
  /** The rows are put together by these, one inside the other. Up to two. */
  groups?: readonly number[];
  /** The groups that are closed, by their keys. */
  shut?: readonly string[];
}
export const MOST_FROZEN = 3, MOST_GROUPS = 2, MOST_SORTS = 3;

/** The columns on screen as the layout asks, or null when that is simply all of them. */
export function shownOf(columns: number, shown: readonly number[] | undefined): number[] | null {
  if (!shown) return null;
  const list = [...new Set(shown)].filter((c) => c >= 0 && c < columns);
  // A table without columns shows nothing and offers nothing: it is never left so.
  return !list.length || (list.length === columns && list.every((c, i) => c === i)) ? null : list;
}

const seen = new WeakMap<Sheet, { by: string; sheet: Sheet | FileSheet }>();
/** The sheet with only these columns, in this order. The same object while neither changes. */
export function seenAs(sheet: Sheet | FileSheet, shown: readonly number[] | null): Sheet | FileSheet {
  if (!shown) return sheet;
  const by = shown.join(), had = seen.get(sheet);
  if (had?.by === by) return had.sheet;
  const at = (c: number): number => shown[c] ?? -1, columns = shown.map((c) => sheet.columns[c]).filter((c) => !!c);
  const made: Sheet | FileSheet = "formula" in sheet
    ? { name: sheet.name, notes: sheet.notes, whole: sheet.whole, formulas: sheet.formulas, columns, rows: sheet.rows, text: (r, c) => sheet.text(r, at(c)), key: (r, c) => sheet.key(r, at(c)), formula: (r, c) => sheet.formula(r, at(c)), joined: (r, c) => !!sheet.joined?.(r, at(c)) }
    : { columns, rows: sheet.rows, text: (r, c) => sheet.text(r, at(c)), key: (r, c) => sheet.key(r, at(c)) };
  seen.set(sheet, { by, sheet: made });
  return made;
}

/** The list with the column at place `from` put before the one at place `to` (both on screen; `to` may be one past the last). */
export function movedTo(shown: readonly number[], from: number, to: number): number[] {
  const out = [...shown], [one] = out.splice(from, 1);
  if (one !== undefined) out.splice(to > from ? to - 1 : to, 0, one);
  return out;
}
/** What a column is hidden or moved in: every column that is on screen. */
export const listOf = (columns: number, l: GridLayout | undefined): number[] => shownOf(columns, l?.shown) ?? Array.from({ length: columns }, (_, i) => i);
/** The columns that are not on screen, in the sheet's order. */
export function hiddenOf(columns: number, l: GridLayout | undefined): number[] {
  const list = shownOf(columns, l?.shown);
  if (!list) return [];
  const on = new Set(list);
  return Array.from({ length: columns }, (_, i) => i).filter((c) => !on.has(c));
}
/** Hidden columns brought back. Each goes behind the one it follows in the sheet, as far as that is on screen. */
export function broughtBack(columns: number, l: GridLayout | undefined, back: readonly number[]): number[] {
  const out = listOf(columns, l);
  for (const c of [...back].sort((a, b) => a - b)) {
    if (out.includes(c)) continue;
    let at = -1;
    for (let before = c - 1; before >= 0 && at < 0; before--) at = out.indexOf(before);
    out.splice(at + 1, 0, c);
  }
  return out;
}

/** The columns the rows are ordered by, first the one that decides first. */
export const sortsOf = (sort: RowSort | null): { column: number; down: boolean }[] => (sort ? [{ column: sort.column, down: sort.down }, ...(sort.also ?? []).map((t) => ({ column: t.column, down: t.down }))] : []);
export const sortFrom = (list: readonly { column: number; down: boolean }[]): RowSort | null => { const [first, ...also] = list; return first ? { ...first, ...(also.length ? { also } : {}) } : null; };
/** The order with one more column deciding where the others leave rows equal; the same column pressed again turns round, and then goes. */
export function sortAlso(sort: RowSort | null, column: number): RowSort | null {
  const list = sortsOf(sort), at = list.findIndex((s) => s.column === column), had = list[at];
  if (!had) return sortFrom([...list.slice(0, MOST_SORTS - 1), { column, down: false }]);
  return sortFrom(had.down ? list.filter((_, i) => i !== at) : list.map((s, i) => (i === at ? { column, down: true } : s)));
}

// ------------------------------------------------------------------------------------------------ figures

export const TOTALS: readonly Total[] = ["sum", "average", "lowest", "highest", "filled", "different"];
/** The figures a column can have under it. What must not be added up (years, codes, percentages) offers no sum. */
export const totalsFor = (sheet: Sheet, col: number): Total[] => { const c = sheet.columns[col]; return c ? TOTALS.filter((t) => t === "filled" || suits(c, t)) : []; };
export const TOTAL_NAMES: Record<Total, string> = { sum: "Sum", average: "Average", lowest: "Lowest", highest: "Highest", filled: "Filled", different: "Different" };
export const totalName = (of: Total, kind: string | undefined): string => (kind === "date" ? (of === "lowest" ? "Earliest" : of === "highest" ? "Latest" : TOTAL_NAMES[of]) : TOTAL_NAMES[of]);

export interface Figure { of: Total; shown: string; none?: boolean }
/** The figure asked for under one column, or undefined where there is none or the column cannot give it any more. */
export function figureOf(sheet: Sheet, totals: GridLayout["totals"], col: number, rows: readonly number[]): Figure | undefined {
  const of = totals?.[col];
  if (!of || !totalsFor(sheet, col).includes(of)) return undefined;
  const { value, shown } = total(sheet, of, col, rows);
  return { of, shown, ...(value === null ? { none: true } : {}) };
}

// ------------------------------------------------------------------------------------------------ groups

/** The heading over some rows. In the list of rows it stands as -1 minus its place among the headings. */
export interface RowGroup {
  key: string;
  label: string;
  /** 0, or 1 for one inside another. */
  level: number;
  /** The column it is a value of, in the sheet. */
  column: number;
  rows: readonly number[];
  shut: boolean;
}
export interface Grouped { /** What is drawn, from the top: rows, and headings as numbers below 0. */ list: number[]; headings: RowGroup[]; /** Every group, those out of sight among them. */ keys: string[] }
export const headingAt = (row: number): number => -1 - row;

/** The rows put together. Inside a group they keep the order they came in; the groups stand in the order of their kind, those with nothing last. */
export function grouped(sheet: Sheet, rows: readonly number[], by: readonly number[]): Omit<RowGroup, "shut">[] {
  const out: Omit<RowGroup, "shut">[] = [];
  const add = (some: readonly number[], level: number, over: string): void => {
    const column = by[level];
    if (column === undefined || !sheet.columns[column]) return;
    const s = split(sheet, { column }, some, false), held: number[][] = s.labels.map(() => []);
    for (let i = 0; i < some.length; i++) held[s.at[i] ?? 0]?.push(some[i] as number);
    const order = held.map((_, i) => i).sort((a, b) => (s.place[a] ?? 0) - (s.place[b] ?? 0));
    for (const g of order) {
      const key = `${over}${s.labels[g]}`;
      out.push({ key, label: s.labels[g] ?? "", level, column, rows: held[g] ?? [] });
      add(held[g] ?? [], level + 1, `${key}\u0001`);
    }
  };
  if (rows.length) add(rows, 0, "");
  return out;
}
/** What of it is drawn, with these groups closed. */
export function listed(groups: readonly Omit<RowGroup, "shut">[], shut: ReadonlySet<string>, deepest: number): Grouped {
  const list: number[] = [], headings: RowGroup[] = [];
  let under = false;
  for (const g of groups) {
    if (g.level === 0) under = shut.has(g.key); else if (under) continue;
    const closed = shut.has(g.key);
    list.push(-1 - headings.length);
    headings.push({ ...g, shut: closed });
    if (!closed && g.level === deepest) for (const r of g.rows) list.push(r);
  }
  return { list, headings, keys: groups.map((g) => g.key) };
}
/** The headings that stand over what is at place `v`: the outer one and the one inside it. `places`: where each heading is in the list. */
export function overAt(headings: readonly RowGroup[], places: readonly number[], v: number): number[] {
  let lo = 0, hi = places.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((places[mid] ?? 0) <= v) lo = mid; else hi = mid - 1; }
  if (hi < 0 || (places[lo] ?? 0) > v) return [];
  if (headings[lo]?.level === 0) return [lo];
  let outer = lo;
  while (outer > 0 && headings[outer]?.level !== 0) outer--;
  return [outer, lo];
}
