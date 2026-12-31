// What the person changed in one file: cells, and which rows and columns there are. Every step can be taken back and put again, also
// past a save, because the file as it was opened stays the ground everything is worked out from. Three things follow from the steps:
// what each sheet shows, what to hand `TableFile.save`, and what is not saved yet. Rows and columns go by the numbers they keep
// (@mini/tables, SheetChanges); `rowAt` and `placeOf` go between those and the places on screen. Pure.
import type { FileSheet, RowRun, SheetChanges, Work } from "@mini/tables";
import { countRows, put, rowsIn, runsOf, within, type Filled, usesOf, workTo } from "./parts";

export type Cells = ReadonlyMap<string, string>;
export interface Typed { sheet: number; row: number; col: number; text: string }
/** One column, by the number it keeps, and how it works itself out if it does. */
export interface Named { col: number; name: string; work?: Work }
/** The rows and columns of a sheet, where they are not the file's own. */
export interface Shape { rows?: readonly RowRun[]; columns?: readonly Named[] }
interface CellStep { sheet: number; key: string; before: string | undefined; after: string | undefined }
interface Step { cells: CellStep[]; shapes: { sheet: number; before: Shape | undefined; after: Shape | undefined }[]; /** What to look at after it was taken back or put again. */ at: { sheet: number; row: number; col: number }; high: ReadonlyMap<number, number> }
interface State { cells: ReadonlyMap<number, Cells>; shapes: ReadonlyMap<number, Shape> }
/** What a save writes. */
export type Mark = State;

export const cellKey = (row: number, col: number): string => `${row}:${col}`;
export const cellAt = (key: string): { row: number; col: number } => { const i = key.indexOf(":"); return { row: Number(key.slice(0, i)), col: Number(key.slice(i + 1)) }; };
/** Steps kept to take back. The changes themselves are never dropped. */
const MAX_STEPS = 1000;
const NONE: Cells = new Map();
const NOTHING: State = { cells: new Map(), shapes: new Map() };

/** What a sheet of a file on disk would have to become: the unsaved changes, told in that file's own numbers (keep.ts, Draft). */
export interface Unsaved { cells: Typed[]; rows: Record<string, number>; shapes: Record<string, Shape> }

/** Numbers of `a` that are not among those of `b`. */
function minus(a: readonly RowRun[], b: readonly RowRun[]): number[] {
  const there = [...b].sort((x, y) => x[0] - y[0]), out: number[] = [];
  let i = 0;
  for (const [first, count] of [...a].sort((x, y) => x[0] - y[0])) {
    for (let r = first; r < first + count;) {
      while (i < there.length && there[i][0] + there[i][1] <= r) i++;
      const next = there[i];
      if (next && next[0] <= r) r = next[0] + next[1]; else { const stop = Math.min(first + count, next ? next[0] : Number.POSITIVE_INFINITY); for (; r < stop; r++) out.push(r); }
    }
  }
  return out;
}
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export class Edits {
  private now = new Map<number, Map<string, string>>();
  private shapes = new Map<number, Shape>();
  private saved: State = NOTHING;
  private done: Step[] = [];
  private undone: Step[] = [];
  /** The first number no row or column ever had, for each sheet: a new one never gets that of another that was taken out. */
  private high = new Map<number, number>();
  /** The same for what is on disk, or on its way there. */
  private kept = new Map<number, number>();

  /** `base` is the sheet as the file has it. It is asked only for sheets that were read. */
  constructor(private readonly base: (sheet: number) => FileSheet | undefined, /** The sheet as it reads now. */ private readonly shown?: (sheet: number) => FileSheet | undefined) {}

  /** What a sheet shows over the file, by `cellKey`. */
  cells(sheet: number): Cells { return this.now.get(sheet) ?? NONE; }
  shape(sheet: number): Shape | undefined { return this.shapes.get(sheet); }
  /** All of it, as `withChanges` takes it. */
  changed(sheet: number): { cells: Cells; filled?: ReadonlyMap<number, Filled> } & Shape { const filled = this.fills.get(sheet); return { cells: this.cells(sheet), ...this.shapes.get(sheet), ...(filled ? { filled } : {}) }; }
  /** Cells that came with a new column, by its number. No other column ever gets that number, so they stay for Undo and Redo. */
  private fills = new Map<number, Map<number, Filled>>();
  /** What a cell says when nothing was typed over it, or undefined where there is no such cell. */
  private given(sheet: number, row: number, col: number): string | undefined {
    const base = this.base(sheet);
    if (!base || row >= base.rows) return undefined;
    return col < base.columns.length ? base.text(row, col) : this.fills.get(sheet)?.get(col)?.[row] ?? "";
  }
  /** The cells that came with these columns and that nobody typed over. */
  private *filled(sheet: number, columns: Iterable<number>, over: Cells): Generator<Typed> {
    const own = this.base(sheet)?.rows ?? 0;
    for (const col of columns) { const cells = this.fills.get(sheet)?.get(col); if (cells) for (let row = 0; row < own; row++) if (cells[row] && !over.has(cellKey(row, col))) yield { sheet, row, col, text: cells[row] }; }
  }
  /** About how many cells a draft would hold. Counting them costs nothing, writing them down does. */
  weight(): number {
    let n = 0;
    for (const [sheet, m] of this.now) n += m === this.saved.cells.get(sheet) ? 0 : m.size;
    for (const [sheet, of] of this.fills) { const there = new Set(this.named(sheet, this.saved).map((c) => c.col)); for (const { col } of this.columns(sheet)) if (!there.has(col)) n += of.get(col)?.length ?? 0; }
    return n;
  }
  /** Columns at the end that come with their cells, as one step. Numbers are from `newColumn`; `typed` is for rows the file did not have. */
  bring(sheet: number, columns: readonly { col: number; name: string; cells: Filled }[], typed: readonly Typed[] = []): boolean {
    let of = this.fills.get(sheet);
    if (!of) { of = new Map(); this.fills.set(sheet, of); }
    for (const c of columns) of.set(c.col, c.cells);
    return this.reshape(sheet, { columns: [...this.columns(sheet), ...columns.map(({ col, name }) => ({ col, name }))] }, { row: 0, col: columns[0]?.col ?? 0 }, typed);
  }
  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }
  /** The newest step, to ask about later. */
  get last(): object | undefined { return this.done.at(-1); }
  /** Was this step taken back, and not done again? */
  tookBack(step: object | undefined): boolean { return !!step && this.undone.some((x) => x === step); }

  private standing(sheet: number, s: State): readonly RowRun[] {
    const rows = s.shapes.get(sheet)?.rows;
    if (rows) return rows;
    let n = this.base(sheet)?.rows ?? 0;
    for (const key of (s.cells.get(sheet) ?? NONE).keys()) n = Math.max(n, cellAt(key).row + 1);
    return [[0, n]];
  }
  private named(sheet: number, s: State): readonly Named[] { return s.shapes.get(sheet)?.columns ?? (this.base(sheet)?.columns ?? []).map((c, col) => ({ col, name: c.unnamed ? "" : c.name, ...(c.work ? { work: c.work } : {}) })); }
  private get state(): State { return { cells: this.now, shapes: this.shapes }; }

  /** The rows there are now, and the columns with their names. */
  rows(sheet: number): readonly RowRun[] { return this.standing(sheet, this.state); }
  columns(sheet: number): readonly Named[] { return this.named(sheet, this.state); }
  /** The number of the row that stands at a place, or -1. */
  rowAt(sheet: number, place: number): number {
    let at = 0;
    for (const [first, count] of this.rows(sheet)) { if (place < at + count) return first + place - at; at += count; }
    return -1;
  }
  placeOf(sheet: number, row: number): number {
    let at = 0;
    for (const [first, count] of this.rows(sheet)) { if (row >= first && row < first + count) return at + row - first; at += count; }
    return -1;
  }

  private original(sheet: number, key: string): string {
    const at = cellAt(key);
    return this.given(sheet, at.row, at.col) ?? "";
  }
  /** A number for a new row: past all there were. */
  private fresh(sheet: number, standing = this.rows(sheet)): number { return standing.reduce((n, [first, count]) => Math.max(n, first + count), Math.max(this.high.get(sheet) ?? 0, this.kept.get(sheet) ?? 0, this.base(sheet)?.rows ?? 0)); }

  private do(cells: CellStep[], at: Step["at"], shapes: Step["shapes"] = []): void {
    const high = new Map(this.high);
    // One map for each sheet, however many cells: a paste of thousands copies it once.
    this.lay(cells, "after");
    for (const x of shapes) this.set(x.sheet, x.after);
    for (const sheet of new Set([...cells, ...shapes].map((x) => x.sheet))) this.high.set(sheet, this.fresh(sheet));
    this.done.push({ cells, at, high, shapes });
    if (this.done.length > MAX_STEPS) this.done.shift();
    this.undone = [];
  }
  private lay(cells: readonly CellStep[], side: "before" | "after"): void {
    const list = side === "before" ? [...cells].reverse() : cells, maps = new Map<number, Map<string, string>>();
    for (const c of list) {
      let m = maps.get(c.sheet);
      if (!m) { m = new Map(this.cells(c.sheet)); maps.set(c.sheet, m); }
      const text = c[side];
      if (text === undefined) m.delete(c.key); else m.set(c.key, text);
    }
    for (const [sheet, m] of maps) this.now.set(sheet, m);
  }
  private set(sheet: number, shape: Shape | undefined): void { if (shape && (shape.rows || shape.columns)) this.shapes.set(sheet, shape); else this.shapes.delete(sheet); }

  private steps(typed: readonly Typed[]): CellStep[] {
    const step = new Map<string, CellStep>();
    for (const t of typed) {
      const key = cellKey(t.row, t.col), at = `${t.sheet} ${key}`, had = step.get(at), before = had ? had.before : this.cells(t.sheet).get(key);
      // Typed back to what the file says: no change is left. An added row keeps its empty cell, or the row would go.
      const after = this.given(t.sheet, t.row, t.col) === t.text ? undefined : t.text;
      if (before === after) step.delete(at); else step.set(at, { sheet: t.sheet, key, before, after });
    }
    return [...step.values()];
  }

  /** One step of the person's: any number of cells, taken back together. False when nothing is different. */
  type(typed: readonly Typed[]): boolean {
    const cells = this.steps(typed);
    if (!cells.length) return false;
    this.do(cells, { sheet: cells[0].sheet, ...cellAt(cells[0].key) });
    return true;
  }
  /** The same by the places on screen. Rows past the last one are new. `names`: what the first columns are called from now on, new ones among them. */
  typeAt(sheet: number, cells: readonly { row: number; col: number; text: string }[], names?: readonly string[]): boolean {
    const rows = this.rows(sheet), n = countRows(rows), most = cells.reduce((m, c) => Math.max(m, c.row), 0), before = this.shapes.get(sheet), had = this.columns(sheet);
    const columns = names ? [...names.map((name, i) => (had[i] ? { ...had[i], name } : { col: this.newColumn(sheet), name })), ...had.slice(names.length)] : had;
    const numbers = before?.rows ? rowsIn(rows) : null, next = this.fresh(sheet), plain = !numbers && next === n;
    const typed = cells.filter((c) => columns[c.col]).map((c) => ({ sheet, row: c.row >= n ? next + c.row - n : numbers ? numbers[c.row] : c.row, col: columns[c.col].col, text: c.text }));
    const grown = !plain && most >= n;
    if (!grown && !names) return this.type(typed);
    const first = typed[0];
    this.do(this.steps(typed), { sheet, row: first?.row ?? 0, col: first?.col ?? 0 }, [{ sheet, before, after: { ...before, ...(grown ? { rows: [...rows, [next, most - n + 1] as const] } : {}), ...(names ? { columns } : {}) } }]);
    return true;
  }

  /** Which rows and columns there are, as one step. */
  reshape(sheet: number, next: Shape, at: { row: number; col: number }, typed: readonly Typed[] = []): boolean {
    const before = this.shapes.get(sheet), after = { ...before, ...next };
    if (same(before ?? {}, after)) return this.type(typed);
    this.do(this.steps(typed), { sheet, ...at }, [{ sheet, before, after }]);
    return true;
  }
  /** Rows, columns and cells kept from last time. `came`: the new columns had come with their cells, and do so again. */
  restore(sheet: number, shape: Shape, cells: readonly Typed[], came: boolean): boolean {
    const base = this.base(sheet), wide = base?.columns.length ?? 0, own = base?.rows ?? 0, of = new Map<number, string[]>();
    if (came) for (const c of shape.columns ?? []) if (c.col >= wide) of.set(c.col, new Array<string>(own).fill(""));
    const typed = of.size ? cells.filter((c) => { const into = c.row < own ? of.get(c.col) : undefined; if (into) into[c.row] = c.text; return !into; }) : cells;
    if (of.size) this.fills.set(sheet, new Map([...(this.fills.get(sheet) ?? []), ...of]));
    return this.reshape(sheet, shape, { row: 0, col: 0 }, typed);
  }
  /** What a sheet's rows would be without some, by their numbers. */
  without(sheet: number, rows: ReadonlySet<number>): RowRun[] { return runsOf(rowsIn(this.rows(sheet)).filter((r) => !rows.has(r))); }
  /** What they would be with a new one beside another, or at the end, and its number. */
  with(sheet: number, beside: { row: number; below: boolean } | null): { rows: RowRun[]; row: number } {
    const rows = this.rows(sheet), row = this.fresh(sheet), place = beside ? this.placeOf(sheet, beside.row) : -1;
    return { rows: put(rows, place < 0 || !beside ? countRows(rows) : place + (beside.below ? 1 : 0), row), row };
  }
  /** What they would be with `count` new ones right under another, and the number of the first; the others follow it. */
  under(sheet: number, row: number, count: number): { rows: RowRun[]; first: number } {
    const all = rowsIn(this.rows(sheet)), first = this.fresh(sheet), place = this.placeOf(sheet, row) + 1;
    return { rows: runsOf([...all.subarray(0, place), ...Array.from({ length: count }, (_, i) => first + i), ...all.subarray(place)]), first };
  }
  /** A number for a new column. */
  newColumn(sheet: number): number { const n = Math.max(this.lastColumn.get(sheet) ?? 0, this.base(sheet)?.columns.length ?? 0, ...this.columns(sheet).map((c) => c.col + 1)); this.lastColumn.set(sheet, n + 1); return n; }
  private lastColumn = new Map<number, number>();

  /** Takes the last step back. Says where it was, so the view can show it. */
  undo(): { sheet: number; row: number; col: number } | null {
    const step = this.done.pop();
    if (!step) return null;
    const stood = this.placeOf(step.at.sheet, step.at.row);
    this.lay(step.cells, "before");
    for (const x of step.shapes) this.set(x.sheet, x.before);
    this.high = new Map(step.high);
    this.undone.push(step);
    return this.where(step, stood);
  }
  redo(): { sheet: number; row: number; col: number } | null {
    const step = this.undone.pop();
    if (!step) return null;
    const stood = this.placeOf(step.at.sheet, step.at.row);
    this.lay(step.cells, "after");
    for (const x of step.shapes) this.set(x.sheet, x.after);
    for (const sheet of new Set([...step.cells, ...step.shapes].map((x) => x.sheet))) this.high.set(sheet, this.fresh(sheet));
    this.done.push(step);
    return this.where(step, stood);
  }
  /** Where on screen a step was. A row that is gone again was where the one after it is now: at `stood`, the place it had until now. */
  private where({ at: { sheet, row, col } }: Step, stood: number): { sheet: number; row: number; col: number } {
    let place = this.placeOf(sheet, row);
    if (place < 0 && stood >= 0) place = Math.max(0, Math.min(stood, countRows(this.rows(sheet)) - 1));
    if (place < 0) { place = 0; let n = 0; for (const [first, count] of this.rows(sheet)) { if (first <= row) place = n + Math.max(0, Math.min(count - 1, row - first)); n += count; } }
    return { sheet, row: place, col: Math.max(0, this.columns(sheet).findIndex((c) => c.col === col)) };
  }

  /** A sheet's cells that differ from the file on disk, among the rows and columns there are, as they are now. */
  private differing(sheet: number): Typed[] {
    const now = this.cells(sheet), was = this.saved.cells.get(sheet) ?? NONE, out: Typed[] = [];
    if (now === was) return out;
    const rows = this.shapes.get(sheet)?.rows || this.saved.shapes.get(sheet)?.rows ? this.rows(sheet) : null, columns = this.shapes.get(sheet)?.columns, there = columns && new Set(columns.map((c) => c.col)), stands = rows ? within(rows) : () => true;
    for (const key of new Set([...now.keys(), ...was.keys()])) {
      const at = cellAt(key), text = now.get(key) ?? this.original(sheet, key);
      if (text !== (was.get(key) ?? this.original(sheet, key)) && stands(at.row) && (!there || there.has(at.col))) out.push({ sheet, ...at, text });
    }
    return out;
  }
  private sheets(): number[] { return [...new Set([...this.now.keys(), ...this.saved.cells.keys(), ...this.shapes.keys(), ...this.saved.shapes.keys()])]; }
  /** The cells that differ from the file on disk, as they are now. */
  unsaved(): Typed[] { return this.sheets().flatMap((sheet) => this.differing(sheet)); }

  private blank(sheet: number, row: number, s: State): boolean {
    const cells = s.cells.get(sheet) ?? NONE;
    return !this.named(sheet, s).some(({ col }) => (cells.get(cellKey(row, col)) ?? this.given(sheet, row, col) ?? "").trim());
  }
  /** How many things are not saved: a cell, a row or a column each count as one. Nothing when there is nothing to save. */
  count(): number {
    // Asked for every time the screen is drawn, and one press can change 100,000 cells.
    if (this.counted?.saved === this.saved && this.is(this.counted.mark)) return this.counted.n;
    const n = this.counting();
    this.counted = { mark: { cells: new Map(this.now), shapes: new Map(this.shapes) }, saved: this.saved, n };
    return n;
  }
  private counted: { mark: Mark; saved: Mark; n: number } | null = null;
  private counting(): number {
    let n = 0;
    for (const sheet of this.sheets()) {
      n += this.differing(sheet).length;
      if (this.shapes.get(sheet)?.rows !== this.saved.shapes.get(sheet)?.rows) {
        const now = this.rows(sheet), was = this.standing(sheet, this.saved), own = this.base(sheet)?.rows ?? 0;
        // An added row counts by its cells. One that was saved away and is back again has none that differ, and is one thing to save.
        const come = minus(now, was), told = come.length ? new Set(this.differing(sheet).map((c) => c.row)) : null;
        n += minus(was, now).filter((r) => r < own || !this.blank(sheet, r, this.saved)).length + come.filter((r) => r < own || (!told?.has(r) && !this.blank(sheet, r, this.state))).length;
      }
      if (this.shapes.get(sheet)?.columns !== this.saved.shapes.get(sheet)?.columns) {
        const says = (c: Named): [number, string] => [c.col, `${c.name}\n${JSON.stringify(c.work)}`], now = new Map(this.columns(sheet).map(says)), was = new Map(this.named(sheet, this.saved).map(says));
        for (const col of new Set([...now.keys(), ...was.keys()])) if (now.get(col) !== was.get(col)) n++;
      }
    }
    return n;
  }

  /**
   * Which columns that were taken out can't be worked with any more from what a file holds: it never had the column, or has it without
   * what was typed there or without the rows that came since. Null when no column works with one that is gone.
   */
  private lost(sheet: number, was: State, columns: readonly Named[]): ((col: number) => boolean) | null {
    const there = new Set(columns.map((c) => c.col)), gone = new Set(columns.flatMap((c) => (c.work ? usesOf(c.work).filter((x) => !there.has(x)) : [])));
    if (!gone.size) return null;
    const had = new Set(this.named(sheet, was).map((c) => c.col)), stood = within(this.standing(sheet, was)), stands = within(this.rows(sheet)), now = this.cells(sheet), first = was.cells.get(sheet) ?? NONE, out = new Set([...gone].filter((c) => !had.has(c)));
    for (const key of new Set([...now.keys(), ...first.keys()])) {
      const { row, col } = cellAt(key);
      if (gone.has(col) && !out.has(col) && stands(row) && (now.get(key) ?? this.original(sheet, key)) !== (stood(row) ? first.get(key) ?? this.original(sheet, key) : "")) out.add(col);
    }
    // A row that was brought back says again what the first file had there.
    if (out.size < gone.size) for (const row of minus(this.rows(sheet), this.standing(sheet, was))) for (const col of gone) if (this.given(sheet, row, col)) out.add(col);
    return (col) => out.has(col);
  }

  /** What a save writes of one sheet, its rows and columns as `shape` has them. New rows without a cell are not written, unless they are `asked` about. */
  change(sheet: number, shape = this.shapes.get(sheet), asked = false): SheetChanges | null {
    const base = this.base(sheet), own = base?.rows ?? 0, all = this.cells(sheet), there = shape?.columns && new Set(shape.columns.map((c) => c.col));
    // What was worked out from a column that was taken out, and that the file does not have as it read here, is written as it reads: whoever writes the file never hears of that column.
    const lost = shape?.columns && this.lost(sheet, NOTHING, shape.columns), loose = lost && shape?.columns ? shape.columns.flatMap((c, i) => (c.work && usesOf(c.work).some(lost) ? [i] : [])) : [];
    const wanted = loose.length && shape?.columns ? shape.columns.map((c, i) => (loose.includes(i) ? { col: c.col, name: c.name } : c)) : shape?.columns, columns = wanted && !same(wanted, this.named(sheet, NOTHING)) ? wanted : undefined;
    let list = [...all].map(([key, text]) => ({ ...cellAt(key), text })).filter((c) => !there || there.has(c.col));
    const now = loose.length && !asked ? this.shown?.(sheet) : undefined;
    if (now) {
      const width = base?.columns.length ?? 0, cols = new Set(loose.map((i) => shape?.columns?.[i].col));
      list = list.filter((c) => !cols.has(c.col));
      for (const [place, row] of rowsIn(this.rows(sheet)).entries()) for (const i of loose) { const text = now.text(place, i), col = shape?.columns?.[i].col; if (col !== undefined && (text || (row < own && col < width))) list.push({ row, col, text }); }
    }
    if (this.fills.has(sheet) && !asked) for (const { row, col, text } of this.filled(sheet, there ?? [], all)) list.push({ row, col, text });
    list.sort((a, b) => a.row - b.row || a.col - b.col);
    if (!shape?.rows) {
      const last = list.reduce((n, c) => (c.text ? Math.max(n, c.row) : n), own - 1), cells = list.filter((c) => c.row <= last);
      return cells.length || columns ? { sheet, cells, ...(columns ? { columns } : {}) } : null;
    }
    const holds = new Set(list.filter((c) => c.text.trim()).map((c) => c.row)), rows = asked ? shape.rows : runsOf([...rowsIn(shape.rows)].filter((r) => r < own || holds.has(r))), stand = new Set(rowsIn(rows));
    const cells = list.filter((c) => stand.has(c.row)), moved = !same(rows, own ? [[0, own]] : []);
    return cells.length || columns || moved ? { sheet, cells, ...(moved ? { rows } : {}), ...(columns ? { columns } : {}) } : null;
  }
  /** Everything that differs from the file as it was opened, for `TableFile.save`. */
  changes(): SheetChanges[] { return [...new Set([...this.now.keys(), ...this.shapes.keys()])].sort((a, b) => a - b).map((sheet) => this.change(sheet)).filter((c): c is SheetChanges => !!c); }

  /** What is not saved, in the numbers of the file on disk: a file saved here has its new rows and columns in it by now. */
  draft(): Unsaved {
    const out: Unsaved = { cells: [], rows: {}, shapes: {} };
    for (const sheet of this.sheets()) {
      const base = this.base(sheet), own = base?.rows ?? 0, cells = this.differing(sheet), was = this.saved, first = was.cells.get(sheet) ?? NONE;
      if (!base) continue;
      const grown = [...first.keys()].some((k) => cellAt(k).row >= own), shape = this.shapes.get(sheet), then = was.shapes.get(sheet);
      if (!grown && !then && !shape) { if (cells.length) { out.cells = out.cells.concat(cells); out.rows[sheet] = own; } continue; }
      // A row with nothing left in it, once its cells or a column went, is no row when the file is read again.
      const kept = then?.columns && new Set(then.columns.map((c) => c.col)), fewer = !!kept && base.columns.some((_, c) => !kept.has(c));
      const touched = new Set([...first.keys()].map((k) => cellAt(k).row)), onDisk = [...rowsIn(this.standing(sheet, was))].filter((r) => (r < own && !fewer && !touched.has(r)) || !this.blank(sheet, r, was)), rowOf = new Map(onDisk.map((r, i) => [r, i]));
      const before = this.named(sheet, was), colOf = new Map(before.map((c, i) => [c.col, i])), columns = this.columns(sheet), text = (row: number, col: number): string => this.cells(sheet).get(cellKey(row, col)) ?? this.given(sheet, row, col) ?? "";
      let row = onDisk.length, col = before.length;
      const rows: number[] = [], again: Typed[] = [], back = columns.filter((c) => !colOf.has(c.col)).map((c) => c.col);
      for (const c of columns) if (!colOf.has(c.col)) colOf.set(c.col, col++);
      for (const r of rowsIn(this.rows(sheet))) {
        // A row, or a column, that is in the file as it was opened and not in the one on disk is brought back with all it says.
        const missing = !rowOf.has(r);
        if (missing) rowOf.set(r, row++);
        rows.push(rowOf.get(r) as number);
        for (const c of missing ? columns.map((x) => x.col) : back) { const t = text(r, c); if (t) again.push({ sheet, row: r, col: c, text: t }); }
      }
      const stands = within(this.rows(sheet)), now = new Map([...again, ...cells.filter((c) => stands(c.row))].map((c) => [cellKey(c.row, c.col), c])), runs = runsOf(rows), lost = this.lost(sheet, was, columns), next = columns.map((c) => ({ col: colOf.get(c.col) as number, name: c.name, ...(c.work && usesOf(c.work).every((x) => colOf.has(x) && !lost?.(x)) ? { work: workTo(c.work, (x) => colOf.get(x) as number) } : {}) }));
      // What was worked out from a column that is not in the file any more is brought back as it reads, and so is what was typed or added there and never saved.
      for (const [i, c] of columns.entries()) if (c.work && !next[i].work) for (const [place, r] of rowsIn(this.rows(sheet)).entries()) now.set(cellKey(r, c.col), { sheet, row: r, col: c.col, text: this.shown?.(sheet)?.text(place, i) ?? "" });
      const sheetCells = [...now.values()].map((c) => ({ ...c, row: rowOf.get(c.row) as number, col: colOf.get(c.col) as number })), made: Shape = {};
      if (!same(runs, row ? [[0, row]] : [])) made.rows = runs;
      // A file that was saved here has the results in it, and need not know any more how they came about.
      if (!same(next, before.map((c, i) => ({ col: i, name: c.name })))) made.columns = next;
      if (!sheetCells.length && !made.rows && !made.columns) continue;
      out.cells = out.cells.concat(sheetCells); out.rows[sheet] = onDisk.length;
      if (made.rows || made.columns) out.shapes[sheet] = made;
    }
    return out;
  }

  /** How many columns the file on disk has. */
  savedWidth(sheet: number): number { return this.named(sheet, this.saved).length; }
  /** Whether nothing was changed since this mark. */
  is(mark: Mark): boolean { const { cells, shapes } = this.state, alike = <T>(a: ReadonlyMap<number, T>, b: ReadonlyMap<number, T>): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v); return alike(cells, mark.cells) && alike(shapes, mark.shapes); }

  /** What a save writes, to be told to `wasSaved` once it is on disk: the person may type on meanwhile. */
  mark(): Mark { for (const [sheet, n] of this.high) this.kept.set(sheet, Math.max(n, this.kept.get(sheet) ?? 0)); return { cells: new Map(this.now), shapes: new Map(this.shapes) }; }
  /** The file on disk now holds this mark. Returns the one before it, for taking the save back. */
  wasSaved(mark: Mark): Mark { const before = this.saved; this.saved = mark; return before; }

  /** Back to what is on disk, as one step that can be taken back. */
  leave(): boolean {
    const typed: CellStep[] = [], sheets = this.sheets().filter((s) => this.shapes.get(s) !== this.saved.shapes.get(s));
    for (const sheet of this.sheets()) {
      const now = this.cells(sheet), was = this.saved.cells.get(sheet) ?? NONE;
      if (now !== was) for (const key of new Set([...now.keys(), ...was.keys()])) if (now.get(key) !== was.get(key)) typed.push({ sheet, key, before: now.get(key), after: was.get(key) });
    }
    if (!typed.length && !sheets.length) return false;
    const [first] = typed;
    this.do(typed, first ? { sheet: first.sheet, ...cellAt(first.key) } : { sheet: sheets[0], row: 0, col: 0 }, sheets.map((sheet) => ({ sheet, before: this.shapes.get(sheet), after: this.saved.shapes.get(sheet) })));
    return true;
  }
}
