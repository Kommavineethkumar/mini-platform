// The sheets of an Excel workbook, read one at a time and only as far as is shown. A long sheet is cut in its text before any of
// it is parsed, so 100,000 rows cost no more than 500. Reads through pack.ts; makes no HTML.
import { plainCell } from "@mini/tables/csv";
import { attr, clean, first, flag, keeping, kids, optional, PackError, parseXml, type Pack, relId } from "./pack";
import { codeOf, isDateCode, writeCell } from "./numbers";

export const MAX_ROWS = 500, MAX_COLS = 60;
const MAX_LETTERS = 2000, MAX_CELLS_SEEN = 400, MAX_MERGES = 5000;

export interface SheetName { name: string; hidden: boolean; /** Where its cells are. Nothing for a sheet that is only a chart. */ part?: string }
export interface SheetCell { text: string; /** Numbers and dates stand to the right. */ right?: true; bold?: true; /** A formula whose answer is not in the file. */ formula?: true; across?: number; down?: number }
export interface SheetRow { n: number; hidden?: true; /** By column. A gap is an empty cell, `null` one that another cell covers. */ cells: (SheetCell | null | undefined)[] }
export interface Sheet { rows: SheetRow[]; columns: number; hiddenColumns: ReadonlySet<number>; hiddenRows: number; /** Rows and columns with something in them past what is shown. */ moreRows: number; moreColumns: number; formulas: boolean }
export interface Book { sheets: SheetName[]; read: (sheet: SheetName) => Promise<Sheet>; /** The bytes that would have to be unpacked to read this one: none when it was read. */ weight: (sheet: SheetName) => number }

/** 0 is "A", 26 is "AA". */
export function columnName(i: number): string { let out = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out; return out; }
/** "C12" as column 2, row 12. */
export function placeOf(ref: string | undefined): { column: number; row: number } | undefined {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(ref ?? "");
  return m ? { column: [...(m[1] ?? "").toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row: Number(m[2]) } : undefined;
}

const TAG = (name: string) => new RegExp(`<((?:[\\w.-]+:)?)${name}(?=[\\s/>])`, "g");
/** The first `most` rows as XML of their own, how many rows with cells come after them, and what follows the rows. */
export function cutRows(text: string, most: number): { xml: string; more: number; after: string } {
  const open = /<((?:[\w.-]+:)?)sheetData(\s[^<>]*)?>/.exec(text), prefix = open?.[1] ?? "";
  if (!open || open[0].endsWith("/>")) return { xml: "<none/>", more: 0, after: "" };
  const from = open.index + open[0].length, close = text.indexOf(`</${prefix}sheetData>`, from), end = close < 0 ? text.length : close, row = TAG("row");
  row.lastIndex = from;
  // Each is looked for once from where it was last: a sheet may end in a million rows that hold no cell to find.
  const ahead = (mark: string) => { let at = -2; return (place: number) => { if (at !== -1 && at < place) at = text.indexOf(mark, place); return at; }; };
  const cellFrom = ahead(`<${prefix}c`), overFrom = ahead(`</${prefix}row>`);
  let seen = 0, stop = end, more = 0;
  for (let m = row.exec(text); m && m.index < end; m = row.exec(text)) {
    if (seen < most) { seen++; continue; }
    if (seen === most) { stop = m.index; seen++; }
    // A row that only carries a height is no row to a person.
    const next = text.indexOf("<", m.index + 1), cell = cellFrom(m.index), over = overFrom(m.index);
    if (next >= 0 && cell >= 0 && (over < 0 || cell < over) && !text.slice(m.index, next).trimEnd().endsWith("/>")) more++;
  }
  const root = /<(?:[\w.-]+:)?worksheet[^<>]*>/.exec(text)?.[0].replace(/\/?>$/, ">") ?? "<worksheet>", name = /<([\w.:-]+)/.exec(root)?.[1] ?? "worksheet";
  return { xml: `${root}${open[0]}${text.slice(from, stop)}</${prefix}sheetData></${name}>`, more, after: text.slice(end) };
}

/** Only the shared words that are asked for, by their number. Hints on how to say a word are left out. */
export function sharedWords(text: string, wanted: ReadonlySet<number>): Map<number, string> {
  const found = new Map<number, string>(), start = TAG("si"), begin = start.exec(text);
  if (!begin || !wanted.size) return found;
  const prefix = begin[1] ?? "", close = `</${prefix}si>`, last = Math.max(...wanted), pieces: string[] = [], order: number[] = [];
  let at = begin.index;
  for (let i = 0; i <= last && at >= 0; i++) {
    const head = text.indexOf(">", at), empty = head > 0 && text[head - 1] === "/", end = empty ? head + 1 : text.indexOf(close, at) + close.length;
    if (head < 0 || end < at) break;
    if (wanted.has(i)) { pieces.push(text.slice(at, end)); order.push(i); }
    start.lastIndex = end;
    at = start.exec(text)?.index ?? -1;
  }
  const root = /<(?:[\w.-]+:)?sst[^<>]*>/.exec(text)?.[0] ?? "<sst>", name = /<([\w.:-]+)/.exec(root)?.[1] ?? "sst";
  kids(parseXml(`${root}${pieces.join("")}</${name}>`), "si").forEach((si, i) => { found.set(order[i] ?? -1, wordsIn(si)); });
  return found;
}
function wordsIn(el: Element | undefined): string {
  let out = "";
  for (const c of kids(el)) {
    if (out.length > MAX_LETTERS) break;
    if (c.localName === "t") out += c.textContent ?? "";
    else if (c.localName !== "rPh" && c.localName !== "phoneticPr") out += wordsIn(c);
  }
  // A letter written as _x000D_ is a control letter: a new line at most.
  return clean(out.replace(/_x([0-9A-F]{4})_/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))).replace(/\r\n?/g, "\n");
}
const short = (text: string): string => text.length > MAX_LETTERS ? `${text.slice(0, MAX_LETTERS).replace(/[\uD800-\uDBFF]$/, "")}…` : text;

export async function openBook(pack: Pack): Promise<Book> {
  const main = pack.has("xl/workbook.xml") ? "xl/workbook.xml" : [...(await pack.rels("")).values()].find((rel) => rel.type === "officeDocument")?.part;
  const root = main ? await pack.xml(main) : undefined;
  if (!main || !root) throw new PackError("damaged");
  const rels = await pack.rels(main), folder = main.slice(0, main.lastIndexOf("/") + 1);
  const sheets: SheetName[] = kids(first(root, "sheets"), "sheet").map((el, i) => {
    const rel = rels.get(relId(el) ?? "");
    return { name: clean(attr(el, "name") ?? "").trim() || `Sheet ${i + 1}`, hidden: /hidden$/i.test(attr(el, "state") ?? ""), ...(rel?.part && rel.type !== "chartsheet" ? { part: rel.part } : {}) };
  });
  if (!sheets.length) throw new PackError("damaged");
  const from1904 = /^(1|true)$/i.test(attr(first(root, "workbookPr"), "date1904") ?? "");
  const partOf = (type: string, usual: string) => [...rels.values()].find((rel) => rel.type === type)?.part ?? (pack.has(folder + usual) ? folder + usual : undefined);

  let looks: Promise<{ code: string; date: boolean; bold: boolean }[]> | undefined;
  const readLooks = async () => {
    const part = partOf("styles", "styles.xml"), styles = part ? await optional(pack.xml(part)) : undefined;
    const own = new Map(kids(first(styles, "numFmts"), "numFmt").map((el) => [Number(attr(el, "numFmtId")), attr(el, "formatCode") ?? "General"]));
    const bold = kids(first(styles, "fonts"), "font").map((el) => flag(first(el, "b")) === true);
    return kids(first(styles, "cellXfs"), "xf").map((el) => { const code = codeOf(Number(attr(el, "numFmtId") ?? 0), own); return { code, date: isDateCode(code), bold: bold[Number(attr(el, "fontId") ?? 0)] ?? false }; });
  };

  const read = async (sheet: SheetName): Promise<Sheet> => {
    const text = sheet.part ? await pack.text(sheet.part) : undefined;
    if (text === undefined) throw new PackError("damaged");
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new PackError("damaged");
    looks ??= readLooks().catch((e) => { looks = undefined; throw e; });
    const cut = cutRows(text, MAX_ROWS), data = first(parseXml(cut.xml), "sheetData"), known = await looks;
    const raw = kids(data, "row").map((el, i) => ({ el, i })), wanted = new Set<number>();
    const cellsOf = (el: Element) => { const out: { c: Element; column: number }[] = []; let at = -1; for (let c = el.firstElementChild; c && out.length < MAX_CELLS_SEEN; c = c.nextElementSibling) if (c.localName === "c") { at = placeOf(attr(c, "r"))?.column ?? at + 1; out.push({ c, column: at }); } return out; };
    const value = (c: Element) => first(c, "v")?.textContent ?? "";
    const read = raw.map(({ el, i }) => ({ el, i, cells: cellsOf(el) }));
    for (const row of read) for (const { c, column } of row.cells) if (column < MAX_COLS && attr(c, "t") === "s") wanted.add(Number(value(c)));
    const sharedPart = wanted.size ? partOf("sharedStrings", "sharedStrings.xml") : undefined, shared = sharedPart ? sharedWords((await pack.text(sharedPart)) ?? "", wanted) : new Map<number, string>();

    let formulas = false, last = -1, beyond = 0, rowAt = 0;
    const cellOf = (c: Element): SheetCell | undefined => {
      const type = attr(c, "t"), v = value(c), look = known[Number(attr(c, "s") ?? 0)], bold = look?.bold ? { bold: true as const } : {}, formula = clean(first(c, "f")?.textContent ?? "").slice(0, 300);
      if (type === "inlineStr") { const said = wordsIn(first(c, "is")); return said ? { text: short(said), ...bold } : undefined; }
      if (v === "") { if (!formula) return undefined; formulas = true; return { text: `=${formula}`, formula: true }; }
      if (type === "s") { const said = shared.get(Number(v)) ?? ""; return said ? { text: short(said), ...bold } : undefined; }
      if (type === "b") return { text: v === "1" || v === "true" ? "TRUE" : "FALSE", ...bold };
      if (type === "str" || type === "e") return { text: short(clean(v)), ...bold };
      if (type === "d") return { text: clean(v).replace("T", " ").replace(/(\.\d+)?Z?$/, ""), right: true, ...bold };
      const n = Number(v);
      return { text: Number.isFinite(n) ? writeCell(n, look?.code ?? "General", from1904) : clean(v), right: true, ...bold };
    };
    const rows: SheetRow[] = read.map(({ el, cells }) => {
      rowAt = Number(attr(el, "r")) || rowAt + 1;
      const row: SheetRow = { n: rowAt, ...(/^(1|true)$/i.test(attr(el, "hidden") ?? "") ? { hidden: true as const } : {}), cells: [] };
      for (const { c, column } of cells) {
        if (column >= MAX_COLS) { if (value(c) !== "") beyond = Math.max(beyond, column + 1 - MAX_COLS); continue; }
        if (row.cells[column]) continue;
        const cell = cellOf(c);
        if (cell) { row.cells[column] = cell; last = Math.max(last, column); }
      }
      return row;
    });
    // Rows at the end with nothing in them were only given a look.
    while (rows.length && !rows.at(-1)?.cells.some(Boolean)) rows.pop();

    const hiddenColumns = new Set<number>(), head = text.slice(0, text.search(/<(?:[\w.-]+:)?sheetData/) >>> 0);
    for (const m of head.matchAll(/<(?:[\w.-]+:)?col\s([^<>]*)>/g)) {
      const said = m[1] ?? "", at = (name: string) => new RegExp(`\\b${name}="(\\w+)"`).exec(said)?.[1] ?? "";
      if (/^(1|true)$/i.test(at("hidden"))) for (let i = Number(at("min")) - 1; i < Math.min(Number(at("max")), last + 1); i++) if (i >= 0) hiddenColumns.add(i);
    }
    // Merged cells: the first one covers the others.
    const byNumber = new Map(rows.map((row, i) => [row.n, i]));
    let merges = 0;
    for (const m of cut.after.matchAll(/<(?:[\w.-]+:)?mergeCell\s[^<>]*ref="([^"<]+)"/g)) {
      if (++merges > MAX_MERGES) break;
      const [a, b] = (m[1] ?? "").split(":").map(placeOf), from = a && byNumber.get(a.row);
      if (!a || !b || from === undefined || a.column > last) continue;
      const cell = rows[from]?.cells[a.column], across = Math.min(b.column, last) - a.column + 1;
      let down = 1;
      while (down <= b.row - a.row && rows[from + down]?.n === a.row + down) down++;
      if (!cell || across < 1) continue;
      let free = true;
      for (let r = 0; r < down && free; r++) for (let c = 0; c < across; c++) if ((r || c) && rows[from + r]?.cells[a.column + c] !== undefined) free = false;
      if (!free) continue;
      for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) if (r || c) { const row = rows[from + r]; if (row) row.cells[a.column + c] = null; }
      if (across > 1) cell.across = across;
      if (down > 1) cell.down = down;
    }
    return { rows, columns: last + 1, hiddenColumns, hiddenRows: rows.filter((row) => row.hidden).length, moreRows: cut.more, moreColumns: beyond, formulas };
  };
  const kept = new Map<SheetName, Promise<Sheet>>();
  return {
    sheets, read: keeping(kept, read),
    weight: (sheet) => kept.has(sheet) || !sheet.part ? 0 : pack.size(sheet.part),
  };
}

/** The rows shown, with tabs between the cells, as a spreadsheet takes them. To `paste`, words that only look like a formula stay words. */
export const sheetText = (sheet: Sheet, paste = false): string => sheet.rows.map((row) => Array.from({ length: sheet.columns }, (_, i) => { const cell = row.cells[i], text = paste && cell && !cell.formula ? plainCell(cell.text) : cell?.text ?? ""; return /[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; }).join("\t").replace(/\t+$/, "")).join("\n");
