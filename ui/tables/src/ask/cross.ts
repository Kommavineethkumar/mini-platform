// Figures of rows put together two ways at once: down by one or two columns, across by another, with the totals on both sides. It is
// the reckoning of answers (`split` for the groups, `figures` for the adding) gone over once for all the cells, so a cell says to the
// last digit what an answer about its rows says. A total is always worked out from the rows and never from the cells beside it:
// averages do not average, and two groups may share a customer. Pure.
import type { Every, Filter, Measure, Sheet } from "../types";
import { figures, shown } from "./answer";
import { EMPTY, keysOf, NUMBER, wordsOf } from "./cells";
import { canShare } from "./fits";
import { byPlace, calendarOf, isKind, type Split, split } from "./groups";
import { nextOf, showPart, startOf, weekdayOf } from "./show";

export interface By { column: number; every?: Every }
/** What a figure is told as a part of: everything, all of its row, or all of its column. */
export type PartOf = "all" | "row" | "column";
export interface CrossFigure { measure: Measure; part?: PartOf }
export interface CrossAsk { /** One column, or two: the second one within each group of the first. */ rows: readonly By[]; across?: By; figures: readonly CrossFigure[] }

/** So many columns across are drawn. The totals are of all of them. */
export const MOST_ACROSS = 60;

/** A line: all rows (`a` -1), a group of the first column (`b` -1), or one of the second within it. */
export interface CrossLine { readonly a: number; readonly b: number; readonly label: string; /** How many rows of the table are in it. */ readonly n: number }
export interface CrossCell {
  /** How many rows are behind it. A cell without rows is empty, and not a nought. */
  n: number;
  value: number | null;
  /** As written: the figure, or the part where one was asked for. "" for a cell without rows. */
  shown: string;
  /** From 0 to 1, where a part was asked for and there is one. */
  part?: number;
}
export interface Cross {
  readonly ask: CrossAsk;
  /** The rows it is of, in the file's order. */
  readonly rows: readonly number[];
  readonly all: CrossLine;
  /** The groups of the first column, and those of the second within each, in the order nobody chose: time and sizes run on, words start with the most. */
  readonly first: readonly CrossLine[];
  within(a: number): readonly CrossLine[];
  /** The columns across, by their number, in their order, at most `MOST_ACROSS`; and how many there are. */
  readonly across: readonly number[];
  readonly acrossAll: number;
  readonly acrossLabel: (c: number) => string;
  /** `c` -1 is the total at the side. */
  cell(line: CrossLine, c: number, figure: number): CrossCell;
  /** Lines by their own order: time, size, the alphabet. */
  own(x: CrossLine, y: CrossLine): number;
  /** Whether a line is of the kind of its column, and not the rows with nothing there. */
  kind(line: CrossLine): boolean;
  /** For figures told as parts, why there are none: some lie below nought and some above. */
  mixed(figure: number): boolean;
  /** The conditions that keep just the rows of a cell. */
  filters(line: CrossLine, c: number): Filter[];
}

/** Whether the groups of a column run on by themselves: time, sizes, the names of months. */
export const runsOn = (sheet: Sheet, col: number): boolean => { const kind = sheet.columns[col]?.kind; return kind === "date" || kind === "number" || !!calendarOf(sheet, col); };

/** Days nothing happened on stand there too, as long as all of them can be looked at together. */
function parted(sheet: Sheet, by: By, rows: readonly number[]): Split {
  if (sheet.columns[by.column].kind !== "date") return split(sheet, by, rows, false);
  const with_ = split(sheet, by, rows, true);
  return with_.labels.length <= MOST_ACROSS ? with_ : split(sheet, by, rows, false);
}
const inOrder = (rows: readonly number[]): readonly number[] => { for (let i = 1; i < rows.length; i++) if (rows[i] < rows[i - 1]) return Array.from(Int32Array.from(rows).sort()); return rows; };

export function cross(sheet: Sheet, ask: CrossAsk, given: readonly number[]): Cross {
  const rows = inOrder(given), [byA, byB] = ask.rows, A = parted(sheet, byA, rows), B = byB ? split(sheet, byB, rows, false) : null, C = ask.across ? parted(sheet, ask.across, rows) : null;
  const nA = A.labels.length, nB = B?.labels.length ?? 0, nC = C?.labels.length ?? 0, count = rows.length;
  // Lines by number: 0 is all of them, then the groups of the first column, then each pair that has a row.
  const pairs = new Map<number, number>(), pairOf: [number, number][] = [], leaf = B ? new Int32Array(count) : null;
  if (B && leaf) for (let i = 0; i < count; i++) {
    const k = A.at[i] * nB + B.at[i];
    let p = pairs.get(k);
    if (p === undefined) { p = pairOf.length; pairs.set(k, p); pairOf.push([A.at[i], B.at[i]]); }
    leaf[i] = p;
  }
  const lineOf = (l: CrossLine): number => (l.a < 0 ? 0 : l.b < 0 ? 1 + l.a : 1 + nA + (pairs.get(l.a * nB + l.b) ?? 0));

  // One going over for each kind of line, alone and with the columns across. Only cells with a row take any room.
  interface Level { first: number; n: number; at: Int32Array; cells: Map<number, number>; into: Int32Array }
  const level = (first: number, n: number, at: Int32Array): Level => {
    const cells = new Map<number, number>(), into = new Int32Array(C ? count : 0);
    if (C) for (let i = 0; i < count; i++) { const k = at[i] * nC + C.at[i]; let g = cells.get(k); if (g === undefined) { g = cells.size; cells.set(k, g); } into[i] = g; }
    return { first, n, at, cells, into };
  };
  const levels = [level(0, 1, new Int32Array(count)), level(1, nA, A.at), ...(leaf ? [level(1 + nA, pairOf.length, leaf)] : [])];
  type Found = { side: (number | null)[]; cells: (number | null)[] };
  const reckon = (m: Measure): Found[] => levels.map((l) => ({ side: figures(sheet, m, rows, l.at, l.n), cells: C ? figures(sheet, m, rows, l.into, l.cells.size) : [] }));
  const counts = reckon({ of: "rows" }), found = ask.figures.map((f) => (f.measure.of === "rows" ? counts : reckon(f.measure)));
  const look = (of: Found[], line: number, c: number): number | null => {
    const at = line === 0 ? 0 : line <= nA ? 1 : 2, l = levels[at], i = line - l.first;
    if (c < 0) return of[at].side[i];
    const g = l.cells.get(i * nC + c);
    return g === undefined ? null : of[at].cells[g];
  };
  const nOf = (line: number, c: number): number => look(counts, line, c) ?? 0;
  const mixes = ask.figures.map((f, i) => { if (!f.part) return false; const least = found[i][levels.length - 1], list = C ? least.cells : least.side; return list.some((v) => (v ?? 0) < 0) && list.some((v) => (v ?? 0) > 0); });

  const line = (a: number, b: number): CrossLine => { const l = { a, b, label: a < 0 ? "Total" : b < 0 ? A.labels[a] : B?.labels[b] ?? "", n: 0 }; return { ...l, n: nOf(lineOf(l), -1) }; };
  const all = line(-1, -1), value = (l: CrossLine): number => look(found[0] ?? counts, lineOf(l), -1) ?? Number.NEGATIVE_INFINITY;
  const ownA = byPlace(A), ownB = B ? byPlace(B) : ownA, own = (x: CrossLine, y: CrossLine): number => (x.b < 0 ? ownA(x.a, y.a) : ownB(x.b, y.b));
  const most = (x: CrossLine, y: CrossLine): number => value(y) - value(x) || own(x, y);
  const order = (list: CrossLine[], by: By): CrossLine[] => list.sort(runsOn(sheet, by.column) ? own : (x, y) => { const d = most(x, y); return Number.isNaN(d) ? own(x, y) : d; });
  const kids = new Map<number, CrossLine[]>();
  for (const [a, b] of pairOf) { const list = kids.get(a); if (list) list.push(line(a, b)); else kids.set(a, [line(a, b)]); }
  const sorted = new Set<number>(), first = order(A.labels.map((_, a) => line(a, -1)), byA);

  const every = C ? C.labels.map((_, c) => c) : [], ownC = C ? byPlace(C) : () => 0, runs = !!ask.across && runsOn(sheet, ask.across.column);
  every.sort((x, y) => { if (runs) return ownC(x, y); const a = look(found[0] ?? counts, 0, x), b = look(found[0] ?? counts, 0, y); return (a === null ? 1 : 0) - (b === null ? 1 : 0) || (b ?? 0) - (a ?? 0) || ownC(x, y); });
  // Of days the latest are what matters, of words the biggest.
  const across = every.length <= MOST_ACROSS ? every : ask.across && sheet.columns[ask.across.column].kind === "date" ? every.slice(-MOST_ACROSS) : every.slice(0, MOST_ACROSS);

  return {
    ask, rows, all, first, across, acrossAll: every.length, own,
    acrossLabel: (c) => C?.labels[c] ?? "",
    within: (a) => { const list = kids.get(a) ?? []; if (byB && !sorted.has(a)) { sorted.add(a); order(list, byB); } return list; },
    kind: (l) => (l.a < 0 ? true : l.b < 0 ? isKind(A, l.a) : !!B && isKind(B, l.b)),
    mixed: (i) => mixes[i],
    cell(l, c, i) {
      const at = lineOf(l), n = nOf(at, c), f = ask.figures[i];
      if (!n || !f) return { n: 0, value: null, shown: "" };
      const v = look(found[i], at, c);
      if (!f.part || mixes[i]) return { n, value: v, shown: shown(sheet, f.measure, v) };
      const whole = look(found[i], f.part === "row" ? at : 0, f.part === "column" ? c : -1);
      if (v === null || !whole) return { n, value: v, shown: "–" };
      return { n, value: v, part: v / whole, shown: showPart(v / whole) };
    },
    filters: (l, c) => [...(l.a >= 0 ? [filterOf(sheet, byA, A, rows, l.a)] : []), ...(l.b >= 0 && B && byB ? [filterOf(sheet, byB, B, rows, l.b)] : []), ...(c >= 0 && C && ask.across ? [filterOf(sheet, ask.across, C, rows, c)] : [])],
  };
}

/** The condition that keeps the rows of one group, of the rows the groups were made of. */
function filterOf(sheet: Sheet, { column, every }: By, s: Split, rows: readonly number[], group: number): Filter {
  const kind = sheet.columns[column].kind;
  if (kind === "text") return s.labels[group] && isKind(s, group) ? { column, is: "any", values: [s.labels[group]] } : { column, is: "empty" };
  const { key, state } = keysOf(sheet, column), mine: number[] = [];
  for (let i = 0; i < rows.length; i++) if (s.at[i] === group) mine.push(rows[i]);
  // A day nothing happened on has no rows to go by, and none to show.
  if (!mine.length) return { column, is: "between", from: s.place[group], to: s.place[group] };
  const r = mine[0];
  if (state[r] === EMPTY) return { column, is: "empty" };
  if (state[r] !== NUMBER) { const { code, labels } = wordsOf(sheet, column); return { column, is: "any", values: [...new Set(mine.map((x) => labels[code[x]]))] }; }
  if (kind === "yesno") return { column, is: "any", values: [s.labels[group]] };
  if (kind === "date" && every === "weekday") return { column, is: "weekday", days: [weekdayOf(key[r])] };
  if (kind === "date" && every) { const from = startOf(key[r], every); return { column, is: "between", from, to: nextOf(from, every) - 1 }; }
  let from = key[r], to = key[r];
  for (const x of mine) { if (key[x] < from) from = key[x]; if (key[x] > to) to = key[x]; }
  return { column, is: "between", from, to };
}

/** Whether a figure can be told as a part of a whole. */
export const canPart = (m: Measure): boolean => canShare({ measure: m, by: { column: 0 }, only: [] });
