// Saving a workbook with rows or columns taken out, put in or renamed. Every cell under a row that goes moves up, so all that
// names cells by their place must follow: formulas on every sheet, names, tables, filters, joined cells, rules, links, charts. What
// can be followed with certainty is; for the rest the save is refused, in words for the person, and nothing is written.

import type { SheetChanges } from "../types";
import { EMPTY_TALLY } from "./column";
import { cannotSave } from "./limits";
import { FOLLOWS, formulaTo, type FormulaIn, Moves, rangeTo, type Shift, USED } from "./moves";
import { eachCell, eachRow, readRows } from "./rows";
import { without } from "./runs";
import type { Work } from "./work";
import { type Book, MAX_SHEET, relsOf } from "./xlsx";
import { anyFormula, changedRow, type Edit, type Edits, newRow, plan, reaches, widerTable, workbook } from "./xlsxSave";
import { moved } from "./xlsxCells";
import { eachTag, escapeAttr, escapeCell, inside, lettersOf, plain, type Range, rangeOf, refOf, setAttr, tags } from "./xml";
import { type NewPart, pack, Packer, type Zip } from "./zip";

const WORKBOOK = "xl/workbook.xml", CHAIN = "xl/calcChain.xml", LAST_COL = 16_384;

/** What stands on a sheet that Mini has no way to move along, by the name of its kind in the file, and what to say of it. */
const IN_THE_WAY: readonly (readonly [RegExp, string])[] = [
  [/\/(?:comments|vmlDrawing|threadedComment)$/i, "This sheet has comments that belong to certain cells"],
  [/\/pivotTable$/i, "This sheet has a pivot table"],
  [/\/(?:oleObject|control|ctrlProp|package)$/i, "This sheet has buttons or other things placed on its cells"],
];
const OTHER = "This sheet has something that belongs to certain cells";
/** What may follow the rows of a sheet: these say nothing of where cells are, or are taken along below. */
const KNOWN = new Set(["sheetCalcPr", "autoFilter", "sortState", "mergeCells", "phoneticPr", "conditionalFormatting", "dataValidations", "hyperlinks", "printOptions", "pageMargins", "pageSetup", "headerFooter", "rowBreaks", "colBreaks", "ignoredErrors", "drawing", "legacyDrawingHF", "picture", "tableParts", "extLst", "sheetProtection"]);
const sorry = (what: string): never => { throw cannotSave(`${what}, and Mini can't move that along without spoiling it.`); };

/** Elements that name ranges, each moved along; one of which nothing is left goes. Ranges stand one after the other in `sqref`. */
function rangesTo(xml: string, name: string, attr: "ref" | "sqref", shift: Shift, more: (tag: string, was: Range, now: Range) => string = (t) => t): string {
  return eachTag(xml, name, (t, whole) => {
    const list = (t.attrs[attr] ?? "").split(/\s+/).filter(Boolean).map((r) => rangeOf(r) ?? sorry(OTHER)), now = list.map((r) => rangeTo(r, shift, true)).filter((r): r is Range => !!r);
    if (!list[0] || !now[0]) return "";
    const open = t.open - t.from;
    return more(setAttr(whole.slice(0, open), attr, now.map(refOf).join(" ")) + whole.slice(open), list[0], now[0]);
  });
}
const recount = (xml: string, list: string, one: string): string => eachTag(xml, list, (t, whole) => { const n = tags(whole, one).length, open = t.open - t.from; return n ? (t.attrs.count === undefined ? whole : setAttr(whole.slice(0, open), "count", String(n)) + whole.slice(open)) : ""; });

/** The part of a sheet after its rows. */
function tailTo(xml: string, shift: Shift, formulas: FormulaIn): string {
  const top = /^<\/[^>]*sheetData>/.exec(xml)?.[0].length ?? 0;
  for (let p = xml.indexOf("<", top); p >= 0 && xml[p + 1] !== "/";) {
    const name = /^<(?:[\w.-]+:)?([\w.-]+)/.exec(xml.slice(p, p + 100))?.[1] ?? "", t = tags(xml.slice(p), name)[0];
    if (t?.from !== 0 || !KNOWN.has(name)) sorry(OTHER);
    p = xml.indexOf("<", p + (t?.to ?? 1));
  }
  const kept = tags(xml, "extLst").map((t) => xml.slice(t.from, t.to)).join("");
  if (/<(?:[\w.-]+:)?(?:sqref|f)[\s>]/.test(kept) || /\s(?:sqref|ref)=/.test(kept)) sorry("This sheet has small charts or colours in its cells of a newer kind");
  const rule = (inner: string, name: string, was: Range, now: Range): string => eachTag(inner, name, (t, whole) => {
    if (t.empty) return whole;
    const open = t.open - t.from, text = inside(inner, t), to = formulaTo(plain(text), { own: true, row: was.r1, col: was.c1, rule: { from: was.r1, to: now.r1 } }, formulas);
    return whole.slice(0, open) + escapeCell(to) + whole.slice(open + text.length);
  });
  let out = eachTag(xml, "mergeCell", (t, whole) => {
    const r = rangeOf(t.attrs.ref) ?? sorry(OTHER);
    // Only the first cell of joined ones holds anything: it may only go with all of them.
    const now = rangeTo(r, shift);
    if (now && (shift.rows.isGone(r.r1) || shift.cols.isGone(r.c1))) throw cannotSave("Cells here are joined with others in Excel, so this would take out what they say. Split them in Excel first.");
    return !now || (now.r1 === now.r2 && now.c1 === now.c2) ? "" : setAttr(whole, "ref", refOf(now));
  });
  out = recount(out, "mergeCells", "mergeCell");
  if (!shift.cols.still && /<(?:[\w.-]+:)?filterColumn\b/.test(out)) throw cannotSave("This sheet is filtered in Excel. Clear the filter there, then take the column out.");
  out = filterTo(out, shift);
  out = rangesTo(out, "conditionalFormatting", "sqref", shift, (t, was, now) => rule(t, "formula", was, now));
  out = rangesTo(out, "dataValidation", "sqref", shift, (t, was, now) => rule(rule(t, "formula1", was, now), "formula2", was, now));
  out = recount(out, "dataValidations", "dataValidation");
  out = rangesTo(out, "hyperlink", "ref", shift);
  out = recount(out, "hyperlinks", "hyperlink");
  out = rangesTo(out, "ignoredError", "sqref", shift);
  out = recount(out, "ignoredErrors", "ignoredError");
  const breaks = (list: string, m: Moves): void => { if (!m.still) out = eachTag(out, list, (_, whole) => eachTag(whole, "brk", (t, brk) => setAttr(brk, "id", String(m.to(Number(t.attrs.id)))))); };
  breaks("rowBreaks", shift.rows); breaks("colBreaks", shift.cols);
  return out;
}
/** A filter and the order it put the rows in. */
const filterTo = (xml: string, shift: Shift): string => rangesTo(rangesTo(rangesTo(xml, "autoFilter", "ref", shift), "sortState", "ref", shift), "sortCondition", "ref", shift);

/** A formula cell that takes part in a group, or fills more than itself, says so here. */
interface Seen { masters: Map<string, { text: string; row: number; col: number }> }

/** Where rows and columns stand in the file that was written, by the numbers they keep. Line 0: it is not in the file. */
export interface Where { line(row: number): number; col(col: number): number; /** Whether anything may have another address now. */ moved: boolean }

/** One row of a sheet in its new place, each cell with its new address and each formula as it must read now. */
function rowTo(s: string, r: { from: number; open: number; innerEnd: number; to: number; row: number; empty: boolean }, pre: string, seen: Seen, shift: Shift, formulas: FormulaIn, own: boolean, redone?: ReadonlySet<number>): string {
  const row = shift.rows.to(r.row), still = own && (row !== r.row || !shift.cols.still), gone = own && shift.rows.isGone(r.row);
  let out = "", at = r.open;
  if (!r.empty) eachCell(s, r.open, r.innerEnd, pre, (c) => {
    const lost = gone || (own && shift.cols.isGone(c.col));
    // Worked out anew once all is in place (xlsxWorks.ts): only its look stays.
    if (!lost && redone?.has(c.col)) { out += `${s.slice(at, c.from)}<${pre}c r="${lettersOf(shift.cols.to(c.col))}${row}"${c.style ? ` s="${c.style}"` : ""}/>`; at = c.to; return; }
    if (c.f >= 0) {
      const a = c.fAttrs ?? {}, text = c.fEnd > c.f ? plain(s.slice(c.f, c.fEnd)) : "", shared = a.t === "shared", master = shared && !text ? seen.masters.get(a.si ?? "") : undefined;
      if (shared && text) seen.masters.set(a.si ?? "", { text, row: r.row, col: c.col });
      if (!lost) {
        const says = master ? moved(master.text, r.row - master.row, c.col - master.col) : text, now = says ? formulaTo(says, { own, row: r.row, col: c.col }, formulas) : says;
        if ((a.t === "array" || a.t === "dataTable") && (own || now !== says)) throw cannotSave("This workbook has a formula that fills several cells at once, and Mini can't move that along without spoiling it.");
        // One of a group is written out on its own as soon as anything in the group could differ.
        if (own ? still || (shared && !(shift.rows.still && shift.cols.still)) : now !== says) {
          const bare = s.charCodeAt(c.f - 2) === 47, from = s.lastIndexOf("<", c.f - 1), end = bare ? c.f : s.indexOf(">", c.fEnd) + 1;
          out += (own ? cellTo(s.slice(at, from), at, c) : s.slice(at, from)) + (says ? `<${pre}f${a.ca === "1" ? ' ca="1"' : ""}>${escapeCell(now)}</${pre}f>` : s.slice(from, end));
          at = end;
        } else if (now !== says) {
          out += s.slice(at, c.f) + escapeCell(now); at = c.fEnd;
        }
      }
    }
    if (!own || (!still && !lost)) return;
    // Up to the end of this cell, less the cell itself where it is taken out.
    if (lost) { out += s.slice(at, c.from); at = c.to; return; }
    if (at <= c.from) { out += cellTo(s.slice(at, c.to), at, c); at = c.to; } else { out += s.slice(at, c.to); at = c.to; }
  });
  function cellTo(text: string, from: number, c: { from: number; col: number }): string {
    if (from > c.from) return text;
    const k = c.from - from, end = text.indexOf(">", k), tag = end < 0 ? text.slice(k) : text.slice(k, end + 1);
    return text.slice(0, k) + setCell(tag, `${lettersOf(shift.cols.to(c.col))}${row}`) + (end < 0 ? "" : text.slice(end + 1));
  }
  if (gone) return "";
  let open = s.slice(r.from, r.open);
  if (own && row !== r.row) open = setAttr(open, "r", String(row));
  if (own && !shift.cols.still) open = open.replace(/\sspans="[^"]*"/, "");
  return open + out + s.slice(at, r.to);
}
const setCell = (tag: string, ref: string): string => setAttr(tag, "r", ref);

/** A table of the sheet: where it stands, its columns and its filter. */
function tableTo(xml: string, shift: Shift, formulas: FormulaIn, renamed: ReadonlyMap<number, string>, added: readonly { col: number; name: string }[], width: number): string {
  const table = tags(xml, "table")[0], was = rangeOf(table?.attrs.ref) ?? sorry(OTHER), head = table.attrs.headerRowCount === "0" ? 0 : 1, totals = Number(table.attrs.totalsRowCount ?? 0), now = rangeTo(was, shift, !totals);
  if (!now) throw cannotSave("This would take out a whole table that Excel keeps. Take it out in Excel.");
  if (totals && shift.rows.isGone(was.r2)) throw cannotSave("This row adds up a table that Excel keeps. Take the total off in Excel.");
  if (now.r2 - now.r1 + 1 - head - totals < 1) throw cannotSave("A table that Excel keeps needs at least one row, so its last one can't be taken out. Empty its cells instead.");
  const grows = added.length > 0 && was.c2 === width - 1;
  if (grows) now.c2 += added.length;
  let out = xml;
  if (!shift.cols.still && /<(?:[\w.-]+:)?filterColumn\b/.test(out)) throw cannotSave("This table is filtered in Excel. Clear the filter there, then take the column out.");
  out = filterTo(out, shift);
  if (grows) out = eachTag(out, "autoFilter", (t, whole) => { const r = rangeOf(t.attrs.ref); return r ? setAttr(whole.slice(0, t.open - t.from), "ref", refOf({ ...r, c2: now.c2 })) + whole.slice(t.open - t.from) : whole; });
  const list = tags(out, "tableColumns")[0], names = new Set<string>(), pre = /^<([\w.-]*:)?/.exec(out.slice(list?.from))?.[1] ?? "";
  let i = -1, most = 0;
  const say = (name: string): void => { const k = name.toLowerCase(); if (names.has(k)) throw cannotSave(`This table already has a column called “${name}”. Excel needs every name to be another one.`); names.add(k); };
  out = eachTag(out, "tableColumn", (t, whole) => {
    const col = was.c1 + ++i, name = renamed.get(col), open = t.open - t.from;
    most = Math.max(most, Number(t.attrs.id) || 0);
    if (shift.cols.isGone(col)) return "";
    say(name ?? t.attrs.name ?? "");
    let next = name === undefined ? whole : setAttr(whole.slice(0, open), "name", name) + whole.slice(open);
    for (const f of ["calculatedColumnFormula", "totalsRowFormula"]) next = eachTag(next, f, (x, all) => {
      if (x.empty) return all;
      const from = x.open - x.from, text = inside(next, x), says = plain(text), to = formulaTo(says, { own: true, row: was.r1, col, rule: { from: -1, to: -1 } }, formulas);
      return all.slice(0, from) + escapeCell(to) + all.slice(from + text.length);
    });
    return next;
  });
  if (grows) {
    const end = out.lastIndexOf(`</${pre}tableColumns`);
    out = out.slice(0, end) + added.map(({ name }, k) => { say(name); return `<${pre}tableColumn id="${most + k + 1}" name="${escapeAttr(name)}"/>`; }).join("") + out.slice(end);
  }
  out = recount(out, "tableColumns", "tableColumn");
  const t = tags(out, "table")[0];
  return out.slice(0, t.from) + setAttr(out.slice(t.from, t.open), "ref", refOf(now)) + out.slice(t.open);
}

/** Pictures and charts stay beside the rows they stood beside. */
function drawingTo(xml: string, { rows, cols }: Shift): string {
  const side = (name: string, m: Moves, base: number): void => { out = out.replace(new RegExp(`(<(?:[\\w.-]+:)?${name}>)(\\d+)(?=</)`, "g"), (_, open: string, n: string) => `${open}${m.to(Number(n) + base) - base}`); };
  let out = xml;
  side("row", rows, 1); side("col", cols, 0);
  return out;
}

/**
 * The whole workbook with one sheet's rows and columns as they are now. `probe`: only find out whether it can be done. `more` puts
 * further cells among the changed ones, by where they stand, and is asked only when nothing moves: then one writing does for all.
 */
export async function reshape(book: Book, change: SheetChanges, work: Work, probe = false, more?: (where: Where, edits: Edits, parts: Map<string, NewPart | null>) => Promise<void>): Promise<{ bytes: Uint8Array; where: Where }> {
  const { zip } = book, at = await book.sheet(change.sheet), { part, name, place } = book.sheets[change.sheet], { sheet, cells: source } = at, known = sheet.parts.length, lines = source.cells.rowOf, lineOf = (row: number): number => lines[row + source.base];
  if (at.protected) throw cannotSave("This sheet is protected, so it can't be changed here. Take the protection off in Excel, then open the file again.");
  if (at.wider) throw cannotSave("Only the first 200 columns of this sheet are open, so its rows and columns can't be changed here.");
  const parts = new Map<string, NewPart | null>(), write = async (path: string, xml: string): Promise<void> => { if (!probe) parts.set(path, await pack(xml)); };

  // ------------------------------------------------------------------ what comes, what goes
  const columns = change.columns ?? sheet.columns.map((c, col) => ({ col, name: c.name })), shown = new Set(columns.map((c) => c.col)), fresh = columns.filter((c) => c.col >= known);
  if (!columns.length) throw cannotSave("A table needs at least one column.");
  if (columns.some((c, i) => i > 0 && c.col < columns[i - 1].col)) throw cannotSave("In an Excel file a column can't be moved here, for that could spoil the formulas and charts that speak of it. Move it in Excel, or go on in a CSV copy.");
  const colOf = (col: number): number => sheet.parts[col]?.col ?? source.width + fresh.findIndex((c) => c.col === col), goneCols = sheet.parts.filter((_, i) => !shown.has(i)).map((p) => p.col);
  if (goneCols.length && at.more) throw cannotSave("Only the first 200,000 rows of this sheet are open, so its columns can't be taken out here.");
  const renamed = new Map(columns.filter((c) => c.col < known && c.name !== sheet.columns[c.col].name).map((c) => [colOf(c.col), c.name]));
  if ((renamed.size || fresh.length) && source.head < 0) throw cannotSave("This sheet has no row of names, so its columns can't be given any here. Put a row of names on top in Excel first.");
  if (source.width + fresh.length > LAST_COL) throw cannotSave("This sheet is full. Excel files hold up to 16,384 columns.");
  const typed = change.cells.filter((c) => shown.has(c.col)), holds = new Set(typed.filter((c) => c.row >= source.rows && c.text.trim()).map((c) => c.row));
  const removed = change.rows ? without(change.rows, source.rows) : [], goneRows: number[] = [];
  for (const [first, n] of removed) for (let r = first; r < first + n; r++) goneRows.push(lineOf(r));
  // New rows by the line they push down. Those under the last row go where a row is always added, and push nothing.
  const inserts = new Map<number, number[]>();
  let after: number[] = [], above = -1;
  for (const [first, n] of change.rows ?? []) {
    const own = Math.max(0, Math.min(n, source.rows - first));
    if (own) { if (after.length) inserts.set(above < 0 ? lineOf(0) : lineOf(above) + 1, after); after = []; above = first + own - 1; }
    for (let i = own; i < n; i++) if (holds.has(first + i) || probe) after.push(first + i);
  }
  if (above < 0 && after.length && source.rows) { inserts.set(lineOf(0), after); after = []; }
  const put = new Set([...inserts.values()].flat()), below = new Map(after.map((id, i) => [id, source.rows + i]));
  const shift: Shift = { rows: new Moves(goneRows, [...inserts].sort((a, b) => a[0] - b[0]).map(([line, ids]) => ({ at: line, count: ids.length, edge: line === lineOf(0) || (line === lineOf(source.rows - 1) && [...source.cells.formulaCols].some((c) => source.formula(source.rows - 1, c) !== null)) }))), cols: new Moves(goneCols) };
  const oldNames = [...renamed.keys(), ...goneCols].map((c) => source.heading(c).trim().toLowerCase()), formulas: FormulaIn = { shift, sheet: name.toLowerCase(), names: new Set(oldNames) };

  // ------------------------------------------------------------------ what was typed, and the names
  const partOf = (col: number) => sheet.parts[col] ?? { col: colOf(col), column: { name: columns.find((c) => c.col === col)?.name ?? "" }, tally: EMPTY_TALLY };
  const left = (row: number): boolean => row >= source.rows || !removed.some(([first, n]) => row >= first && row < first + n);
  const { edits, added, under, lines: newLines } = await plan(book, at, part, typed.filter((c) => left(c.row) && !put.has(c.row)).map((c) => ({ ...c, row: below.get(c.row) ?? c.row })), work, partOf);
  const headLine = source.head < 0 ? 0 : lines[source.head];
  if (renamed.size || fresh.length) {
    const row = edits.get(headLine) ?? new Map<number, Edit>();
    for (const [col, to] of [...renamed, ...fresh.map((c): [number, string] => [colOf(c.col), c.name])]) {
      const beside = source.cells.style(source.head, col) || (col >= source.width ? source.cells.style(source.head, source.width - 1) : 0);
      row.set(col, { stored: { is: "words", value: to }, style: beside, isNew: false, name: to });
    }
    edits.set(headLine, row);
  }
  /** The rows put in between others, by the line they push down. */
  const between = new Map<number, Map<number, Edit>[]>();
  for (const [line, ids] of inserts) between.set(line, ids.map((id) => new Map(typed.filter((c) => c.row === id && c.text.trim()).map((c): [number, Edit] => {
    const p = partOf(c.col);
    return [p.col, { stored: source.store(id, p.col, c.text, p.tally), style: source.styleFor(id, p.col), isNew: true, name: p.column.name }];
  }))));

  // ------------------------------------------------------------------ the sheet itself
  const rels = await relsOf(zip, part), shaping = !shift.rows.still || !shift.cols.still, redone = new Set(shaping ? sheet.parts.filter((p) => p.column.work && !goneCols.includes(p.col)).map((p) => p.col) : []);
  if (shaping) for (const rel of rels) for (const [kind, what] of IN_THE_WAY) if (kind.test(rel.type)) sorry(what);
  const placed = new Map([...inserts].flatMap(([line, ids]) => ids.map((id, i): [number, number] => [id, shift.rows.first(line) + i])));
  const where: Where = {
    line: (row) => (row < source.rows ? (left(row) ? shift.rows.to(lineOf(row)) : 0) : placed.get(row) ?? (newLines.has(below.get(row) ?? row) ? shift.rows.to(newLines.get(below.get(row) ?? row) as number) : 0)),
    col: (col) => shift.cols.to(colOf(col)), moved: shaping,
  };
  if (!shaping && !probe) await more?.(where, edits, parts);
  const quick = !shaping && !formulas.names.size;
  const out = probe ? null : new Packer(), add = async (text: string): Promise<void> => { await out?.add(text); }, seen: Seen = { masters: new Map() };
  const todo = [...edits.keys()].sort((a, b) => a - b), comes = [...between.keys()].sort((a, b) => a - b);
  const onScreen = new Set(goneCols.length ? lines.slice(source.base) : []);
  let next = 0, coming = 0, before = 0;
  /** What stands above the line `line` of the file and is in no row of it: rows put in, and rows added where the file has none. */
  const upTo = (line: number, pre: string): string => {
    let xml = "";
    for (;;) {
      const a = coming < comes.length ? comes[coming] : Number.POSITIVE_INFINITY, b = next < todo.length ? todo[next] : Number.POSITIVE_INFINITY;
      if (a <= line && a <= b) { const first = shift.rows.first(a); for (const [i, cells] of (between.get(a) ?? []).entries()) xml += newRow(pre, first + i, colsTo(cells)); coming++; continue; }
      if (b < line) { xml += newRow(pre, shift.rows.to(b), colsTo(edits.get(b) ?? new Map())); next++; continue; }
      return xml;
    }
  };
  const colsTo = (cells: ReadonlyMap<number, Edit>): Map<number, Edit> => new Map([...cells].map(([col, e]) => [shift.cols.to(col), e]));
  await readRows(zip.text(part, MAX_SHEET), {
    head: async (text) => {
      if (/<[^>]*sheetData[^>]*\/>$/.test(text)) throw cannotSave(`“${sheet.name}” has no table to change.`);
      let head = eachTag(text, "dimension", (t, whole) => {
        const r = rangeOf(t.attrs.ref), now = r && rangeTo(r, shift);
        return now ? setAttr(whole, "ref", refOf({ ...now, r2: Math.max(now.r2, added ? shift.rows.to(added.r2) : 0), c2: now.c2 + fresh.length })) : "";
      });
      if (!shift.cols.still) {
        head = eachTag(head, "col", (t, whole) => { const now = shift.cols.span(Number(t.attrs.min) - 1, Number(t.attrs.max) - 1); return now ? setAttr(setAttr(whole, "min", String(now[0] + 1)), "max", String(now[1] + 1)) : ""; });
        head = eachTag(head, "cols", (_, whole) => (tags(whole, "col").length ? whole : ""));
      }
      await add(head);
    },
    rows: async (s, from, to, pre) => {
      let text = "", kept = from;
      before = eachRow(s, from, to, pre, before, (r) => {
        const typedHere = todo[next] === r.row || comes[coming] <= r.row || todo[next] < r.row;
        text += s.slice(kept, r.from) + (typedHere ? upTo(r.row, pre) : "");
        kept = r.to;
        if (goneCols.length && r.row !== headLine && !onScreen.has(r.row)) eachCell(s, r.open, r.innerEnd, pre, (c) => {
          if (shift.cols.isGone(c.col) && (c.f >= 0 || (c.v >= 0 && c.vEnd > c.v) || c.is >= 0)) throw cannotSave(`Row ${r.row}, outside this table, has something in this column too, and it would go along. Take the column out in Excel.`);
        });
        const cells = todo[next] === r.row ? edits.get(todo[next++]) : undefined;
        const again = r.row > headLine ? redone : undefined;
        if (quick) { text += cells ? changedRow(r, pre, cells, at, book.loose) : s.slice(r.from, r.to); return true; }
        if (!cells) { text += rowTo(s, r, pre, seen, shift, formulas, true, again); return true; }
        const made = changedRow(r, pre, cells, at, book.loose);
        eachRow(made, 0, made.length, pre, r.row - 1, (m) => { text += rowTo(made, m, pre, seen, shift, formulas, true, again); return true; });
        return true;
      });
      await add(text + s.slice(kept, to));
      if (work.due()) await work.rest(0);
      return true;
    },
    tail: async (text, pre) => {
      const last = upTo(Number.MAX_SAFE_INTEGER, pre);
      // Only the first cell of a joined block shows, so text in another one would be lost to sight.
      for (const m of tags(text, "mergeCell")) {
        const r = rangeOf(m.attrs.ref);
        if (r) for (const row of todo) if (row >= r.r1 && row <= r.r2) for (const col of edits.get(row)?.keys() ?? []) if (col >= r.c1 && col <= r.c2 && (row !== r.r1 || col !== r.c1)) throw cannotSave(`The cell in row ${row} is joined with others in Excel. Type in the first of them, in row ${r.r1}.`);
        if (r) for (const line of comes) if (line > r.r1 && line <= r.r2) throw cannotSave("Cells here are joined with others in Excel, so a row can't be put between them. Split them in Excel first.");
      }
      const filter = tags(text, "autoFilter")[0], ref = reaches(filter?.attrs.ref, added, under);
      const grown = filter && ref ? text.slice(0, filter.from) + setAttr(text.slice(filter.from, filter.open), "ref", ref) + text.slice(filter.open) : text;
      await add(last + (shaping ? tailTo(grown, shift, formulas) : grown));
    },
  });
  if (out) parts.set(part, await out.done());

  // ------------------------------------------------------------------ all that names its cells from elsewhere
  for (const t of at.tables) {
    if (shaping) for (const rel of await relsOf(zip, t.part)) if (/\/queryTable$/i.test(rel.type)) sorry("This table is filled from elsewhere");
    const was = await zip.whole(t.part), ref = t.totals ? null : reaches(refOf(t.ref), added, under), grown = ref ? widerTable(was, ref, (r) => reaches(r, added, under)) : was;
    const mine = headLine === t.ref.r1 && t.heading, now = tableTo(grown, shift, formulas, mine ? renamed : new Map(), mine ? fresh.map((c) => ({ col: colOf(c.col), name: c.name })) : [], source.width);
    if (now !== was) await write(t.part, now);
  }
  if (shaping) for (const rel of rels) if (/\/drawing$/i.test(rel.type)) { const was = await zip.whole(rel.part), now = drawingTo(was, shift); if (now !== was) await write(rel.part, now); }
  if (change.rows || change.columns) await elsewhere(book, part, name, shift, formulas, work, write, parts, probe);

  if (probe) return { bytes: new Uint8Array(), where };
  const book0 = await zip.whole(WORKBOOK), filters = added ? [{ place, under, to: added.r2 }] : [];
  const any = sheet.foreign || zip.has(CHAIN) || await anyFormula(book, new Map([[part, 0]]), work);
  const now = eachTag(workbook(book0, any, filters), "definedName", (t, whole) => {
    if (t.empty) return whole;
    const text = inside(whole, { ...t, from: 0, open: t.open - t.from, to: whole.length }), open = t.open - t.from;
    return whole.slice(0, open) + escapeCell(formulaTo(plain(text), { own: false, row: 0, col: 0 }, formulas)) + whole.slice(open + text.length);
  });
  if (now !== book0) parts.set(WORKBOOK, await pack(now));
  await dropChain(zip, parts);
  return { bytes: zip.with(parts), where };
}

/** The list of formula cells is out of date now. Excel makes a new one; a wrong one it takes for damage. */
export async function dropChain(zip: Zip, parts: Map<string, NewPart | null>): Promise<void> {
  if (!zip.has(CHAIN)) return;
  parts.set(CHAIN, null);
  for (const [path, tag] of [["xl/_rels/workbook.xml.rels", "Relationship"], ["[Content_Types].xml", "Override"]] as const) if (zip.has(path)) parts.set(path, await pack(eachTag(await zip.whole(path), tag, (_, whole) => (/calcChain/i.test(whole) ? "" : whole))));
}

/** Formulas on other sheets, names, charts and pivot tables that speak of this sheet. */
async function elsewhere(book: Book, own: string, name: string, shift: Shift, formulas: FormulaIn, work: Work, write: (path: string, xml: string) => Promise<void>, parts: Map<string, NewPart | null>, probe: boolean): Promise<void> {
  const { zip } = book, still = shift.rows.still && shift.cols.still, says = escapeCell(name).toLowerCase(), quoted = says.replaceAll("'", "''"), named = (text: string): boolean => { const t = text.toLowerCase().replaceAll("&apos;", "'"); return t.includes(`${says}!`) || t.includes(`${quoted}'!`) || (formulas.names.size > 0 && t.includes("[")); };
  const main = await zip.whole(WORKBOOK);
  if (probe) for (const t of tags(main, "definedName")) if (!t.empty) formulaTo(plain(inside(main, t)), { own: false, row: 0, col: 0 }, formulas);
  const drawn = (text: string): string => { try { return formulaTo(text, { own: false, row: 0, col: 0 }, formulas); } catch (e) { throw e instanceof Error && e.message === USED ? cannotSave("A chart in this workbook is drawn from what you are taking out.") : e; } };
  for (const path of zip.names()) {
    if (/^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/.test(path)) throw cannotSave("This workbook has a pivot table made from its rows, and Mini can't bring that up to date. Change it in Excel.");
    if (/^xl\/charts\/[^/]+\.xml$/.test(path) && !still) {
      const was = await zip.whole(path), now = eachTag(was, "f", (t, whole) => { const text = inside(was, t), open = t.open - t.from; return t.empty ? whole : whole.slice(0, open) + escapeCell(drawn(plain(text))) + whole.slice(open + text.length); });
      if (now !== was) { if (/<(?:[\w.-]+:)?chartSpace[^>]*chartex/i.test(was)) sorry("A chart in this workbook is of a newer kind"); await write(path, now); }
    }
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path) || path === own) continue;
    let end = "", any = false;
    for await (const s of zip.text(path, MAX_SHEET)) { if (named(end + s)) { any = true; break; } end = s.slice(-300); if (work.due()) await work.rest(0); }
    if (!any) continue;
    const out = new Packer(), seen: Seen = { masters: new Map() };
    let before = 0;
    const rest = (text: string): void => { if (named(text.replace(/<(?:[\w.-]+:)?hyperlink\b[^>]*>/g, ""))) throw cannotSave(FOLLOWS); };
    await readRows(zip.text(path, MAX_SHEET), {
      head: async (text) => { rest(text); await out.add(text); },
      rows: async (s, from, to, pre) => {
        let text = "", kept = from;
        before = eachRow(s, from, to, pre, before, (r) => { text += s.slice(kept, r.from) + rowTo(s, r, pre, seen, shift, formulas, false); kept = r.to; return true; });
        await out.add(text + s.slice(kept, to));
        if (work.due()) await work.rest(0);
        return true;
      },
      tail: async (text) => { rest(text); await out.add(text); },
    });
    if (!probe) parts.set(path, await out.done());
  }
}
