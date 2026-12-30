// Excel workbooks (.xlsx): what is in the archive, its styles and its sheets. A sheet is read when it is asked for.

import { type FileSheet, TableError, type TableFile } from "../types";
import { builtIn, type Format, makeFormat, toSerial } from "./formats";
import { findHeading, LOOKED_AT } from "./heading";
import { cannotSave, damaged, leftOut, MAX_COLS, MAX_ROWS, passedOver, tooBig } from "./limits";
import { eachCell, eachRow, MAX_HELD, readRows, runsOf } from "./rows";
import { type OpenSheet, openSheet } from "./sheet";
import { readWhen } from "./values";
import type { Work } from "./work";
import { type Attrs, cellText, inside, type Range, rangeOf, tags } from "./xml";
import { Cells, ERROR, NONE, NUMBER, OWN, peekCell, SHARED, type Styles, UNKNOWN, XlsxCells, YESNO } from "./xlsxCells";
import { reshape } from "./xlsxShape";
import { saveWorked, tooLong, worksIn } from "./xlsxWorks";
import { Zip } from "./zip";

/** Unpacked. A sheet is read as it is unpacked and not kept, the shared words are. */
export const MAX_SHEET = 1024 * 1024 * 1024;
const MAX_WORDS = 256 * 1024 * 1024;
const MAX_STRINGS = 5_000_000;

/** LibreOffice writes a plain yes or no as a formula, though no one worked it out. */
export const isConstant = (formula: string): boolean => /^\s*(?:TRUE|FALSE)\(\)\s*$/.test(formula);

/** A piece cut from a long text can keep all of it in memory; one that was joined does not. */
const own = (s: string): string => (s.length > 12 ? ` ${s}`.slice(1) : s);

const WORKBOOK = "xl/workbook.xml";
const KIND = { sheet: "/worksheet", words: "/sharedStrings", styles: "/styles", table: "/table" } as const;

export interface Rel { id: string; type: string; part: string }
/** What a part points at inside the archive. Pointers out of it are never followed, and one that leads nowhere is no pointer. */
export async function relsOf(zip: Zip, part: string): Promise<Rel[]> {
  const cut = part.lastIndexOf("/") + 1, dir = part.slice(0, cut), file = `${dir}_rels/${part.slice(cut)}.rels`;
  if (!zip.has(file)) return [];
  const out: Rel[] = [];
  for (const { attrs } of tags(await zip.whole(file), "Relationship")) {
    if (/^external$/i.test(attrs.TargetMode ?? "") || !attrs.Id || !attrs.Target) continue;
    const path: string[] = attrs.Target.startsWith("/") ? [] : dir.split("/").filter(Boolean);
    for (const step of attrs.Target.split("/")) { if (step === "..") path.pop(); else if (step && step !== ".") path.push(step); }
    const to = path.join("/");
    if (zip.has(to)) out.push({ id: attrs.Id, type: attrs.Type ?? "", part: to });
  }
  return out;
}

export interface SheetPart { name: string; part: string; /** Its place among all sheets, hidden ones too: how the workbook's own names count. */ place: number }
export interface TablePart { part: string; ref: Range; heading: boolean; totals: boolean }

/** A sheet as read, with what a save needs to know. */
export interface BookSheet { sheet: OpenSheet; cells: XlsxCells; tables: readonly TablePart[]; /** Cells that Excel joined, by the lines of the file. */ joins: readonly Range[]; more: boolean; /** Cells past the last column that is opened. */ wider: boolean; protected: boolean }

export class Book {
  readonly sheets: SheetPart[] = [];
  since1904 = false;
  /** The file asks for its formulas to be worked out again: the results in it may be older than its figures. */
  stale = false;
  styles: Styles = { formats: [], open: [] };
  private words: Promise<string[]> | undefined;
  private readonly read = new Map<number, Promise<BookSheet>>();
  private wordsPart: string | undefined;

  /** No list says which cells hold formulas, so one may be taken away. */
  readonly loose: boolean;

  constructor(readonly zip: Zip, private readonly work: Work, private readonly dayFirst: boolean) { this.loose = !zip.has("xl/calcChain.xml"); }

  /** The same workbook from other bytes: part of what was changed is in them already. */
  async again(bytes: Uint8Array): Promise<Book> { const book = new Book(new Zip(bytes), this.work.quiet(), this.dayFirst); await book.open(); return book; }

  async open(): Promise<void> {
    const { zip } = this;
    const types = zip.has("[Content_Types].xml") ? await zip.whole("[Content_Types].xml") : "";
    if (/macroEnabled/i.test(types) || zip.has("xl/vbaProject.bin")) throw new TableError("not-a-table", "This file can run macros, so it is not opened here. Save a copy as .xlsx in Excel, then open that file.");
    const book = await zip.whole(WORKBOOK), rels = await relsOf(zip, WORKBOOK);
    this.since1904 = tags(book, "workbookPr").some((t) => /^(?:1|true)$/i.test(t.attrs.date1904 ?? ""));
    this.stale = tags(book, "calcPr").some((t) => /^(?:1|true)$/i.test(t.attrs.fullCalcOnLoad ?? ""));
    for (const [place, { attrs }] of tags(book, "sheet").entries()) {
      const id = Object.entries(attrs).find(([k]) => /:id$/.test(k))?.[1], rel = rels.find((r) => r.id === id);
      // Sheets that only hold a chart have no cells, and a hidden sheet was hidden by someone.
      if (!rel?.type.endsWith(KIND.sheet) || /^(?:hidden|veryHidden)$/i.test(attrs.state ?? "")) continue;
      this.sheets.push({ name: attrs.name || `Sheet ${place + 1}`, part: rel.part, place });
    }
    if (!this.sheets.length) throw new TableError("not-a-table", "This file has no sheet with a table on it.");
    this.wordsPart = rels.find((r) => r.type.endsWith(KIND.words))?.part;
    const styles = rels.find((r) => r.type.endsWith(KIND.styles))?.part;
    this.styles = readStyles(styles ? await zip.whole(styles) : "", this.since1904, this.dayFirst);
  }

  /** One sheet, read once. A reading that failed or was stopped is not kept. */
  sheet(index: number): Promise<BookSheet> {
    const had = this.read.get(index);
    if (had) return had;
    const part = this.sheets[index];
    if (!part) return Promise.reject(new TableError("not-a-table", "This file has no such sheet."));
    const now = this.load(part);
    this.read.set(index, now);
    now.catch(() => this.read.delete(index));
    return now;
  }

  private async sharedWords(): Promise<string[]> {
    const { zip, work } = this, part = this.wordsPart, out: string[] = [];
    if (!part) return out;
    const total = zip.sizeOf(part) || 1;
    let held = "", pre: string | undefined, seen = 0;
    /** Takes every whole string from what is held, and leaves the rest. */
    const take = (last: boolean): void => {
      if (pre === undefined) {
        const m = /<([A-Za-z_][\w.-]*:)?sst(?=[\s/>])/.exec(held);
        if (!m) { if (last || held.length > 65_536) throw damaged(); return; }
        if (/<!DOCTYPE|<!ENTITY/i.test(held.slice(0, m.index))) throw damaged();
        pre = m[1] ?? "";
      }
      const open = `<${pre}si`, close = `</${pre}si>`;
      let done = 0;
      for (let p = held.indexOf(open); p >= 0; p = held.indexOf(open, done)) {
        const gt = held.indexOf(">", p), empty = held.charCodeAt(gt - 1) === 47, e = gt < 0 ? -1 : empty ? gt : held.indexOf(close, gt);
        if (e < 0) { done = p; break; }
        out.push(empty ? "" : own(cellText(runsOf(held, gt + 1, e, pre))));
        done = empty ? gt + 1 : e + close.length;
      }
      if (out.length > MAX_STRINGS) throw tooBig();
      held = held.slice(done);
      if (held.length > MAX_HELD) throw damaged();
    };
    let waiting: string[] = [], size = 0;
    for await (const s of zip.text(part, MAX_WORDS)) {
      waiting.push(s); size += s.length; seen += s.length;
      if (size < Math.max(1 << 16, held.length)) continue;
      held += waiting.join(""); waiting = []; size = 0;
      take(false);
      if (work.due()) await work.rest(seen / total);
    }
    held += waiting.join("");
    take(true);
    return out;
  }

  private async load(at: SheetPart): Promise<BookSheet> {
    const { zip, work, since1904, styles } = this;
    work.check();
    const total = zip.sizeOf(at.part) || 1, words = this.wordsPart ? zip.sizeOf(this.wordsPart) : 0;
    // The shares of the work, from measuring: words are quicker to read than cells, and the columns come last.
    const first = this.words ? 0 : 0.8 * words / (words + 2 * total);
    work.part(0, first);
    if (!this.words) { this.words = this.sharedWords(); this.words.catch(() => { this.words = undefined; }); }
    const cells = new Cells(await this.words, styles.formats);
    work.part(first, 0.85);

    const limit = MAX_ROWS + 25, colStyles: { from: number; to: number; style: number }[] = [], hiddenCols: { from: number; to: number }[] = [];
    let last = 0, more = false, wider = false, hidden: number[] = [], seen = 0, tail = "", pre = "";
    const sharedAt = new Map<string, number>(), arrays: { range: Range; formula: number }[] = [];
    const cellsOfRow = (s: string, from: number, to: number, line: number): void => {
      const row = cells.rowOf.length;
      let filled = false;
      const put: number[] = [];
      eachCell(s, from, to, pre, (c) => {
        if (c.col >= MAX_COLS) { if (c.v >= 0 || c.is >= 0) wider = true; return; }
        let formula = 0, type = NONE, value = 0;
        if (c.f >= 0 && !(this.loose && isConstant(s.slice(c.f, c.fEnd)))) {
          const a = c.fAttrs as Attrs, text = c.fEnd > c.f ? cellText(s.slice(c.f, c.fEnd)) : "", group = a.t === "shared" ? a.si ?? "" : undefined;
          if (group !== undefined && !text) formula = sharedAt.get(group) ?? 0;
          if (!formula) {
            formula = cells.formulas.push(group !== undefined && text ? { text, row: line, col: c.col } : own(text)) - 1;
            if (group !== undefined && text) sharedAt.set(group, formula);
          }
          const range = a.t === "array" || a.t === "dataTable" ? rangeOf(a.ref) : null;
          if (range && (range.r1 !== range.r2 || range.c1 !== range.c2) && arrays.length < 1000) arrays.push({ range, formula });
        }
        if (c.type === "inlineStr") {
          const text = c.is >= 0 ? cellText(runsOf(s, c.is, c.isEnd, pre)) : "";
          if (text) { type = OWN; value = cells.keep(own(text)); }
        } else if (c.v >= 0 && c.vEnd > c.v) {
          const v = s.slice(c.v, c.vEnd);
          if (c.type === "s") { const i = Number(v); if (cells.shared[i]) { type = SHARED; value = i; } }
          else if (c.type === "b") { type = YESNO; value = v.trim() === "1" || v.trim() === "true" ? 1 : 0; }
          else if (c.type === "e") { type = ERROR; value = cells.keep(cellText(v)); }
          else if (c.type === "str") { const text = cellText(v); if (text) { type = OWN; value = cells.keep(own(text)); } }
          else if (c.type === "d") { const when = readWhen(v.replace(/\.\d+/, "")); if (when?.day != null) { type = NUMBER; value = toSerial(when.day, since1904); } else { type = OWN; value = cells.keep(cellText(v)); } }
          else { value = Number(v); type = NUMBER; if (!Number.isFinite(value) || !v.trim()) { type = v.trim() ? OWN : NONE; value = type === OWN ? cells.keep(cellText(v)) : 0; } }
        } else if (formula && c.type !== "str") { type = UNKNOWN; cells.unknown++; }
        if (type === NONE && !formula && !c.style) return;
        if (type !== NONE) filled = true;
        cells.put(row, c.col, type, c.style, value, formula);
        put.push(c.col);
      });
      // A row with only borders, colours or formulas that came to nothing is not a row of the table yet.
      if (filled) cells.rowOf.push(line); else for (const c of put) cells.clear(row, c);
    };
    await readRows(zip.text(at.part, MAX_SHEET), {
      head: (text) => {
        for (const { attrs } of tags(text, "col")) {
          const at = { from: Number(attrs.min) - 1, to: Number(attrs.max) - 1 };
          if (attrs.style && colStyles.length < 1000) colStyles.push({ ...at, style: Number(attrs.style) | 0 });
          if (/^(?:1|true)$/i.test(attrs.hidden ?? "") && hiddenCols.length < 1000) hiddenCols.push(at);
        }
      },
      rows: async (s, from, to, prefix) => {
        pre = prefix;
        // Whole rows, a few at a time: a stretch is a quarter of a million characters, which is well inside one turn.
        last = eachRow(s, from, to, pre, last, (r) => {
          if (r.empty) return true;
          if (cells.rowOf.length >= limit) { more = true; return false; }
          const before = cells.rowOf.length;
          cellsOfRow(s, r.open, r.innerEnd, r.row);
          if (cells.rowOf.length > before && /\shidden="(?:1|true)"/.test(s.slice(r.from, r.open))) hidden.push(before);
          return true;
        });
        seen += to - from;
        if (work.due()) await work.rest(seen / total);
        return !more;
      },
      tail: (text) => { tail = text; },
    });

    const isProtected = tags(tail, "sheetProtection").some((t) => /^(?:1|true)$/i.test(t.attrs.sheet ?? ""));
    const tables: TablePart[] = [];
    for (const rel of (await relsOf(zip, at.part)).filter((r) => r.type.endsWith(KIND.table))) {
      const table = tags(await zip.whole(rel.part), "table")[0], ref = rangeOf(table?.attrs.ref);
      if (ref) tables.push({ part: rel.part, ref, heading: table.attrs.headerRowCount !== "0", totals: Number(table.attrs.totalsRowCount ?? 0) > 0 });
    }
    // Every cell that an array formula fills is part of that formula, though only the first one carries it.
    let marks = 0;
    for (const { range, formula } of arrays) for (let r = lineAt(cells.rowOf, range.r1); r < cells.rowOf.length && cells.rowOf[r] <= range.r2 && marks < 1_000_000; r++)
      for (let c = range.c1; c <= Math.min(range.c2, MAX_COLS - 1); c++) { marks++; if (!cells.isFormula(r, c)) cells.mark(r, c, formula); }

    // Only the first of joined cells shows, so the others are no place to type in.
    let covered = 0;
    const joins = tags(tail, "mergeCell").flatMap(({ attrs }) => rangeOf(attrs.ref) ?? []);
    for (const range of joins) for (let r = lineAt(cells.rowOf, range.r1); r < cells.rowOf.length && cells.rowOf[r] <= range.r2 && covered < 1_000_000; r++)
      for (let c = range.c1; c <= Math.min(range.c2, MAX_COLS - 1); c++) if (cells.rowOf[r] !== range.r1 || c !== range.c1) { covered++; cells.cover(r, c); }

    const { at: head, from } = this.heading(cells, tables, tail);
    const colStyle = (col: number): number => colStyles.find((s) => col >= s.from && col <= s.to)?.style ?? 0;
    const source = new XlsxCells(cells, head, from, since1904, this.dayFirst, colStyle);
    const over = more || cells.rowOf.length - from > MAX_ROWS;
    hidden = hidden.filter((r) => r >= from);
    const notes = [...leftOut(over, wider), ...passedOver(head < 0 ? from : head)];
    if (hidden.length) notes.push(hidden.length === 1 ? "One row that is hidden in the file is shown here." : `${hidden.length.toLocaleString("en-US")} rows that are hidden in the file are shown here.`);
    const afterHidden = notes.length;
    if (cells.unknown) notes.push("Some cells are worked out by formulas that have no result yet. Open the file in Excel and save it to see them.");
    const before = notes.length;
    if (source.rows > 1 && !over && totalsRow(source, tables)) notes.push("The last row adds up the ones above it, so a total of all rows counts them twice.");
    if (isProtected) notes.push("This sheet is protected in Excel, so most of it can't be changed here.");
    work.part(0.85, 1);
    const open = await openSheet(source, at.name, work, this.dayFirst, notes, !over && !wider), sheet = open.whole ? await worksIn(open, source, work) : open;
    if (!cells.unknown && this.stale && sheet.foreign) notes.splice(before, 0, "Some cells are worked out by formulas and may be out of date. Open the file in Excel and save it to bring them up to date.");
    // Known only now: a hidden column with nothing in it is no column of the table.
    const cols = open.parts.filter(({ col }) => hiddenCols.some((h) => col >= h.from && col <= h.to)).length;
    if (cols) notes.splice(afterHidden, 0, cols === 1 ? "One column that is hidden in the file is shown here." : `${cols.toLocaleString("en-US")} columns that are hidden in the file are shown here.`);
    work.say(1);
    return { sheet, cells: source, tables, joins, more: over, wider, protected: isProtected };
  }

  /** A table or a filter of the file says itself where its names are. Otherwise they are found as in any other file. */
  private heading(cells: Cells, tables: readonly TablePart[], tail: string): { at: number; from: number } {
    const lines = cells.rowOf, filter = rangeOf(tags(tail, "autoFilter")[0]?.attrs.ref), only = tables.length === 1 ? tables[0] : undefined;
    const said = only ? (only.heading ? only.ref.r1 : 0) : !tables.length && filter ? filter.r1 : 0;
    if (said) { const at = lineAt(lines, said); if (at < 25 && lines[at] === said) return { at, from: at + 1 }; }
    if (only && !only.heading) { const at = lineAt(lines, only.ref.r1); if (at < 25) return { at: -1, from: at }; }
    return findHeading((r, c) => peekCell(cells, r, c), Math.min(lines.length, LOOKED_AT), cells.width, (r) => lines[r]);
  }
}

/** The first kept row at or below a line of the file. */
export function lineAt(lines: readonly number[], line: number): number {
  let lo = 0, hi = lines.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (lines[mid] < line) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Whether the last row sums up its own columns. */
function totalsRow(source: XlsxCells, tables: readonly TablePart[]): boolean {
  const row = source.rows - 1, line = source.cells.rowOf[row + source.base];
  if (tables.some((t) => t.totals && t.ref.r2 === line)) return true;
  for (const col of source.cells.formulaCols) {
    const f = source.formula(row, col), m = f && /\b(?:SUM|SUBTOTAL|AGGREGATE)\((?:\d+,)*\s*(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+)/i.exec(f), r = m ? rangeOf(m[1]) : null;
    if (r && r.c1 === col && r.c2 === col && r.r2 > r.r1 && r.r2 < line) return true;
  }
  return false;
}

function readStyles(xml: string, since1904: boolean, dayFirst: boolean): Styles {
  const codes = new Map<number, string>(), made = new Map<string, Format>(), formats: Format[] = [], open: boolean[] = [];
  const list = tags(xml, "numFmts")[0], cells = tags(xml, "cellXfs")[0];
  if (list) for (const { attrs } of tags(inside(xml, list), "numFmt")) codes.set(Number(attrs.numFmtId), attrs.formatCode ?? "");
  if (cells) {
    const all = inside(xml, cells);
    for (const xf of tags(all, "xf")) {
      const id = Number(xf.attrs.numFmtId ?? 0), code = codes.get(id) ?? builtIn(id, dayFirst);
      let f = made.get(code);
      if (!f) { f = makeFormat(code, since1904); made.set(code, f); }
      formats.push(f);
      open.push(tags(inside(all, xf), "protection").some((p) => /^(?:0|false)$/i.test(p.attrs.locked ?? "")));
    }
  }
  if (!formats.length) { formats.push(makeFormat("General", since1904)); open.push(false); }
  return { formats, open };
}

export async function openXlsx(bytes: Uint8Array, work: Work, dayFirst: boolean): Promise<TableFile> {
  const zip = new Zip(bytes);
  if (!zip.has(WORKBOOK)) {
    if (zip.has("content.xml") && zip.has("mimetype")) throw new TableError("not-a-table", "This is a LibreOffice or OpenOffice file. Save a copy as .xlsx, then open that file.");
    if (zip.has("xl/workbook.bin")) throw new TableError("not-a-table", "This is an Excel file of a kind that can't be read here (.xlsb). Save a copy as .xlsx in Excel, then open that file.");
    throw new TableError("not-a-table", "This file does not hold a table that can be read here. Tables opens .csv and .xlsx files.");
  }
  const book = new Book(zip, work, dayFirst);
  await book.open();
  return {
    kind: "xlsx",
    sheets: book.sheets.map((s) => ({ name: s.name })),
    sheet: async (index): Promise<FileSheet> => (await book.sheet(index)).sheet,
    refuses: async (change) => {
      if (!book.sheets[change.sheet]) return "This file has no such sheet.";
      const no = tooLong(await book.sheet(change.sheet), change);
      if (no) return no;
      try { await reshape(book, change, work.quiet(), true); return null; } catch (e) { if (e instanceof TableError && e.code === "cannot-save") return e.message; throw e; }
    },
    save: (changes) => {
      if (changes.some((c) => !book.sheets[c.sheet])) return Promise.reject(cannotSave("This file has no such sheet."));
      return saveWorked(book, changes, work.quiet());
    },
  };
}
