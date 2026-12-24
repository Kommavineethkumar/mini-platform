// A sheet over cells however they are kept: names and kinds of columns, keys to reckon with, and what was typed laid over it.
// Two counts of columns are in play: `Source` counts them as the file does, a sheet as the person sees them (columns with
// nothing in them are left out).

import type { Column, FileSheet, RowRun, SheetChanges } from "../types";
import { EMPTY_TALLY, type Habits, type How, keyOf, sameHow, settle, Tally } from "./column";
import { rowsIn, without } from "./runs";
import { Work } from "./work";

/** A typed cell as the file will hold it, so it reads now as it will read when the file is opened again. */
export interface Made { text: string; tally(t: Tally, way: 1 | -1): void; key(how: How): number | null; /** Kept as text by a workbook (FileSheet.asWords). */ words?: boolean }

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
  asWords?(row: number, col: number): boolean;
  /** A table that is only being made: its columns stay when there is nothing in them, and say so when they have no name. */
  readonly fresh?: boolean;
}

/** A typed cell of a file that keeps only text. */
export const plainMade = (text: string): Made => ({ text, tally: (t, way) => t.text(text, way), key: (how) => keyOf(text, how) });

const STEP = 1024;
/** Keys are read when first asked for, a stretch of rows at a time, and kept. */
class Keys {
  private readonly stretches: (Float64Array | undefined)[] = [];
  constructor(private readonly source: Pick<Source, "rows" | "key">, private readonly col: number, readonly how: How) {}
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

interface Part { col: number; column: Column; tally: Tally; keys: Keys; runs: boolean; /** The cells of a column that came with them. */ filled?: (row: number) => Made }
const oneLine = (name: string): string => name.replace(/\s+/g, " ").trim();
const nameOf = (source: Source, col: number, shown: number): string => oneLine(source.heading(col)) || `Column ${shown + 1}`;

export class OpenSheet implements FileSheet {
  readonly columns: readonly Column[];
  readonly rows: number;
  readonly formulas: boolean;
  readonly asWords?: (row: number, col: number) => boolean;
  constructor(readonly source: Source, readonly name: string, readonly parts: readonly Part[], readonly habits: Habits, readonly notes: readonly string[], readonly whole: boolean) {
    this.columns = parts.map((p) => p.column);
    this.rows = source.rows;
    this.formulas = parts.some((p) => source.hasFormula(p.col));
    if (source.asWords) this.asWords = (row, col) => { const p = parts[col]; return !!p && row >= 0 && row < this.rows && !!source.asWords?.(row, p.col); };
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
    if (!t.filled && !source.fresh && !source.hasFormula(c) && !source.heading(c).trim()) continue;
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
    if (source.fresh && !oneLine(source.heading(col))) made.column = { ...made.column, unnamed: true };
    parts.push({ col, column: made.column, tally, keys: new Keys(source, col, made.how), runs });
  }
  return new OpenSheet(source, name, parts, habits, notes, whole);
}

/** What the person changed: cells by "row:col", and the rows and columns there are now (types.ts, SheetChanges). */
export interface Changed { cells: ReadonlyMap<string, string>; rows?: SheetChanges["rows"]; columns?: SheetChanges["columns"]; /** By the number of a new column. */ filled?: ReadonlyMap<number, Filled> }
/** The cells of a new column that came with them, one for each row of the file as it was opened. Never changed: what is typed over them is in `cells`. */
export type Filled = readonly string[];

/** The counts of the columns without the rows that were taken out, kept as long as those rows are the same. */
const counted = new WeakMap<readonly RowRun[], Map<number, Tally>>();
function tallyOf(base: OpenSheet, part: Part, rows: readonly RowRun[] | undefined, take = (r: number, t: Tally): void => base.source.tally(r, part.col, t, -1)): Tally {
  if (!rows) return part.tally;
  let known = counted.get(rows);
  if (!known) { known = new Map(); counted.set(rows, known); }
  let t = known.get(part.col);
  if (!t) {
    t = part.tally.copy();
    for (const [first, count] of without(rows, base.rows)) for (let r = first; r < first + count; r++) take(r, t);
    known.set(part.col, t);
  }
  return t;
}

// A column that came filled is read cell by cell as if each had been typed, and counted once: a table of 200,000 rows takes 200,000 cells in one step.
const filledParts = new WeakMap<Filled, Part>();
function filledPart(base: OpenSheet, col: number, cells: Filled, tally?: Tally): Part {
  const had = filledParts.get(cells);
  if (had) return had;
  const filled = (row: number): Made => base.source.made(row, col, cells[row] ?? "", EMPTY_TALLY), counted = tally ?? new Tally();
  if (!tally) for (let r = 0; r < base.rows; r++) if (cells[r]) filled(r).tally(counted, 1);
  const keys = filledKeys(base, filled, settle("", counted, base.habits, false).how), part: Part = { col, column: { name: "", kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } }, tally: counted, keys, runs: false, filled };
  filledParts.set(cells, part);
  return part;
}
const filledKeys = (base: OpenSheet, filled: (row: number) => Made, how: How): Keys => new Keys({ rows: base.rows, key: (row, _col, h) => filled(row).key(h) }, 0, how);
/** Counts what such a column holds in small steps, ahead of `withChanges`, which would do it in one go. `col` is the number it will have. */
export async function countFilled(sheet: FileSheet, col: number, cells: Filled, opts: { signal?: AbortSignal } = {}): Promise<void> {
  if (!(sheet instanceof OpenSheet) || col < sheet.parts.length) return;
  const work = new Work(opts.signal), tally = new Tally(), at = sheet.source.width + col - sheet.parts.length;
  for (let r = 0; r < sheet.rows; r++) { if ((r & 255) === 255 && work.due()) await work.rest(r / sheet.rows); if (cells[r]) sheet.source.made(r, at, cells[r], EMPTY_TALLY).tally(tally, 1); }
  filledPart(sheet, at, cells, tally);
}

/** What the person changed, over the sheet as it was opened. Inside, rows and columns go by the numbers they keep. */
class TypedSheet implements FileSheet {
  readonly columns: readonly Column[];
  readonly rows: number;
  private readonly parts: readonly (Part & { typed?: Map<number, Made> })[];
  /** The row of the file, or the new one, behind each row shown. Null: they are the same. */
  private readonly order: Int32Array | null;
  readonly asWords?: (row: number, col: number) => boolean;
  constructor(readonly base: OpenSheet, readonly changed: Changed) {
    const typed = new Map<number, Map<number, string>>(), { source } = base;
    this.order = changed.rows ? rowsIn(changed.rows) : null;
    const there = this.order ? new Set<number>() : null;
    if (there && this.order) for (const r of this.order) if (r >= base.rows) there.add(r);
    const gone = there ? new Uint8Array(base.rows) : null;
    if (gone && changed.rows) for (const [first, count] of without(changed.rows, base.rows)) gone.fill(1, first, first + count);
    const stands = (row: number): boolean => !there || (row >= base.rows ? there.has(row) : !gone?.[row]);
    let rows = base.rows;
    for (const [at, text] of changed.cells) {
      const cut = at.indexOf(":"), row = Number(at.slice(0, cut)), col = Number(at.slice(cut + 1));
      if (cut < 1 || !Number.isInteger(row) || row < 0 || !Number.isInteger(col) || col < 0 || !stands(row)) continue;
      if (row >= rows && (changed.columns || base.parts[col])) rows = row + 1;
      let column = typed.get(col);
      if (!column) { column = new Map(); typed.set(col, column); }
      // A line break is one character in a file, however the text came to be typed or pasted.
      column.set(row, text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);
    }
    this.rows = this.order ? this.order.length : rows;
    const names: readonly { col: number; name?: string }[] = changed.columns ?? base.parts.map((_, col) => ({ col }));
    this.parts = names.map(({ col: c, name: called }, shown) => {
      const had = base.parts[c], cells = had ? undefined : changed.filled?.get(c), given = called === undefined ? undefined : oneLine(called);
      // A new column stands right of everything the file has.
      const part: Part = had ?? (cells && filledPart(base, source.width + c - base.parts.length, cells)) ?? { col: source.width + c - base.parts.length, column: { name: "", kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } }, tally: EMPTY_TALLY, keys: new Keys(source, source.width, settle("", EMPTY_TALLY, base.habits, false).how), runs: false };
      const texts = typed.get(c), name = given === undefined ? part.column.name : given || `Column ${shown + 1}`, unnamed = given === undefined ? !!part.column.unnamed : !given && !!source.fresh;
      if (had && !texts && !changed.rows && name === had.column.name && unnamed === !!had.column.unnamed) return had;
      const { filled } = part, tally = tallyOf(base, part, had || filled ? changed.rows : undefined, filled && ((r, t) => filled(r).tally(t, -1))).copy(), made = new Map<number, Made>();
      for (const [row, text] of texts ?? []) {
        // What a formula worked out stays, and so does a cell typed as it already reads (its hidden decimals are not lost).
        if (had && row < base.rows && (base.formula(row, c) !== null || base.text(row, c) === text)) continue;
        const m = source.made(row, part.col, text, part.tally);
        if (row < base.rows) { if (had) source.tally(row, part.col, tally, -1); else filled?.(row).tally(tally, -1); }
        m.tally(tally, 1);
        made.set(row, m);
      }
      const { column, how } = settle(name, tally, base.habits, part.runs);
      return { ...part, column: unnamed ? { ...column, unnamed: true } : column, tally, typed: made, keys: sameHow(how, part.keys.how) ? part.keys : filled ? filledKeys(base, filled, how) : new Keys(source, part.col, how) };
    });
    this.columns = this.parts.map((p) => p.column);
    if (source.asWords) this.asWords = (row, col) => { const p = this.parts[col], r = this.at(row), m = p?.typed?.get(r); return m ? !!m.words : !!p && r >= 0 && r < base.rows && !!source.asWords?.(r, p.col); };
  }
  get name(): string { return this.base.name; }
  get formulas(): boolean { return this.base.formulas; }
  get notes(): readonly string[] { return this.base.notes; }
  get whole(): boolean { return this.base.whole; }
  private at(row: number): number { return this.order ? this.order[row] ?? -1 : row; }
  text(row: number, col: number): string {
    const p = this.parts[col], r = this.at(row);
    return p ? p.typed?.get(r)?.text ?? (r >= 0 && r < this.base.rows ? p.filled ? p.filled(r).text : this.base.source.text(r, p.col) : "") : "";
  }
  key(row: number, col: number): number | null {
    const p = this.parts[col], r = this.at(row), m = p?.typed?.get(r);
    if (m) return m.key(p.keys.how);
    return p && r >= 0 && r < this.base.rows ? p.keys.at(r) : null;
  }
  formula(row: number, col: number): string | null { const p = this.parts[col], r = this.at(row); return p && r >= 0 && r < this.base.rows ? this.base.source.formula(r, p.col) : null; }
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
  if (sheet instanceof TypedSheet && !sheet.changed.rows && !sheet.changed.columns) return new TypedSheet(sheet.base, { cells: new Map([...sheet.changed.cells, ...cells]) });
  return new TypedSheet(sheet instanceof OpenSheet ? sheet : adopt(sheet), { cells });
}

/** A sheet as it was opened, with all that was changed: cells, and which rows and columns there are. */
export function withChanges(sheet: FileSheet, changed: Changed): FileSheet {
  if (!changed.rows && !changed.columns) return withCells(sheet, changed.cells);
  return new TypedSheet(sheet instanceof OpenSheet ? sheet : adopt(sheet), changed);
}
/** The cells of a change as `withChanges` takes them. */
export const cellsOf = (change: SheetChanges): Map<string, string> => new Map(change.cells.map((c) => [`${c.row}:${c.col}`, c.text]));
