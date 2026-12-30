// Columns that work themselves out, in a workbook. Saving: everything else first (xlsxShape.ts), then a real formula with its result
// in every row, so that the column goes on working in Excel; or the results alone, where Excel would come to others (work/formula.ts
// says where). Opening: formulas of that kind are known again, and their columns go on working here.

import type { Column, SheetChanges, Work } from "../types";
import { formulasOf, whyValues, workOf } from "../work/formula";
import { type Cells, leadOf, reckon } from "../work/reckon";
import { usesOf } from "../work/terms";
import { cannotSave } from "./limits";
import { cellsOf, type OpenSheet, type TypedSheet, withChanges } from "./sheet";
import type { Work as Turns } from "./work";
import type { Book, BookSheet } from "./xlsx";
import type { XlsxCells } from "./xlsxCells";
import { type Edit, type Edits, editSheet, saveBook } from "./xlsxSave";
import { dropChain, reshape, type Where } from "./xlsxShape";
import { colOf, eachTag, escapeAttr, inside, lettersOf, setAttr, tags } from "./xml";
import { type NewPart, pack } from "./zip";

/** Rows whose look is compared with that of their style. */
const LOOK = 5_000;
const STYLES = "xl/styles.xml";
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
const alike = (a: unknown, b: number | string | null): boolean => (typeof a === "number" && typeof b === "number" ? near(a, b) : (a ?? "") === (b ?? ""));

/** Why a sheet's column cannot be worked out here at all, or null. */
export const tooLong = (at: BookSheet, change: SheetChanges): string | null => (at.more && change.columns?.some((c) => c.work) ? "Only the first 200,000 rows of this sheet are open, so a column can't be worked out for all of them." : null);

/** The styles of a workbook, and more like one of them with another number format. */
class Dressed {
  private readonly made = new Map<string, number>();
  private readonly forms: string[] = [];
  private readonly ids = new Map<string, number>([["General", 0]]);
  private readonly had: string[];
  private readonly fresh: string[] = [];
  constructor(private readonly xml: string) {
    const list = tags(xml, "cellXfs")[0], all = list ? inside(xml, list) : "";
    this.had = tags(all, "xf").map((t) => all.slice(t.from, t.to));
  }
  /** The style that is `style` in all but its number format. */
  as(style: number, code: string): number {
    const key = `${style} ${code}`, known = this.made.get(key), like = this.had[style] ?? this.had[0];
    if (known !== undefined || !like) return known ?? 0;
    let id = this.ids.get(code);
    if (id === undefined) {
      id = Math.max(163, ...tags(this.xml, "numFmt").map((t) => Number(t.attrs.numFmtId) || 0)) + 1 + this.forms.length;
      this.ids.set(code, id); this.forms.push(code);
    }
    const open = like.indexOf(">") + 1, tag = setAttr(setAttr(like.slice(0, open), "numFmtId", String(id)), "applyNumberFormat", "1"), at = this.had.length + this.fresh.push(tag + like.slice(open)) - 1;
    this.made.set(key, at);
    return at;
  }
  /** The part with them in it, or null when there are none. */
  done(): string | null {
    if (!this.fresh.length) return null;
    const pre = /<([\w.-]+:)?styleSheet[\s>]/.exec(this.xml)?.[1] ?? "", count = (whole: string, open: number, n: number): string => setAttr(whole.slice(0, open), "count", String(n));
    let out = eachTag(this.xml, "cellXfs", (t, whole) => { const open = t.open - t.from, end = whole.lastIndexOf("</"); return count(whole, open, this.had.length + this.fresh.length) + whole.slice(open, end) + this.fresh.join("") + whole.slice(end); });
    if (!this.forms.length) return out;
    const first = (this.ids.get(this.forms[0]) as number), more = this.forms.map((f, i) => `<${pre}numFmt numFmtId="${first + i}" formatCode="${escapeAttr(f)}"/>`).join(""), list = tags(out, "numFmts")[0];
    if (list && !list.empty) return eachTag(out, "numFmts", (t, whole) => { const open = t.open - t.from, end = whole.lastIndexOf("</"); return count(whole, open, tags(whole, "numFmt").length + this.forms.length) + whole.slice(open, end) + more + whole.slice(end); });
    if (list) out = out.slice(0, list.from) + out.slice(list.to);
    // They stand before everything else in this part.
    const top = tags(out, "styleSheet")[0];
    return `${out.slice(0, top.open)}<${pre}numFmts count="${this.forms.length}">${more}</${pre}numFmts>${out.slice(top.open)}`;
  }
}

export async function saveWorked(book: Book, changes: readonly SheetChanges[], turns: Turns): Promise<Uint8Array> {
  let now = book, left = [...changes], bytes: Uint8Array | null = null;
  for (const index of new Set(changes.map((c) => c.sheet))) {
    const at = await now.sheet(index), mine = changes.filter((c) => c.sheet === index), change: SheetChanges = { ...mine.find((c) => c.rows || c.columns), sheet: index, cells: mine.flatMap((c) => c.cells) }, columns = change.columns ?? at.sheet.columns.map((c, col) => ({ col, name: c.name, work: c.work }));
    if (!columns.some((c) => c.work)) continue;
    const no = tooLong(at, change);
    if (no) throw cannotSave(no);
    const works = new Set(columns.filter((c) => c.work).map((c) => c.col)), own = columns.length === at.sheet.columns.length && columns.every((c, i) => c.col === i && c.name === at.sheet.columns[i].name);
    const whole = { ...change, columns }, { part } = book.sheets[index];
    let done = false;
    const first = await reshape(now, { sheet: index, cells: change.cells.filter((c) => !works.has(c.col)), ...(change.rows ? { rows: change.rows } : {}), ...(own ? {} : { columns: columns.map(({ col, name }) => ({ col, name })) }) }, turns, false,
      async (where, edits, parts) => { done = true; await addResults(now, at, whole, where, edits, parts, turns); });
    bytes = first.bytes;
    if (!done) {
      // Rows or columns moved: the results go in once everything is in its new place.
      const moved = await book.again(bytes), edits: Edits = new Map(), parts = new Map<string, NewPart | null>();
      await addResults(moved, at, whole, first.where, edits, parts, turns);
      if (edits.size) { parts.set(part, await editSheet(moved, at, part, edits, turns, () => null)); bytes = moved.zip.with(parts); }
    }
    now = await book.again(bytes);
    left = left.filter((c) => c.sheet !== index);
  }
  return !bytes ? saveBook(book, changes, turns) : left.length ? saveBook(now, left, turns) : bytes;
}

/** Puts a cell for every result among the changed ones, and the styles they need among the parts. `at`: the sheet as it was. */
async function addResults(book: Book, at: BookSheet, change: SheetChanges, where: Where, edits: Edits, parts: Map<string, NewPart | null>, turns: Turns): Promise<void> {
  const now = withChanges(at.sheet, { ...change, cells: cellsOf(change) }) as TypedSheet, { cells: source } = at, known = at.sheet.parts.length, { formats } = source.cells;
  const from: Cells = { column: (c) => now.columns[c], key: (r, c) => now.key(r, c), text: (r, c) => now.text(r, c) };
  // The places of the rows that are in the file, and the line each is on.
  const lines = Array.from({ length: now.rows }, (_, r) => where.line(now.at(r))), rows: number[] = [];
  for (let r = 0; r < lines.length; r++) if (lines[r] > 0) rows.push(r);
  if (!rows.length) return;
  const letters = (c: number): string => lettersOf(where.col(now.ids[c])), spot = { letters, first: lines[rows[0]], last: lines[rows[rows.length - 1]] };
  const dressed = new Dressed(book.zip.has(STYLES) ? await book.zip.whole(STYLES) : "");
  /** The style a result starts from: that of its own cell, or of the column that leads in the same row. */
  const styleAt = (c: number, row: number, deep = 0): number => {
    const id = now.ids[c], w = now.columns[c]?.work;
    if (id !== undefined && id < known && !(w && !at.sheet.columns[id].work && !deep)) return source.styleNear(row, at.sheet.parts[id].col);
    return w && deep < 20 ? styleAt(leadOf(w, from), row, deep + 1) : 0;
  };
  for (const [c, column] of now.columns.entries()) {
    const w = column.work, col = where.col(now.ids[c]), old = at.sheet.parts[now.ids[c]];
    if (!w) continue;
    const plain = whyValues(w, from, (r, x) => now.raw?.(r, x), rows) !== null, code = now.code(c), says = plain ? null : formulasOf(w, from, spot);
    const fits = new Map<number, boolean>(), styles = rows.map((r) => styleAt(c, now.at(r)));
    // Only how it looks hangs on this, so some of the rows are enough.
    for (const [i, r] of rows.slice(0, LOOK).entries()) {
      const f = formats[styles[i]] ?? formats[0], v = now.value(r, c);
      if (fits.get(styles[i]) !== false && v !== null) fits.set(styles[i], typeof v === "number" ? f.is === "number" && f.show(v) === now.text(r, c) : f.is === "number" && f.words(v) === v);
    }
    for (const [i, r] of rows.entries()) {
      if ((i & 511) === 511 && turns.due()) await turns.rest(0);
      const v = now.value(r, c), formula = says?.(lines[r]) ?? null, row = now.at(r), here = old && row < source.rows ? source.formula(row, old.col) : null;
      // What stands there already says the same.
      if (!where.moved && old && row < source.rows && formula !== null && here === formula && alike(source.raw(row, old.col), v)) continue;
      let line = edits.get(lines[r]);
      if (!line) { line = new Map<number, Edit>(); edits.set(lines[r], line); }
      line.set(col, { stored: { is: "worked", formula, value: v }, style: fits.get(styles[i]) === false ? dressed.as(styles[i], code) : styles[i], isNew: true, over: true, name: column.name });
    }
  }
  const styles = dressed.done();
  if (styles !== null) parts.set(STYLES, await pack(styles));
  await dropChain(book.zip, parts);
}

/** The columns of a sheet whose every cell is a formula as it is written above, with the result it has here. */
export async function worksIn(sheet: OpenSheet, source: XlsxCells, turns: Turns): Promise<OpenSheet> {
  const found = new Map<number, Work>(), { parts } = sheet, last = source.rows - 1, lineOf = (r: number): number => source.cells.rowOf[r + source.base];
  const from: Cells = { column: (c): Column | undefined => sheet.columns[c], key: (r, c) => sheet.key(r, c), text: (r, c) => sheet.text(r, c) };
  const placeOf = (letters: string): number => { const col = colOf(letters); return parts.findIndex((p) => p.col === col); };
  for (const [c, p] of parts.entries()) {
    const first = source.rows && source.hasFormula(p.col) ? source.formula(0, p.col) : null, w = first === null ? null : workOf(first, placeOf, from);
    if (!w || usesOf(w).some((x) => x < 0 || x === c)) continue;
    const value = reckon(w, from, function* () { for (let r = 0; r <= last; r++) yield r; }), says = formulasOf(w, from, { letters: (x) => lettersOf(parts[x].col), first: lineOf(0), last: lineOf(last) });
    let same = true;
    for (let r = 0; r <= last && same; r++) {
      same = source.formula(r, p.col) === says(lineOf(r)) && alike(source.raw(r, p.col), value(r));
      if ((r & 511) === 511 && turns.due()) await turns.rest(1);
    }
    if (same) found.set(c, w);
  }
  return found.size ? sheet.with(found) : sheet;
}
