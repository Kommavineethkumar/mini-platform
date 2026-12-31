// The cells of one sheet of a workbook, kept small: numbers and places in lists of text, a stretch of rows at a time, so 200,000
// rows of 20 columns fit in the memory of a few pictures. Also what a typed text becomes in such a sheet, which is what a save
// writes and what the person sees before it.

import type { How, NumberLook, Tally } from "./column";
import { keyOf } from "./column";
import { decimalsOf, type Format, toMs, toSerial } from "./formats";
import type { Peek } from "./heading";
import { peekText } from "./heading";
import { MAX_ROWS } from "./limits";
import type { Raw } from "../types";
import type { Made, Source } from "./sheet";
import { askedNumber } from "./typed";
import { onlyWritten, readClock, readNumber, readWhen, readYesNo } from "./values";
import { colOf, lettersOf } from "./xml";

export const NONE = 0, NUMBER = 1, SHARED = 2, OWN = 3, YESNO = 4, ERROR = 5;
/** A formula whose result is not in the file. */
export const UNKNOWN = 6;
const TYPE = 7, FORMULA = 8, STYLE = 4;

const STEP = 1024;
interface Block { value: Float64Array; meta: Uint32Array; formula?: Uint32Array }

/** What a workbook knows of its styles: a format for each, and which cells of a protected sheet may be changed. */
export interface Styles { formats: readonly Format[]; open: readonly boolean[] }

/** A formula that stands for many cells: written once, at `row` and `col`, and meant for the others by where they are. */
interface Shared { text: string; row: number; col: number }

export class Cells {
  private readonly blocks: (Block | undefined)[][] = [];
  /** The row of the file, from 1, of each row kept. */
  readonly rowOf: number[] = [];
  readonly formulas: (string | Shared)[] = [""];
  readonly own: string[] = [];
  private readonly ownAt = new Map<string, number>();
  readonly formulaCols = new Set<number>();
  /** Cells under one they are joined with, by `row * STEP + col`: only the first of joined cells shows. */
  readonly under = new Set<number>();
  width = 0;
  unknown = 0;
  constructor(readonly shared: readonly string[], readonly formats: readonly Format[]) {}

  private block(row: number, col: number): Block {
    let column = this.blocks[col];
    if (!column) { column = []; this.blocks[col] = column; }
    const i = row >> 10;
    let b = column[i];
    if (!b) { b = { value: new Float64Array(STEP), meta: new Uint32Array(STEP) }; column[i] = b; }
    return b;
  }
  put(row: number, col: number, type: number, style: number, value: number, formula: number): void {
    const b = this.block(row, col), i = row & (STEP - 1);
    b.value[i] = value; b.meta[i] = type | (formula ? FORMULA : 0) | (style << STYLE);
    if (formula) { b.formula ??= new Uint32Array(STEP); b.formula[i] = formula; this.formulaCols.add(col); }
    if (type !== NONE && col >= this.width) this.width = col + 1;
  }
  /** Text that is in this sheet only. The same text is kept once while there are few of them. */
  keep(text: string): number {
    const had = this.ownAt.get(text);
    if (had !== undefined) return had;
    const i = this.own.push(text) - 1;
    if (this.ownAt.size < 50_000) this.ownAt.set(text, i);
    return i;
  }
  clear(row: number, col: number): void { const b = this.blocks[col]?.[row >> 10]; if (b) b.meta[row & (STEP - 1)] = 0; }

  private meta(row: number, col: number): number { return this.blocks[col]?.[row >> 10]?.meta[row & (STEP - 1)] ?? 0; }
  type(row: number, col: number): number { return this.meta(row, col) & TYPE; }
  style(row: number, col: number): number { return this.meta(row, col) >>> STYLE; }
  isFormula(row: number, col: number): boolean { return (this.meta(row, col) & FORMULA) !== 0; }
  value(row: number, col: number): number { return this.blocks[col]?.[row >> 10]?.value[row & (STEP - 1)] ?? 0; }
  format(row: number, col: number): Format { return this.formats[this.style(row, col)] ?? this.formats[0]; }

  /** The words of a cell that holds words. */
  words(row: number, col: number): string {
    const type = this.type(row, col), i = this.value(row, col);
    return type === SHARED ? this.shared[i] ?? "" : type === OWN || type === ERROR ? this.own[i] ?? "" : "";
  }
  text(row: number, col: number): string {
    const type = this.type(row, col);
    if (type === NONE || type === UNKNOWN) return "";
    if (type === NUMBER) return this.format(row, col).show(this.value(row, col));
    if (type === YESNO) return this.value(row, col) ? "TRUE" : "FALSE";
    return type === ERROR ? this.words(row, col) : this.format(row, col).words(this.words(row, col));
  }
  formula(row: number, col: number): string | null {
    if (!this.isFormula(row, col)) return null;
    const f = this.formulas[this.blocks[col]?.[row >> 10]?.formula?.[row & (STEP - 1)] ?? 0];
    return typeof f === "string" ? f : moved(f.text, this.rowOf[row] - f.row, col - f.col);
  }
  cover(row: number, col: number): void { this.under.add(row * STEP + col); }
  mark(row: number, col: number, formula: number): void {
    const b = this.block(row, col), i = row & (STEP - 1);
    b.meta[i] |= FORMULA; b.formula ??= new Uint32Array(STEP); b.formula[i] = formula; this.formulaCols.add(col);
  }
}

/** A formula as it reads some rows down and columns across: B2*C2 becomes B5*C5, and $B$2 stays. */
export function moved(formula: string, rows: number, cols: number): string {
  if (!rows && !cols) return formula;
  return formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|[A-Za-z_\\$][\w.$]*[(!]?|\[[^\]]*\]/g, (word) => {
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/.exec(word);
    if (!m) return word;
    const col = colOf(m[2].toUpperCase()) + (m[1] ? 0 : cols), row = Number(m[4]) + (m[3] ? 0 : rows);
    return col < 0 || row < 1 ? "#REF!" : `${m[1]}${lettersOf(col)}${m[3]}${row}`;
  });
}

// ---------------------------------------------------------------------------------------------- what a typed text becomes

/** A cell as it will be stored. `words` is written as text whatever it looks like, so "=1+1" stays four characters. */
export type Stored = { is: "nothing" } | { is: "number"; value: number } | { is: "yesno"; value: number } | { is: "words"; value: string };

/** What a stored number adds to its column. */
function tallyNumber(t: Tally, value: number, f: Format, way: 1 | -1): void {
  if (f.is === "date") { if (value >= 0 && value < 2_958_466) t.date(f.timed && !Number.isInteger(value), way); else t.other(false, way); return; }
  if (f.is === "time") { t.other(false, way); return; }
  const look: NumberLook = f;
  // A third has no end: six of its digits are enough, but not for a figure that only begins there.
  t.number(look, f.decimals >= 0 ? f.decimals : Math.min(Math.abs(value) < 1e-3 ? 9 : 6, decimalsOf(value)), way, !value);
}
function keyNumber(value: number, f: Format, how: How, since1904: boolean): number | null {
  if (how.kind === "date") return f.is === "date" && value >= 0 && value < 2_958_466 ? toMs(value, since1904) : null;
  if (how.kind !== "number" || (f.is !== "number" && f.is !== "text")) return null;
  if (how.noPercent && f.sign === "%") return null;
  // "12%" is stored as 0.12 and reckoned with as 12, the figure that is read.
  return f.percent ? Number((value * 100).toPrecision(15)) : value;
}

/** Rows under the heading `head` (-1: none), as the column maker and the save see them. */
export class XlsxCells implements Source {
  readonly rows: number;
  private readonly above = new Map<number, number>();
  constructor(readonly cells: Cells, readonly head: number, readonly base: number, readonly since1904: boolean, private readonly dayFirst: boolean, private readonly colStyle: (col: number) => number) {
    this.rows = Math.min(MAX_ROWS, cells.rowOf.length - base);
  }
  get width(): number { return this.cells.width; }
  heading(col: number): string { return this.head < 0 ? "" : this.cells.text(this.head, col); }
  text(row: number, col: number): string { return this.cells.text(row + this.base, col); }
  formula(row: number, col: number): string | null { return this.cells.formula(row + this.base, col); }
  joined(row: number, col: number): boolean { return this.cells.under.size > 0 && this.cells.under.has((row + this.base) * STEP + col); }
  hasFormula(col: number): boolean { return this.cells.formulaCols.has(col); }
  tally(row: number, col: number, t: Tally, way: 1 | -1): void {
    const r = row + this.base, type = this.cells.type(r, col);
    if (type === NONE || type === UNKNOWN) return;
    if (type === NUMBER) tallyNumber(t, this.cells.value(r, col), this.cells.format(r, col), way);
    else if (type === YESNO) t.yesNo(way);
    else if (type === ERROR) t.other(true, way);
    else t.text(this.cells.words(r, col), way);
  }
  key(row: number, col: number, how: How): number | null {
    const r = row + this.base, type = this.cells.type(r, col);
    if (type === NONE || type === UNKNOWN || type === ERROR || how.kind === "text") return null;
    if (type === NUMBER) return keyNumber(this.cells.value(r, col), this.cells.format(r, col), how, this.since1904);
    if (type === YESNO) return how.kind === "yesno" ? this.cells.value(r, col) : null;
    return keyOf(this.cells.words(r, col), how);
  }

  raw(row: number, col: number): Raw {
    const r = row + this.base, type = this.cells.type(r, col);
    return type === NONE ? null : type === NUMBER ? this.cells.value(r, col) : type === YESNO ? this.cells.value(r, col) === 1 : type === ERROR || type === UNKNOWN ? undefined : this.cells.words(r, col);
  }

  /** The style a cell is written with: its own, also where that is the plain one (0) of a cell with something in it. */
  styleFor(row: number, col: number): number { return row < this.rows && this.cells.type(row + this.base, col) !== NONE ? this.cells.style(row + this.base, col) : this.styleNear(row, col); }
  /** Its own where it has one, else that of the cell above it in the table, else of the one below, else its column's. */
  styleNear(row: number, col: number): number {
    const own = row < this.rows ? this.cells.style(row + this.base, col) : 0;
    if (own) return own;
    const from = Math.min(row, this.rows);
    if (from === this.rows) { const known = this.above.get(col); if (known !== undefined) return known; }
    let style = 0;
    const last = Math.max(0, from - 5000);
    for (let r = from - 1; r >= last && !style; r--) if (this.cells.type(r + this.base, col) !== NONE) { style = this.cells.style(r + this.base, col); break; }
    if (!style && from < this.rows) for (let r = from + 1; r < Math.min(this.rows, from + 50) && !style; r++) style = this.cells.style(r + this.base, col);
    style ||= this.colStyle(col);
    if (from === this.rows) this.above.set(col, style);
    return style;
  }

  /** A cell whose look says nothing against a number: a day or a share of 100 would then read as something else. */
  private plain(row: number, col: number): boolean { const f = this.cells.format(row + this.base, col); return (f.is === "number" || f.is === "text") && !f.percent; }
  asWords(row: number, col: number): boolean {
    const type = this.cells.type(row + this.base, col);
    return (type === SHARED || type === OWN) && !this.cells.isFormula(row + this.base, col) && this.plain(row, col);
  }

  /** What the text is stored as: as Excel would take it, but only where that shows what was typed. */
  store(row: number, col: number, typed: string, t: Tally): Stored {
    const asked = askedNumber(typed);
    if (asked !== null) return { is: "number", value: asked };
    const text = typed.trim();
    if (!text) return { is: "nothing" };
    const f = this.cells.formats[this.styleFor(row, col)] ?? this.cells.formats[0], was = row < this.rows ? this.cells.type(row + this.base, col) : NONE;
    const words: Stored = { is: "words", value: typed };
    const yes = readYesNo(text);
    if (yes !== null && (was === YESNO || (t.asYesNo > 0 && t.asYesNo >= t.asText))) return { is: "yesno", value: yes };
    if (f.is === "text") return words;
    if (f.is === "date") {
      const when = readWhen(text), ms = when && ((f.dayFirst ?? this.dayFirst) ? when.day ?? when.month : when.month ?? when.day);
      const serial = ms === null ? -1 : toSerial(ms, this.since1904);
      return serial >= (this.since1904 ? 0 : 1) ? { is: "number", value: serial } : words;
    }
    if (f.is === "time") { const clock = readClock(text); return clock === null ? words : { is: "number", value: clock }; }
    // A column that keeps its figures as text, such as codes, goes on doing so.
    if (was !== NUMBER && t.asText > t.asNumber) return words;
    const num = readNumber(text);
    if (!num || onlyWritten(text)) return words;
    if (f.percent) return num.sign === "" || num.sign === "%" ? { is: "number", value: Number((num.n / 100).toPrecision(15)) } : words;
    // "€50" in a column of dollars would turn into $50.
    return num.sign === "" || num.sign === f.sign.replace(/\s/g, "") ? { is: "number", value: num.n } : words;
  }

  made(row: number, col: number, typed: string, t: Tally): Made {
    // A cell that turns into a number keeps its own look, so it is shown in that and not in the look of its neighbours.
    const own = askedNumber(typed) !== null && row < this.rows, s = this.store(row, col, typed, t), f = this.cells.formats[own ? this.cells.style(row + this.base, col) : this.styleFor(row, col)] ?? this.cells.formats[0], since = this.since1904;
    if (s.is === "nothing") return { text: "", tally: () => undefined, key: () => null };
    if (s.is === "yesno") return { text: s.value ? "TRUE" : "FALSE", tally: (n, way) => n.yesNo(way), key: (how) => (how.kind === "yesno" ? s.value : null), raw: s.value === 1 };
    if (s.is === "number") return { text: f.show(s.value), tally: (n, way) => tallyNumber(n, s.value, f, way), key: (how) => keyNumber(s.value, f, how, since), raw: s.value };
    return { text: f.words(s.value), tally: (n, way) => n.text(s.value, way), key: (how) => keyOf(s.value, how), raw: s.value, words: (f.is === "number" || f.is === "text") && !f.percent };
  }
}

/** A cell for the choice of the heading row. */
export function peekCell(cells: Cells, row: number, col: number): Peek {
  const type = cells.type(row, col);
  if (type === NONE) return { text: "", kind: "" };
  if (type === UNKNOWN) return { text: "?", kind: "" };
  const text = cells.text(row, col);
  if (type === ERROR) return { text, kind: "" };
  if (type === YESNO) return { text, kind: "yesno" };
  if (type !== NUMBER) return peekText(text);
  const is = cells.format(row, col).is;
  return { text, kind: is === "date" || is === "time" ? "date" : "number" };
}
