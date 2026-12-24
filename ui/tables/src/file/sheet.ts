// A sheet over cells however they are kept: names and kinds of columns, keys to reckon with, and what was typed laid over it.
// Two counts of columns are in play: `Source` counts them as the file does, a sheet as the person sees them (columns with
// nothing in them are left out).

import type { Column, FileSheet } from "../types";
import { type Habits, type How, keyOf, sameHow, settle, Tally } from "./column";
import type { Work } from "./work";

/** A typed cell as the file will hold it, so it reads now as it will read when the file is opened again. */
export interface Made { text: string; tally(t: Tally, way: 1 | -1): void; key(how: How): number | null }

/** Cells as a file keeps them. Rows count from 0 under the heading. */
export interface Source {
  readonly rows: number;
  /** Columns as in the file, up to the limit. */
  readonly width: number;
  heading(col: number): string;
  text(row: number, col: number): string;
  tally(row: number, col: number, t: Tally, way: 1 | -1): void;
  key(row: number, col: number, how: How): number | null;
  formula(row: number, col: number): string | null;
  hasFormula(col: number): boolean;
  made(row: number, col: number, text: string, t: Tally): Made;
}

/** A typed cell of a file that keeps only text. */
export const plainMade = (text: string): Made => ({ text, tally: (t, way) => t.text(text, way), key: (how) => keyOf(text, how) });

const STEP = 1024;
/** Keys are read when first asked for, a stretch of rows at a time, and kept. */
class Keys {
  private readonly stretches: (Float64Array | undefined)[] = [];
  constructor(private readonly source: Source, private readonly col: number, readonly how: How) {}
  at(row: number): number | null {
    if (this.how.kind === "text") return null;
    const i = Math.floor(row / STEP);
    let s = this.stretches[i];
    if (!s) {
      const from = i * STEP, n = Math.min(STEP, this.source.rows - from);
      s = new Float64Array(n);
      for (let r = 0; r < n; r++) s[r] = this.source.key(from + r, this.col, this.how) ?? Number.NaN;
      this.stretches[i] = s;
    }
    const k = s[row - i * STEP];
    return Number.isNaN(k) ? null : k;
  }
}

interface Part { col: number; column: Column; tally: Tally; keys: Keys; runs: boolean }
const nameOf = (source: Source, col: number, shown: number): string => source.heading(col).replace(/\s+/g, " ").trim() || `Column ${shown + 1}`;

export class OpenSheet implements FileSheet {
  readonly columns: readonly Column[];
  readonly rows: number;
  readonly formulas: boolean;
  constructor(readonly source: Source, readonly name: string, readonly parts: readonly Part[], readonly habits: Habits, readonly notes: readonly string[], readonly whole: boolean) {
    this.columns = parts.map((p) => p.column);
    this.rows = source.rows;
    this.formulas = parts.some((p) => source.hasFormula(p.col));
  }
  text(row: number, col: number): string { const p = this.parts[col]; return p && row >= 0 && row < this.rows ? this.source.text(row, p.col) : ""; }
  key(row: number, col: number): number | null { const p = this.parts[col]; return p && row >= 0 && row < this.rows ? p.keys.at(row) : null; }
  formula(row: number, col: number): string | null { const p = this.parts[col]; return p && row >= 0 && row < this.rows ? this.source.formula(row, p.col) : null; }
}

/** Whether the numbers of a column go up one by one, give or take a gap: then they number the rows, whatever the column is called. */
async function goesUp(source: Source, col: number, how: How, work: Work): Promise<boolean> {
  let last = Number.NaN, steps = 0, ones = 0;
  for (let r = 0; r < source.rows; r++) {
    if ((r & 511) === 511 && work.due()) await work.rest(1);
    const k = source.key(r, col, how);
    if (k === null) continue;
    if (!Number.isNaN(last)) { if (k <= last || !Number.isInteger(k)) return false; steps++; if (k - last === 1) ones++; if (steps > 40 && ones < steps * 0.9) return false; }
    last = k;
  }
  return steps >= 7 && ones >= steps * 0.95;
}

/** Read what every column holds. */
export async function openSheet(source: Source, name: string, work: Work, dayFirst: boolean, notes: readonly string[], whole: boolean): Promise<OpenSheet> {
  const tallies: Tally[] = [], kept: number[] = [];
  for (let c = 0; c < source.width; c++) {
    const t = new Tally();
    for (let r = 0; r < source.rows; r++) {
      source.tally(r, c, t, 1);
      if ((r & 511) === 511 && work.due()) await work.rest((c + r / source.rows) / source.width);
    }
    if (!t.filled && !source.hasFormula(c) && !source.heading(c).trim()) continue;
    kept.push(c); tallies.push(t);
  }
  // One column that can only be read one way settles the others of its file.
  const sum = (f: (t: Tally) => number): number => tallies.reduce((n, t) => n + f(t), 0);
  const day = sum((t) => Math.sign(t.onlyDay - t.onlyMonth));
  const habits: Habits = { comma: sum((t) => Math.sign(t.onlyComma - t.onlyPoint)) > 0, dayFirst: day ? day > 0 : dayFirst };
  const parts: Part[] = [];
  for (const [i, col] of kept.entries()) {
    const title = nameOf(source, col, i), tally = tallies[i];
    let made = settle(title, tally, habits, false), runs = false;
    if (made.column.kind === "number" && made.column.adds && !made.column.look.decimals) {
      runs = await goesUp(source, col, made.how, work);
      if (runs) made = settle(title, tally, habits, true);
    }
    parts.push({ col, column: made.column, tally, keys: new Keys(source, col, made.how), runs });
  }
  return new OpenSheet(source, name, parts, habits, notes, whole);
}

/** What was typed, over the sheet it was typed on. */
class TypedSheet implements FileSheet {
  readonly columns: readonly Column[];
  readonly rows: number;
  private readonly parts: readonly (Part & { typed?: Map<number, Made> })[];
  constructor(readonly base: OpenSheet, readonly cells: ReadonlyMap<string, string>) {
    const typed = new Map<number, Map<number, string>>();
    let rows = base.rows;
    for (const [at, text] of cells) {
      const cut = at.indexOf(":"), row = Number(at.slice(0, cut)), col = Number(at.slice(cut + 1));
      if (cut < 1 || !Number.isInteger(row) || row < 0 || !base.parts[col]) continue;
      if (row >= rows) rows = row + 1;
      let column = typed.get(col);
      if (!column) { column = new Map(); typed.set(col, column); }
      // A line break is one character in a file, however the text came to be typed or pasted.
      column.set(row, text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);
    }
    this.rows = rows;
    this.parts = base.parts.map((part, c) => {
      const texts = typed.get(c);
      if (!texts) return part;
      const tally = part.tally.copy(), made = new Map<number, Made>();
      for (const [row, text] of texts) {
        // What a formula worked out stays, and so does a cell typed as it already reads (its hidden decimals are not lost).
        if (row < base.rows && (base.formula(row, c) !== null || base.text(row, c) === text)) continue;
        const m = base.source.made(row, part.col, text, part.tally);
        if (row < base.rows) base.source.tally(row, part.col, tally, -1);
        m.tally(tally, 1);
        made.set(row, m);
      }
      const { column, how } = settle(part.column.name, tally, base.habits, part.runs);
      return { ...part, column, tally, typed: made, keys: sameHow(how, part.keys.how) ? part.keys : new Keys(base.source, part.col, how) };
    });
    this.columns = this.parts.map((p) => p.column);
  }
  get name(): string { return this.base.name; }
  get formulas(): boolean { return this.base.formulas; }
  get notes(): readonly string[] { return this.base.notes; }
  get whole(): boolean { return this.base.whole; }
  text(row: number, col: number): string { return this.parts[col]?.typed?.get(row)?.text ?? this.base.text(row, col); }
  key(row: number, col: number): number | null {
    const p = this.parts[col], m = p?.typed?.get(row);
    if (m) return m.key(p.keys.how);
    return p && row >= 0 && row < this.base.rows ? p.keys.at(row) : null;
  }
  formula(row: number, col: number): string | null { return this.base.formula(row, col); }
}

/** A sheet from elsewhere (a test's, say), taken as text. */
function adopt(sheet: FileSheet): OpenSheet {
  const source: Source = {
    rows: sheet.rows, width: sheet.columns.length, heading: (c) => sheet.columns[c]?.name ?? "", text: (r, c) => sheet.text(r, c),
    tally: (r, c, t, way) => t.text(sheet.text(r, c), way), key: (r, c, how) => keyOf(sheet.text(r, c), how),
    formula: (r, c) => sheet.formula(r, c), hasFormula: () => sheet.formulas, made: (_r, _c, text) => plainMade(text),
  };
  const habits: Habits = { comma: false, dayFirst: true };
  const parts = sheet.columns.map((column, col) => {
    const tally = new Tally();
    for (let r = 0; r < sheet.rows; r++) source.tally(r, col, tally, 1);
    return { col, column, tally, keys: new Keys(source, col, settle(column.name, tally, habits, false).how), runs: false };
  });
  return new OpenSheet(source, sheet.name, parts, habits, sheet.notes, sheet.whole);
}

/** The sheet as it reads with these cells typed over it: "row:col" to text, and rows from `sheet.rows` on are new ones. */
export function withCells(sheet: FileSheet, cells: ReadonlyMap<string, string>): FileSheet {
  if (!cells.size) return sheet;
  if (sheet instanceof TypedSheet) return new TypedSheet(sheet.base, new Map([...sheet.cells, ...cells]));
  return new TypedSheet(sheet instanceof OpenSheet ? sheet : adopt(sheet), cells);
}
