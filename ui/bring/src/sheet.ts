// A spreadsheet file (.xlsx) as the CSV text an import already knows how to read, so every small import can take one. Only the
// words are taken: formulas give the value the spreadsheet kept, and nothing is run, followed or fetched. Reads the first sheet
// that is shown and holds a table. Uses openZip, so it runs in a window and not in an app's worker. A file is untrusted: sizes
// are capped by openZip while it unpacks, rows, columns and the text that comes out are capped here, and a part that declares
// entities of its own is refused. For showing and editing whole workbooks there is @mini/tables.
import { htmlText, unescapeHtml } from "./html";
import { decodeText, FileRefusal, readBytes } from "./text";
import { isZip, openZip, type ZipEntry } from "./unzip";

/** What a file picker takes for an import that reads a table. */
export const TABLE_ACCEPT = ".csv,.tsv,.txt,.xlsx,.xls,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MB = 1024 * 1024;
const FILE = 20 * MB, PART = 40 * MB, ALL = 100 * MB, ROWS = 50_000, COLUMNS = 200, CELL = 32_767, TEXT = 12_000_000;

const damaged = (): FileRefusal => new FileRefusal("This spreadsheet is damaged, so it could not be opened.", "damaged");
const OLD = "This is an older Excel file, or one with a password. Open it in your spreadsheet app, save it as .xlsx or CSV, and choose that file.";

const TAG = /<(\/?)(?:[\w.-]+:)?([A-Za-z]\w*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>([^<]*)/g;
interface Tag { name: string; end: boolean; empty: boolean; attrs: string; text: string }

function* tags(xml: string): Generator<Tag> {
  const flat = xml.includes("<![CDATA[") ? xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t: string) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;")) : xml;
  for (const m of flat.matchAll(TAG)) yield { end: m[1] === "/", name: m[2] ?? "", attrs: m[3] ?? "", empty: m[4] === "/", text: m[5] ?? "" };
}
/** An attribute by its name; `r:id` is asked for as "id" with a prefix, as a plain id may stand beside it. */
const attr = (attrs: string, name: string, prefixed = false): string | undefined => {
  const m = new RegExp(`\\s${prefixed ? "[\\w.-]+:" : ""}${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs), v = m?.[1] ?? m?.[2];
  return v === undefined ? undefined : unescapeHtml(v);
};
/** Characters XML cannot carry are written _x000D_. */
const words = (t: string): string => unescapeHtml(t).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => { const c = Number.parseInt(h, 16); return c < 32 ? " " : String.fromCharCode(c); });

/** What a cell's number stands for by its format: a day, a time (`clock`: with its seconds), both, or a length of time, which may be longer than a day. */
type Days = "" | "day" | "time" | "clock" | "both" | "length";
/** Whether a number format shows a day, a time or both. Words in quotes, colours and other things in brackets say nothing. */
function daysIn(code: string): Days {
  const c = (code.split(";")[0] ?? "").replace(/"[^"]*"|\\.|_.|\*./g, "").replace(/\[(?![hms]+\])[^\]]*\]/gi, "").toLowerCase();
  const day = /[dy]/.test(c) || (/m/.test(c) && !/[hs]/.test(c)), time = /[hs]/.test(c);
  return day ? (time ? "both" : "day") : /\[[hms]+\]/.test(c) ? "length" : time ? (c.includes("s") ? "clock" : "time") : "";
}
const BUILT_IN = (id: number): Days =>
  ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? "day" : id === 22 ? "both" : id === 46 ? "length" : id === 19 || id === 21 || id === 45 || id === 47 ? "clock" : id === 18 || id === 20 ? "time" : "");

/** For each cell style by its number: whether it shows a day. */
function stylesOf(xml: string): Days[] {
  const own = new Map<number, Days>(), out: Days[] = [];
  let inside = false;
  for (const t of tags(xml)) {
    if (t.name === "numFmt" && !t.end) own.set(Number(attr(t.attrs, "numFmtId")), daysIn(attr(t.attrs, "formatCode") ?? ""));
    else if (t.name === "cellXfs") inside = !t.end;
    else if (t.name === "xf" && !t.end && inside) { const id = Number(attr(t.attrs, "numFmtId") ?? 0); out.push(own.get(id) ?? BUILT_IN(id)); }
  }
  return out;
}

const two = (n: number): string => String(n).padStart(2, "0");
/** Excel counts days from the end of 1899, with a 29 February 1900 that never was, or from 1904. */
function dayOf(serial: number, as: Exclude<Days, "">, since1904: boolean): string | null {
  if (as === "length") {
    if (!(serial >= 0 && serial < 2_958_466)) return null;
    const s = Math.round(serial * 86_400);
    return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  }
  const days = since1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  if (!(days >= 0 && days < 2_958_466)) return null;
  const at = new Date(Math.round(days * 86_400) * 1000 - 25_569 * 86_400_000);
  const day = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`, time = `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`;
  // With seconds all three parts are said: "25:30" alone could be minutes and seconds or a time of day.
  return as === "clock" ? `${time}:${two(at.getUTCSeconds())}` : as === "time" ? time : as === "both" && time !== "00:00" ? `${day} ${time}` : day;
}

/** 0.30000000000000004 is 0.3. Three decimals get a fourth, so that 12.345 is never taken for twelve thousand. */
function numberOf(v: string): string {
  const n = Number(v);
  if (!v.trim() || !Number.isFinite(n)) return v;
  const t = Math.abs(n) < 1e15 && Math.abs(n) >= 1e-6 ? String(Number(n.toPrecision(15))) : String(n);
  return /\.\d{3}$/.test(t) ? `${t}0` : t;
}

const columnAt = (ref: string | undefined): number => { let n = 0; for (const c of /^[A-Za-z]{1,3}/.exec(ref ?? "")?.[0].toUpperCase() ?? "") n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

function rowsOf(xml: string, shared: readonly string[], styles: readonly Days[], since1904: boolean): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell: { at: number; type: string; style: number; text: string } | null = null, ruby = false, size = 0, next = 0;
  const put = (): void => {
    if (!cell) return;
    const { type, text, at } = cell, as = styles[cell.style] ?? "";
    const value = type === "s" ? shared[Number(text)] ?? "" : type === "b" ? (text === "1" ? "TRUE" : "FALSE") : type === "e" ? "" : type === "str" || type === "inlineStr" ? text
      : type === "d" ? text.replace("T", " ") : text === "" ? "" : (as && dayOf(Number(text), as, since1904)) || numberOf(text);
    cell = null;
    if (!value || at < 0 || at >= COLUMNS) return;
    size += value.length + 1;
    if (size > TEXT) throw new FileRefusal("This spreadsheet holds more than Mini can bring in at once. Split it, or save the part you need as CSV.", "too-big");
    while (row.length < at) row.push("");
    row[at] = value;
  };
  for (const t of tags(xml)) {
    if (t.name === "row") {
      if (!t.end && !t.empty) { row = []; next = 0; }
      else if (t.end && row.some((c) => c.trim())) {
        rows.push(row);
        if (rows.length > ROWS) throw new FileRefusal(`This spreadsheet has more than ${ROWS.toLocaleString("en")} rows. Split it, then bring the parts.`, "too-many");
      }
    } else if (t.name === "c") {
      if (t.end) { put(); continue; }
      const ref = attr(t.attrs, "r"), at = ref ? columnAt(ref) : next;
      next = at + 1;
      cell = t.empty ? null : { at, type: attr(t.attrs, "t") ?? "n", style: Number(attr(t.attrs, "s") ?? 0), text: "" };
    } else if (t.name === "rPh") ruby = !t.end;
    else if (cell && !t.end && !ruby && (t.name === "v" || t.name === "t")) cell.text = (cell.text + words(t.text)).slice(0, CELL);
  }
  return rows;
}

function sharedOf(xml: string): string[] {
  const out: string[] = [];
  let text = "", ruby = false;
  for (const t of tags(xml)) {
    if (t.name === "si") { if (t.end || t.empty) out.push(text.slice(0, CELL)); text = ""; }
    else if (t.name === "rPh") ruby = !t.end;
    else if (t.name === "t" && !t.end && !ruby) text += words(t.text);
  }
  return out;
}

const cellOut = (t: string): string => (/[",\r\n;\t]|^\s|\s$/.test(t) ? `"${t.replaceAll('"', '""')}"` : t);
/** Rows as CSV for a reader here. Unlike `toCsv`, nothing is put in front of a minus: this text is never opened by a spreadsheet. */
const asText = (rows: readonly (readonly string[])[]): string => {
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  return rows.map((r) => `${Array.from({ length: width }, (_, i) => cellOut(r[i] ?? "")).join(",")}\r\n`).join("");
};

export interface SheetText { text: string; /** Its name in the workbook. */ sheet: string; /** Other sheets that hold something and were not read. */ others: number }

/** The first shown sheet with a table in it, as CSV text, or null when these bytes are no .xlsx workbook. */
export async function readWorkbook(bytes: Uint8Array): Promise<SheetText | null> {
  if (!isZip(bytes)) return null;
  const parts = new Map<string, ZipEntry>(openZip(bytes, { entries: 2000, each: PART, total: ALL }).entries.map((e) => [e.path, e]));
  const at = [...parts.keys()].find((p) => /^xl\/workbook\.xml$/i.test(p));
  if (!at) {
    if ([...parts.keys()].some((p) => /^xl\/workbook\.bin$/i.test(p))) throw new FileRefusal("Mini can’t read this kind of Excel file (.xlsb). Save it as .xlsx or CSV, and choose that file.", "packing");
    return null;
  }
  const read = async (path: string): Promise<string> => {
    const part = parts.get(path);
    if (!part) return "";
    const xml = new TextDecoder().decode(await part.bytes());
    if (/<!(?:DOCTYPE|ENTITY)/i.test(xml.slice(0, 20_000))) throw damaged();
    return xml;
  };
  const sheets: { name: string; id: string }[] = [], targets = new Map<string, string>();
  let since1904 = false;
  for (const t of tags(await read(at))) {
    if (t.name === "workbookPr") since1904 = /^(1|true)$/i.test(attr(t.attrs, "date1904") ?? "");
    else if (t.name === "sheet" && !t.end && !/hidden/i.test(attr(t.attrs, "state") ?? "")) sheets.push({ name: attr(t.attrs, "name") ?? "", id: attr(t.attrs, "id", true) ?? "" });
  }
  for (const t of tags(await read("xl/_rels/workbook.xml.rels"))) {
    const target = attr(t.attrs, "Target");
    // A target is only ever looked up among the parts of this file.
    if (t.name === "Relationship" && target && !/external/i.test(attr(t.attrs, "TargetMode") ?? "")) targets.set(attr(t.attrs, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  if (!sheets.length) throw damaged();
  const styles = stylesOf(await read("xl/styles.xml")), shared = sharedOf(await read("xl/sharedStrings.xml"));
  let best: { name: string; rows: string[][] } | null = null, full = 0;
  for (const s of sheets.slice(0, 20)) {
    const rows = rowsOf(await read(targets.get(s.id) ?? ""), shared, styles, since1904);
    if (!rows.length) continue;
    full++;
    const table = (r: string[][]): boolean => r.filter((c) => c.filter(Boolean).length > 1).length > 1;
    if (!best || (!table(best.rows) && table(rows))) best = { name: s.name, rows };
  }
  if (!best) throw new FileRefusal("This spreadsheet is empty.", "damaged");
  return { text: asText(best.rows), sheet: best.name, others: full - 1 };
}

/** Some banks save a web page and call it .xls. Its rows are taken as they are written. */
function pageRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const r of html.split(/<tr\b/i).slice(1, ROWS + 1)) {
    const cells = r.split(/<\/tr\b/i)[0]?.split(/<t[dh]\b[^>]*>/i).slice(1, COLUMNS + 1).map((c) => htmlText(c.split(/<\/t[dh]\b/i)[0] ?? "").replace(/\s+/g, " ").trim().slice(0, CELL)) ?? [];
    if (cells.some(Boolean)) rows.push(cells);
  }
  return rows;
}

/** The text of a table in these bytes, whether they are CSV, an .xlsx workbook, or a web page a bank named .xls. */
export async function tableText(bytes: Uint8Array): Promise<string> {
  const book = await readWorkbook(bytes);
  if (book) return book.text;
  if ([0xd0, 0xcf, 0x11, 0xe0].every((b, i) => bytes[i] === b)) throw new FileRefusal(OLD, "locked");
  if ([0x25, 0x50, 0x44, 0x46].every((b, i) => bytes[i] === b)) throw new FileRefusal("This is a PDF. Where you got it, choose CSV or Excel instead, and bring that file.", "not-text");
  const text = decodeText(bytes);
  return /^\s*</.test(text.slice(0, 200)) && /<table\b/i.test(text) && /<t[dh]\b/i.test(text) ? asText(pageRows(text)) : text;
}

/** Reads a chosen file as a table. `maxBytes` is for text; a workbook is packed and may be larger. */
export async function readTableText(file: Pick<File, "size" | "arrayBuffer" | "name">, maxBytes: number): Promise<string> {
  const text = await tableText(await readBytes(file, /\.xls[xm]?$/i.test(file.name) ? Math.max(maxBytes, FILE) : maxBytes));
  if (text.length > maxBytes) throw new FileRefusal("This spreadsheet holds more than can be brought in at once. Split it, or save the part you need as CSV.", "too-big");
  return text;
}
