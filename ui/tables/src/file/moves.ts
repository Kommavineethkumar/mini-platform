// Where rows and columns of a workbook go when others are taken out or put in, and what a formula or a range then says. Excel
// does this itself when a person does it there; here it is done only where the outcome is certain, and refused where it is not.

import { cannotSave } from "./limits";
import { colOf, lettersOf, type Range } from "./xml";

/** What happens along one side of a sheet. Numbers count from 1 for rows and from 0 for columns; only their order matters here. */
export class Moves {
  private readonly gone: readonly number[];
  constructor(gone: Iterable<number>, /** Put in, in order: what stood at `at` moves on by `count`. `edge`: they are the first of the list, or stand right over its totals. */ readonly added: readonly { at: number; count: number; edge: boolean }[] = []) { this.gone = [...gone].sort((a, b) => a - b); }
  get still(): boolean { return !this.gone.length && !this.added.length; }
  /** How many are taken out before `n`. */
  private before(n: number): number { let lo = 0, hi = this.gone.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (this.gone[mid] < n) lo = mid + 1; else hi = mid; } return lo; }
  isGone(n: number): boolean { return this.gone[this.before(n)] === n; }
  /** Its new number. For one that is taken out, that of the next one that stays. */
  to(n: number): number { let out = n - this.before(n); for (const a of this.added) if (a.at <= n) out += a.count; return out; }
  /** The first of those put in at `at`. */
  first(at: number): number { let out = at - this.before(at); for (const a of this.added) if (a.at < at) out += a.count; return out; }
  /** From and to, both included. Null when nothing of it is left. `grow`: a range that ends where the list does takes in what is put in at that edge. */
  span(a: number, b: number, grow = false): [number, number] | null {
    let from = a, to = b;
    while (from <= to && this.isGone(from)) from++;
    while (to >= from && this.isGone(to)) to--;
    if (from > to) return null;
    const more = grow && b > a, above = more ? this.added.find((x) => x.edge && x.at === a)?.count ?? 0 : 0, below = more ? this.added.find((x) => x.edge && x.at === b + 1)?.count ?? 0 : 0;
    return [this.to(from) - above, this.to(to) + below];
  }
}

export interface Shift { rows: Moves; cols: Moves }
export function rangeTo(r: Range, m: Shift, grow = false): Range | null {
  const rows = m.rows.span(r.r1, r.r2, grow), cols = m.cols.span(r.c1, r.c2);
  return rows && cols ? { r1: rows[0], r2: rows[1], c1: cols[0], c2: cols[1] } : null;
}

export const USED = "A formula in this workbook uses what you are taking out.";
export const FOLLOWS = "This workbook has a formula that finds its cells in a way Mini cannot follow, so this could give wrong figures.";

/** Where a formula stands. */
export interface Where {
  /** Whether a cell named without a sheet is one of the sheet that changes. */
  own: boolean;
  row: number; col: number;
  /** A rule for a whole range is written for its first cell: a row without a "$" is then so many rows from there. */
  rule?: { from: number; to: number };
}
export interface FormulaIn { shift: Shift; /** The name of the sheet that changes, in small letters. */ sheet: string; /** Names of columns that may not be used in a formula: renamed or taken out. */ names: ReadonlySet<string> }

const STRING = /"(?:[^"]|"")*"/y, PREFIX = /(?:'((?:[^']|'')+)'|((?:\[\d+\])?[\p{L}\p{N}_.]+(?::[\p{L}\p{N}_.]+)?))!/uy;
const AREA = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}):(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_.(])/uy, CELL = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_.(![])/uy;
/** Every area of a formula that names no sheet. */
const AREAS = new RegExp(`(?<![\\p{L}\\p{N}_.$!])${AREA.source}`, "gu");
const COLUMNS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_.(!])/uy, LINES = /(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\p{L}\p{N}_.(])/uy;
const WORD = /[\p{L}_\\][\p{L}\p{N}_.\\?]*\(?/uy, NUMBER = /\d+(?:\.\d*)?(?:[eE][-+]?\d+)?/y;
/** Functions that work out where to look while they run, or that look at where they stand. */
const BLIND = /^(?:INDIRECT|OFFSET|CELL|GETPIVOTDATA|_xlfn\.ANCHORARRAY)\($/i;

/** The formula as it must read after the move. Throws, in words for the person, where that is not certain. */
export function formulaTo(formula: string, at: Where, { shift, sheet, names }: FormulaIn): string {
  const { rows, cols } = shift;
  let out = "", i = 0;
  const next = (re: RegExp): RegExpExecArray | null => { re.lastIndex = i; const m = re.exec(formula); if (m) i = re.lastIndex; return m; };
  const row = (n: number, fixed: string): number => {
    if (at.rule && !fixed) { if (n !== at.rule.from && !rows.still) throw cannotSave(FOLLOWS); return n - at.rule.from + at.rule.to; }
    if (rows.isGone(n)) throw cannotSave(USED);
    return rows.to(n);
  };
  const col = (letters: string, fixed: string): string => {
    const n = colOf(letters.toUpperCase());
    if (at.rule && !fixed && !cols.still) throw cannotSave(FOLLOWS);
    if (cols.isGone(n)) throw cannotSave(USED);
    return lettersOf(cols.to(n));
  };
  // A total under (or over) its column goes on adding up all of it when a row is put in at the edge.
  const sums = (c1: number, r1: number, c2: number, r2: number): boolean => at.col >= Math.min(c1, c2) && at.col <= Math.max(c1, c2) && (at.row > Math.max(r1, r2) || at.row < Math.min(r1, r2));
  // SUMIF and its like go through several lists row by row, so the others beside such a one must take in the same rows.
  const beside = new Set<string>();
  if (at.own && !at.rule && rows.added.length) for (const m of formula.replace(/"(?:[^"]|"")*"/g, '""').matchAll(AREAS)) if (sums(colOf(m[2].toUpperCase()), Number(m[4]), colOf(m[6].toUpperCase()), Number(m[8]))) beside.add(`${m[4]}:${m[8]}`);
  const ref = (): string | null => {
    let m = next(AREA);
    if (m) {
      const c1 = colOf(m[2].toUpperCase()), c2 = colOf(m[6].toUpperCase()), r1 = Number(m[4]), r2 = Number(m[8]);
      if (at.rule && (!m[3] || !m[7])) return `${m[1]}${col(m[2], m[1])}${m[3]}${row(r1, m[3])}:${m[5]}${col(m[6], m[5])}${m[7]}${row(r2, m[7])}`;
      const total = !at.own || !!at.rule || sums(c1, r1, c2, r2) || beside.has(`${r1}:${r2}`);
      const down = rows.span(Math.min(r1, r2), Math.max(r1, r2), total), over = cols.span(Math.min(c1, c2), Math.max(c1, c2));
      if (!down || !over) throw cannotSave(USED);
      return `${m[1]}${lettersOf(over[0])}${m[3]}${down[0]}:${m[5]}${lettersOf(over[1])}${m[7]}${down[1]}`;
    }
    m = next(CELL);
    if (m) return `${m[1]}${col(m[2], m[1])}${m[3]}${row(Number(m[4]), m[3])}`;
    m = next(COLUMNS);
    if (m) { const over = cols.span(colOf(m[2].toUpperCase()), colOf(m[4].toUpperCase())); if (!over) throw cannotSave(USED); return `${m[1]}${lettersOf(over[0])}:${m[3]}${lettersOf(over[1])}`; }
    m = next(LINES);
    if (m) { const down = rows.span(Number(m[2]), Number(m[4])); if (!down) throw cannotSave(USED); return `${m[1]}${down[0]}:${m[3]}${down[1]}`; }
    return null;
  };
  const skip = (): string | null => (next(AREA) ?? next(CELL) ?? next(COLUMNS) ?? next(LINES))?.[0] ?? null;
  while (i < formula.length) {
    let m = next(STRING);
    if (m) { out += m[0]; continue; }
    m = next(PREFIX);
    if (m) {
      const name = (m[1]?.replaceAll("''", "'") ?? m[2] ?? "").toLowerCase();
      // "First:Last!A1" goes through every sheet between two.
      if (name.includes(":")) throw cannotSave(FOLLOWS);
      out += m[0] + ((name === sheet ? ref() : skip()) ?? "");
      continue;
    }
    if (formula[i] === "[") {
      // A column of an Excel table, by its name. Such a table says itself where it stands.
      let depth = 0, k = i;
      for (; k < formula.length; k++) { const c = formula[k]; if (c === "'") k++; else if (c === "[") depth++; else if (c === "]" && --depth === 0) { k++; break; } }
      const inside = formula.slice(i, k);
      for (const word of inside.split(/[[\]]+/)) if (names.has(word.replace(/'(.)/g, "$1").replace(/^@/, "").trim().toLowerCase())) throw cannotSave("A formula in this workbook uses this column by its name.");
      out += inside; i = k;
      continue;
    }
    const r = at.own ? ref() : skip();
    if (r !== null) { out += r; continue; }
    m = next(WORD);
    if (m) { if (BLIND.test(m[0]) && !(rows.still && cols.still)) throw cannotSave(FOLLOWS); out += m[0]; continue; }
    m = next(NUMBER);
    out += m ? m[0] : formula[i++];
  }
  return out;
}
