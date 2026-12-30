// Saving a workbook. Only what was typed changes: the cells themselves in the text of their sheet, and the few places that say
// how far the sheet and its table reach. Every other part of the archive goes back as the bytes it was.

import type { SheetChanges } from "../types";
import { cannotSave, EXCEL_CHARS, EXCEL_ROWS } from "./limits";
import { eachCell, eachRow, readRows, type RowAt } from "./rows";
import type { Tally } from "./column";
import type { Work } from "./work";
import { type Book, type BookSheet, isConstant, MAX_SHEET } from "./xlsx";
import type { Stored } from "./xlsxCells";
import { reshape } from "./xlsxShape";
import { escapeCell, inside, lettersOf, type Range, rangeOf, refOf, setAttr, tags } from "./xml";
import { type NewPart, pack, Packer } from "./zip";

const WORKBOOK = "xl/workbook.xml";

/** What a column that works itself out has in a cell. `formula` null: only the result. */
export interface WorkedCell { is: "worked"; formula: string | null; value: number | string | null }
export interface Edit { stored: Stored | WorkedCell; /** The style for a cell that has none yet. */ style: number; isNew: boolean; name: string; /** In place of whatever is there, with this style. */ over?: true }
/** Changed cells by the row of the file, from 1, and the column, from 0. */
export type Edits = Map<number, Map<number, Edit>>;

/** A cell as it stands in a sheet's XML. */
function cellXml(pre: string, row: number, col: number, style: number, s: Edit["stored"]): string {
  const open = `<${pre}c r="${lettersOf(col)}${row}"${style ? ` s="${style}"` : ""}`;
  if (s.is === "worked") {
    if (s.formula !== null) return `${open}${typeof s.value === "number" ? "" : ' t="str"'}><${pre}f>${escapeCell(s.formula)}</${pre}f><${pre}v>${typeof s.value === "string" ? escapeCell(s.value) : s.value ?? ""}</${pre}v></${pre}c>`;
    return cellXml(pre, row, col, style, s.value === null ? { is: "nothing" } : typeof s.value === "number" ? { is: "number", value: s.value } : { is: "words", value: s.value });
  }
  if (s.is === "nothing") return `${open}/>`;
  if (s.is === "words") return `${open} t="inlineStr"><${pre}is><${pre}t xml:space="preserve">${escapeCell(s.value)}</${pre}t></${pre}is></${pre}c>`;
  return `${open}${s.is === "yesno" ? ' t="b"' : ""}><${pre}v>${s.value}</${pre}v></${pre}c>`;
}

const byColumn = (cells: ReadonlyMap<number, Edit>): [number, Edit][] => [...cells].sort((a, b) => a[0] - b[0]);
export function newRow(pre: string, row: number, cells: ReadonlyMap<number, Edit>): string {
  const inner = byColumn(cells).filter(([, e]) => e.stored.is !== "nothing").map(([col, e]) => cellXml(pre, row, col, e.style, e.stored)).join("");
  return inner ? `<${pre}row r="${row}">${inner}</${pre}row>` : "";
}

/** One row with its changed cells put in. */
export function changedRow(r: RowAt, pre: string, cells: ReadonlyMap<number, Edit>, sheet: BookSheet, loose: boolean): string {
  const { text: s } = r, { formats } = sheet.cells.cells, todo = byColumn(cells);
  let out = "", at = r.open, next = 0;
  const put = (from: number): void => {
    out += s.slice(at, from); at = from;
    const [col, e] = todo[next++];
    if (e.stored.is !== "nothing") out += cellXml(pre, r.row, col, e.style, e.stored);
  };
  eachCell(s, r.open, r.innerEnd, pre, (c) => {
    while (next < todo.length && todo[next][0] < c.col) put(c.from);
    if (next >= todo.length || todo[next][0] !== c.col) return;
    const [col, e] = todo[next++];
    if (!e.over && c.f >= 0 && !(loose && isConstant(s.slice(c.f, c.fEnd)))) throw cannotSave(`“${e.name}” is filled in by a formula in row ${r.row}, so nothing can be typed there. Leave it empty.`);
    // A cell that waits under the table with a style of its own keeps it, unless the value would then read as something else.
    const style = !e.over && e.isNew && formats[c.style] === formats[e.style] ? c.style : e.style;
    out += s.slice(at, c.from) + cellXml(pre, r.row, col, style, e.stored);
    at = c.to;
  });
  while (next < todo.length) put(r.innerEnd);
  out += s.slice(at, r.innerEnd);
  // The row may say which columns it spans. It is only a hint, but it should not be wrong.
  let open = s.slice(r.from, r.open);
  const spans = /\sspans="(\d+):(\d+)"/.exec(open), wrote = todo.filter(([, e]) => e.stored.is !== "nothing").map(([c]) => c + 1);
  if (spans && wrote.length) { const a = Math.min(Number(spans[1]), ...wrote), b = Math.max(Number(spans[2]), ...wrote); if (a !== Number(spans[1]) || b !== Number(spans[2])) open = setAttr(open, "spans", `${a}:${b}`); }
  if (!r.empty) return `${open}${out}</${pre}row>`;
  return out ? `${open.replace(/\s*\/>$/, ">")}${out}</${pre}row>` : open;
}

/** The last row of the file with something in it, for a sheet that was too long to open whole. */
async function lastLine(book: Book, part: string, work: Work): Promise<number> {
  let last = 0, before = 0;
  await readRows(book.zip.text(part, MAX_SHEET), {
    head: () => undefined,
    rows: async (s, from, to, pre) => {
      before = eachRow(s, from, to, pre, before, (r) => {
        let filled = false;
        if (!r.empty) eachCell(s, r.open, r.innerEnd, pre, (c) => { filled ||= (c.v >= 0 && c.vEnd > c.v) || c.is >= 0 || (c.f >= 0 && c.type !== "str"); });
        if (filled) last = r.row;
        return true;
      });
      if (work.due()) await work.rest(0);
      return true;
    },
    tail: () => undefined,
  });
  return last;
}

/** What was typed, by its place in the file, and the rows that are new. `partOf`: a column as the sheet has it, or a new one. */
export async function plan(book: Book, at: BookSheet, part: string, changes: SheetChanges["cells"], work: Work, partOf: (col: number) => { col: number; column: { name: string }; tally: Tally } | undefined = (col) => at.sheet.parts[col]): Promise<{ edits: Edits; added: Range | null; under: number; /** The line of each new row that has something in it. */ lines: Map<number, number> }> {
  const { sheet, cells: source } = at, { cells } = source, edits: Edits = new Map(), typed = new Map<number, Map<number, string>>();
  for (const { row, col, text } of changes) {
    if (!partOf(col) || row < 0 || !Number.isInteger(row)) throw cannotSave("This sheet has no such cell.");
    let r = typed.get(row);
    if (!r) { r = new Map(); typed.set(row, r); }
    r.set(col, text);
  }
  const lines = new Map<number, number>();
  let line = 0, under = 0, added = null as Range | null;
  for (const [row, texts] of [...typed].sort((a, b) => a[0] - b[0])) {
    const isNew = row >= source.rows, out = new Map<number, Edit>();
    for (const [shown, text] of texts) {
      const { col, column, tally } = partOf(shown) as NonNullable<ReturnType<typeof partOf>>;
      if (text.length > EXCEL_CHARS) throw cannotSave("A cell of an Excel file holds up to 32,767 characters. Shorten this text, then save again.");
      if (!isNew) {
        // Typed as it already reads: nothing to change, and the decimals that are not shown stay.
        if (sheet.text(row, shown) === text) continue;
        if (sheet.formula(row, shown) !== null) throw cannotSave(`“${column.name}” in row ${cells.rowOf[row + source.base]} is worked out by a formula, so it can't be typed over. Change it in Excel.`);
      } else if (!text.trim()) continue;
      const style = source.styleFor(row, col);
      if (at.protected && !book.styles.open[style]) throw cannotSave("This sheet is protected, so it can't be changed here. Take the protection off in Excel, then open the file again.");
      out.set(col, { stored: source.store(row, col, text, tally), style, isNew, name: column.name });
    }
    if (!out.size) continue;
    if (!isNew) { edits.set(cells.rowOf[row + source.base], out); continue; }
    if (!line) line = under = at.more ? await lastLine(book, part, work) : cells.rowOf.at(-1) ?? 0;
    line++;
    // Rows that were joined in Excel under the last one with something in it: only their first cell shows, so the row comes under them.
    for (let r = hides(at.joins, line, out); r; r = hides(at.joins, line, out)) line = r.r2 + 1;
    if (line > EXCEL_ROWS) throw cannotSave("This sheet is full. Excel files hold up to 1,048,576 rows.");
    edits.set(line, out); lines.set(row, line);
    const cols = [...out.keys()], c1 = Math.min(...cols, added?.c1 ?? Number.POSITIVE_INFINITY), c2 = Math.max(...cols, added?.c2 ?? 0);
    added = { r1: added?.r1 ?? line, r2: line, c1, c2 };
  }
  return { edits, added, under, lines };
}

/** Joined cells that would keep one of these from showing on this line. */
const hides = (joins: readonly Range[], line: number, cells: ReadonlyMap<number, Edit>): Range | undefined => joins.find((r) => line >= r.r1 && line <= r.r2 && [...cells.keys()].some((col) => col >= r.c1 && col <= r.c2 && (line !== r.r1 || col !== r.c1)));

/** A range that ended right above the new rows, made to take them in. */
export function reaches(ref: string | undefined, added: Range | null, under: number): string | null {
  const r = rangeOf(ref);
  return r && added && r.r2 === under && added.c1 <= r.c2 && added.c2 >= r.c1 ? refOf({ ...r, r2: added.r2 }) : null;
}

export async function saveBook(book: Book, changes: readonly SheetChanges[], work: Work): Promise<Uint8Array> {
  const shaped = changes.find((c) => c.rows || c.columns);
  // Rows and columns of one sheet first: what was typed on the others goes into the workbook that leaves.
  if (shaped) {
    const { bytes } = await reshape(book, { ...shaped, cells: changes.filter((c) => c.sheet === shaped.sheet).flatMap((c) => c.cells) }, work), rest = changes.filter((c) => c.sheet !== shaped.sheet);
    return rest.length ? saveBook(await book.again(bytes), rest, work) : bytes;
  }
  const parts = new Map<string, NewPart>(), { zip } = book;
  const bySheet = new Map<number, SheetChanges["cells"][number][]>();
  for (const c of changes) bySheet.set(c.sheet, [...(bySheet.get(c.sheet) ?? []), ...c.cells]);
  let formulas = zip.has("xl/calcChain.xml");
  const filters: { place: number; under: number; to: number }[] = [];
  for (const [index, typed] of bySheet) {
    const at = await book.sheet(index), { part, place } = book.sheets[index], { edits, added, under } = await plan(book, at, part, typed, work);
    if (!edits.size) continue;
    formulas ||= at.sheet.formulas;
    parts.set(part, await editSheet(book, at, part, edits, work, (ref) => reaches(ref, added, under)));
    if (!added) continue;
    filters.push({ place, under, to: added.r2 });
    for (const t of at.tables) {
      // Rows under a table's own total row are not in the table.
      const ref = t.totals ? null : reaches(refOf(t.ref), added, under);
      if (ref) parts.set(t.part, await pack(widerTable(await zip.whole(t.part), ref, (r) => reaches(r, added, under))));
    }
  }
  // Nothing changed: the file as it is.
  if (!parts.size) return zip.bytes.slice();
  formulas ||= await anyFormula(book, parts, work);
  const was = await zip.whole(WORKBOOK), now = workbook(was, formulas, filters);
  if (now !== was) parts.set(WORKBOOK, await pack(now));
  return zip.with(parts);
}

export async function editSheet(book: Book, at: BookSheet, part: string, edits: Edits, work: Work, wider: (ref: string | undefined) => string | null): Promise<NewPart> {
  const out = new Packer(), todo = [...edits.keys()].sort((a, b) => a - b);
  let next = 0, before = 0;
  await readRows(book.zip.text(part, MAX_SHEET), {
    head: async (text) => {
      if (/<[^>]*sheetData[^>]*\/>$/.test(text)) throw cannotSave(`“${at.sheet.name}” has no table to add to.`);
      const d = tags(text, "dimension")[0], r = rangeOf(d?.attrs.ref);
      let head = text;
      if (d && r) {
        for (const [row, cells] of edits) for (const [col, e] of cells) if (e.stored.is !== "nothing") { r.r1 = Math.min(r.r1, row); r.r2 = Math.max(r.r2, row); r.c1 = Math.min(r.c1, col); r.c2 = Math.max(r.c2, col); }
        const ref = refOf(r);
        if (ref !== refOf(rangeOf(d.attrs.ref) ?? r)) head = text.slice(0, d.from) + setAttr(text.slice(d.from, d.open), "ref", ref) + text.slice(d.open);
      }
      await out.add(head);
    },
    rows: async (s, from, to, pre) => {
      if (next >= todo.length) { await out.add(s.slice(from, to)); if (work.due()) await work.rest(0); return true; }
      let kept = from, text = "";
      before = eachRow(s, from, to, pre, before, (r) => {
        if (next >= todo.length) return true;
        while (next < todo.length && todo[next] < r.row) { text += s.slice(kept, r.from) + newRow(pre, todo[next], edits.get(todo[next]) ?? new Map()); kept = r.from; next++; }
        if (todo[next] === r.row) { text += s.slice(kept, r.from) + changedRow(r, pre, edits.get(r.row) ?? new Map(), at, book.loose); kept = r.to; next++; }
        return true;
      });
      await out.add(text + s.slice(kept, to));
      if (work.due()) await work.rest(0);
      return true;
    },
    tail: async (text, pre) => {
      let rows = "", tail = text;
      for (; next < todo.length; next++) rows += newRow(pre, todo[next], edits.get(todo[next]) ?? new Map());
      // Only the first cell of a merged block shows, so text in another one would be lost to sight.
      for (const m of tags(text, "mergeCell")) {
        const r = rangeOf(m.attrs.ref);
        if (r) for (const row of todo) if (row >= r.r1 && row <= r.r2) for (const col of edits.get(row)?.keys() ?? []) if (col >= r.c1 && col <= r.c2 && (row !== r.r1 || col !== r.c1))
          throw cannotSave(`The cell in row ${row} is joined with others in Excel. Type in the first of them, in row ${r.r1}.`);
      }
      const filter = tags(text, "autoFilter")[0], ref = wider(filter?.attrs.ref);
      if (filter && ref) tail = text.slice(0, filter.from) + setAttr(text.slice(filter.from, filter.open), "ref", ref) + text.slice(filter.open);
      await out.add(rows + tail);
    },
  });
  return out.done();
}

/** A table that takes in the rows added under it, and its filter with it. */
export function widerTable(xml: string, ref: string, wider: (ref: string | undefined) => string | null): string {
  let out = xml;
  const filter = tags(xml, "autoFilter")[0], to = wider(filter?.attrs.ref), table = tags(xml, "table")[0];
  if (filter && to) out = out.slice(0, filter.from) + setAttr(out.slice(filter.from, filter.open), "ref", to) + out.slice(filter.open);
  return out.slice(0, table.from) + setAttr(out.slice(table.from, table.open), "ref", ref) + out.slice(table.open);
}

/** Whether a sheet that was not touched has a formula: it may use what was typed on another. */
export async function anyFormula(book: Book, done: ReadonlyMap<string, unknown>, work: Work): Promise<boolean> {
  for (const name of book.zip.names()) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(name) || done.has(name)) continue;
    let end = "";
    for await (const s of book.zip.text(name, MAX_SHEET)) {
      if (/<(?:[A-Za-z_][\w.-]*:)?f[\s/>]/.test(end + s)) return true;
      end = s.slice(-64);
      if (work.due()) await work.rest(0);
    }
  }
  return false;
}

/** The workbook's own part: work every formula out again when the file is next opened, and let a filter take in the new rows. */
export function workbook(xml: string, formulas: boolean, filters: readonly { place: number; under: number; to: number }[]): string {
  let out = xml;
  for (const f of filters) for (const t of tags(out, "definedName")) {
    if (t.attrs.name !== "_xlnm._FilterDatabase" || Number(t.attrs.localSheetId) !== f.place) continue;
    const was = inside(out, t), m = /^(.*!\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?)(\d+)$/i.exec(was);
    if (m && Number(m[2]) === f.under) { out = out.slice(0, t.open) + m[1] + f.to + out.slice(t.open + was.length); break; }
  }
  if (!formulas) return out;
  const calc = tags(out, "calcPr")[0];
  if (calc) return /^(?:1|true)$/i.test(calc.attrs.fullCalcOnLoad ?? "") ? out : out.slice(0, calc.from) + setAttr(out.slice(calc.from, calc.open), "fullCalcOnLoad", "1") + out.slice(calc.open);
  // Its place among the parts of a workbook is fixed: after the names, or whatever stands before them.
  for (const before of ["definedNames", "externalReferences", "functionGroups", "sheets"]) {
    const t = tags(out, before)[0];
    if (t) { const pre = /^<([\w.-]*:)?/.exec(out.slice(t.from))?.[1] ?? ""; return `${out.slice(0, t.to)}<${pre}calcPr fullCalcOnLoad="1"/>${out.slice(t.to)}`; }
  }
  return out;
}
