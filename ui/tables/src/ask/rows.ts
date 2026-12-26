// Which rows, and in what order: the conditions of a question, the words typed in the find box, a heading pressed to sort.
import type { Filter, Question, RowSort, Sheet } from "../types";
import { codeOf, EMPTY, fold, hayOf, keysOf, NUMBER, ranksOf, rowRanks, wordsOf } from "./cells";
import { weekdayOf } from "./show";

const YES = new Set(["yes", "y", "true"]), NO = new Set(["no", "n", "false"]);

/** Which of a yes/no column's two answers a word stands for, going by the column's own cells first. */
function answerOf(sheet: Sheet, col: number, value: string): number | null {
  const c = codeOf(sheet, col, value);
  if (c > 0) { const { code } = wordsOf(sheet, col), at = code.indexOf(c), k = at < 0 ? null : sheet.key(at, col); if (k !== null) return k; }
  const f = fold(value);
  return YES.has(f) ? 1 : NO.has(f) ? 0 : null;
}

/** For each row, whether one condition holds. */
function test(sheet: Sheet, f: Filter): (row: number) => boolean {
  const column = sheet.columns[f.column];
  if (!column) return () => false;
  switch (f.is) {
    case "empty": case "filled": {
      const want = f.is === "empty";
      if (column.kind === "text") { const { code } = wordsOf(sheet, f.column); return (r) => (code[r] === 0) === want; }
      const { state } = keysOf(sheet, f.column);
      return (r) => (state[r] === EMPTY) === want;
    }
    case "between": {
      const { key } = keysOf(sheet, f.column), from = f.from ?? Number.NEGATIVE_INFINITY, to = f.to ?? Number.POSITIVE_INFINITY;
      return (r) => key[r] >= from && key[r] <= to;
    }
    case "outside": {
      // Turned round whole, as "is not" is: a row with no date is no row of March.
      const { key } = keysOf(sheet, f.column), from = f.from ?? Number.NEGATIVE_INFINITY, to = f.to ?? Number.POSITIVE_INFINITY;
      return (r) => !(key[r] >= from && key[r] <= to);
    }
    case "weekday": {
      const { key, state } = keysOf(sheet, f.column), on = new Uint8Array(7);
      for (const d of f.days) on[d] = 1;
      return (r) => state[r] === NUMBER && on[weekdayOf(key[r])] === 1;
    }
    case "has": {
      const { code, folds } = wordsOf(sheet, f.column), text = fold(f.text), holds = folds.map((w) => w.includes(text));
      return (r) => holds[code[r]];
    }
    default: {
      const { code, folds } = wordsOf(sheet, f.column), want = f.is === "any", listed = new Uint8Array(folds.length);
      for (const v of f.values) { const c = codeOf(sheet, f.column, v); if (c >= 0) listed[c] = 1; }
      // "Yes", "Y" and "TRUE" in one column are one answer.
      if (column.kind === "yesno") {
        const answers = new Set(f.values.map((v) => answerOf(sheet, f.column, v)).filter((a) => a !== null)), { key } = keysOf(sheet, f.column);
        return (r) => (listed[code[r]] === 1 || answers.has(key[r])) === want;
      }
      return (r) => (listed[code[r]] === 1) === want;
    }
  }
}

/** The rows every condition keeps, in the file's order. */
export function keep(sheet: Sheet, only: readonly Filter[]): number[] {
  const tests = only.map((f) => test(sheet, f)), out: number[] = [];
  rows: for (let r = 0; r < sheet.rows; r++) {
    for (const t of tests) if (!t(r)) continue rows;
    out.push(r);
  }
  return out;
}

/** The rows that hold every word, each in any cell and any case. */
export function find(sheet: Sheet, words: string, rows?: readonly number[]): number[] {
  const wanted = [...new Set(words.toLowerCase().split(/\s+/).filter(Boolean))], out: number[] = [];
  if (!wanted.length) return rows ? rows.slice() : Array.from({ length: sheet.rows }, (_, r) => r);
  // The longest word is the rarest, most likely.
  wanted.sort((a, b) => b.length - a.length);
  const hay = hayOf(sheet), n = rows ? rows.length : sheet.rows;
  scan: for (let i = 0; i < n; i++) {
    const r = rows ? rows[i] : i, line = hay[r];
    if (line === undefined) continue;
    for (const w of wanted) if (!line.includes(w)) continue scan;
    out.push(r);
  }
  return out;
}

/** Rows by their rank, equals as they were in the file. */
function byRank(rows: number[], rank: Int32Array, down: boolean): number[] {
  let top = 0;
  for (const r of rows) if (rank[r] > top) top = rank[r];
  if (top > rows.length * 4 + 1_000) return rows.sort((a, b) => (down ? rank[b] - rank[a] : rank[a] - rank[b]) || a - b);
  // Counted into place: no comparing at all.
  let inOrder = true;
  for (let i = 1; i < rows.length && inOrder; i++) inOrder = rows[i - 1] < rows[i];
  if (!inOrder) rows.sort((a, b) => a - b);
  const start = new Int32Array(top + 2), out = new Array<number>(rows.length);
  for (const r of rows) start[(down ? top - rank[r] : rank[r]) + 1]++;
  for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
  for (const r of rows) out[start[down ? top - rank[r] : rank[r]]++] = r;
  return out;
}

/** Rows sorted by one column. What does not fit the column follows what does, empty cells are last both ways, and equals stay as they were in the file. */
export function order(sheet: Sheet, rows: readonly number[], sort: RowSort | null): number[] {
  if (sort?.also?.length) return orderBy(sheet, rows, [sort, ...sort.also]);
  const column = sort ? sheet.columns[sort.column] : undefined;
  if (!sort || !column) return rows.slice();
  const way = sort.down ? -1 : 1, empties: number[] = [];
  let fits: number[] = [], others: number[] = [];
  if (column.kind === "text") {
    const rank = rowRanks(sheet, sort.column);
    for (const r of rows) (rank[r] < 0 ? empties : fits).push(r);
    fits = byRank(fits, rank, sort.down);
  } else {
    const { key, state } = keysOf(sheet, sort.column);
    for (const r of rows) (state[r] === NUMBER ? fits : state[r] === EMPTY ? empties : others).push(r);
    fits.sort((a, b) => way * (key[a] - key[b]) || a - b);
    if (others.length) others = byRank(others, rowRanks(sheet, sort.column), sort.down);
  }
  empties.sort((a, b) => a - b);
  return fits.concat(others, empties);
}

/** By several columns: where each row stands in each of them, compared in turn. Each column keeps to what `order` does with it alone. */
function orderBy(sheet: Sheet, rows: readonly number[], sorts: readonly { column: number; down: boolean }[]): number[] {
  const FITS = 0, ODD = 1, LAST = 2;
  const places = sorts.filter((s) => sheet.columns[s.column]).map(({ column, down }) => {
    const kind = new Uint8Array(sheet.rows), at = new Float64Array(sheet.rows), keys = sheet.columns[column].kind === "text" ? null : keysOf(sheet, column), way = down ? -1 : 1;
    let rank: Int32Array | null = null;
    for (const r of rows) {
      if (keys?.state[r] === NUMBER) { at[r] = way * keys.key[r]; continue; }
      if (keys?.state[r] === EMPTY) { kind[r] = LAST; continue; }
      rank ??= rowRanks(sheet, column);
      kind[r] = rank[r] < 0 ? LAST : keys ? ODD : FITS;
      at[r] = rank[r] < 0 ? 0 : way * rank[r];
    }
    return { kind, at };
  });
  return rows.slice().sort((a, b) => {
    for (const { kind, at } of places) { if (kind[a] !== kind[b]) return kind[a] - kind[b]; if (at[a] !== at[b]) return at[a] < at[b] ? -1 : 1; }
    return a - b;
  });
}

/**
 * The rows with the highest or lowest number or date in a column, those first that stand first in the file, and the rows that have
 * the same value as the last of them and did not fit in. A row with nothing in that column is never one of them.
 */
export function pickRows(sheet: Sheet, rows: readonly number[], { column, down, top }: NonNullable<Question["pick"]>): { rows: number[]; tied: number[]; edge: number } {
  const { key, state } = keysOf(sheet, column), able = rows.filter((r) => state[r] === NUMBER), n = able.length;
  const way = down ? -1 : 1, better = (a: number, b: number): number => way * (key[a] - key[b]) || a - b;
  if (n <= top) return { rows: able.sort(better), tied: [], edge: Number.NaN };
  // Only the value at the edge has to be known to tell the first few from many thousands.
  const edge = Float64Array.from(able, (r) => key[r]).sort()[down ? n - top : top - 1], first: number[] = [], same: number[] = [];
  for (const r of able) if (key[r] === edge) same.push(r); else if (down ? key[r] > edge : key[r] < edge) first.push(r);
  const room = top - first.length;
  same.sort((a, b) => a - b);
  return { rows: first.sort(better).concat(same.slice(0, room)), tied: same.slice(room), edge };
}

/** The different things a column says, the most common first. "" stands for an empty cell. */
export function values(sheet: Sheet, column: number, rows?: readonly number[]): { value: string; count: number }[] {
  if (!sheet.columns[column]) return [];
  const { code, labels, counts } = wordsOf(sheet, column);
  let count = counts;
  if (rows) { count = new Array<number>(labels.length).fill(0); for (const r of rows) count[code[r]]++; }
  const rank = ranksOf(sheet, column), out: number[] = [];
  for (let c = 0; c < count.length; c++) if (count[c]) out.push(c);
  out.sort((a, b) => count[b] - count[a] || (a === 0 ? 1 : b === 0 ? -1 : rank[a] - rank[b]));
  return out.map((c) => ({ value: labels[c], count: count[c] }));
}
