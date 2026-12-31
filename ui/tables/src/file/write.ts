// A sheet written as a whole file: what a new table is saved as, and the copy of a workbook that rows can be taken out of. Files
// that exist are saved by csv.ts and xlsxSave.ts, which change only what was typed.

import type { FileSheet, Raw } from "../types";
import { formulasOf, whyValues } from "../work/formula";
import { makeFormat, toSerial } from "./formats";
import { cannotSave, EXCEL_CHARS } from "./limits";
import { TypedSheet } from "./sheet";
import { onlyWritten, readNumber } from "./values";
import { Work } from "./work";
import { escapeAttr, escapeCell, lettersOf } from "./xml";
import { archive } from "./zip";

/** The columns and rows worth writing: an empty row is no row when the file is opened again, nor is a column without a name or a cell. */
function kept(sheet: FileSheet): { cols: number[]; rows: number[] } {
  const seen = new Set<number>(), rows: number[] = [];
  for (let r = 0; r < sheet.rows; r++) {
    let any = false;
    // A result alone ("Missing" where nothing is filled in) makes no row.
    for (let c = 0; c < sheet.columns.length; c++) if (sheet.text(r, c).trim()) { any ||= !sheet.columns[c]?.work; seen.add(c); }
    if (any) rows.push(r);
  }
  return { cols: sheet.columns.map((_, c) => c).filter((c) => seen.has(c) || !sheet.columns[c]?.unnamed), rows };
}
/** Whether there is anything to write: a cell, or a name. */
export const holdsAnything = (sheet: FileSheet): boolean => {
  if (sheet.columns.some((c) => !c.unnamed)) return true;
  for (let r = 0; r < sheet.rows; r++) for (let c = 0; c < sheet.columns.length; c++) if (sheet.text(r, c).trim()) return true;
  return false;
};

// A spreadsheet runs a cell that begins with one of these, the wide ones of East Asian writing too.
const RUNS = /^[=+\-@\t\uff1d\uff0b\uff0d\uff20]/, HARMLESS = /^[-+][-+\d\s().,/]*$/;
/** Text from a page or another program that a spreadsheet would run gets an apostrophe in front, its mark for plain text. */
export const plainCell = (s: string): string => (RUNS.test(s) && !HARMLESS.test(s) && !readNumber(s) && !readNumber(s, true) ? `'${s}` : s);

/** The sheet as a CSV file, its names in the first line. */
export function csvBytes(sheet: FileSheet): Uint8Array {
  const { cols, rows } = kept(sheet), put = (s: string): string => { const v = plainCell(s).replace(/\r\n?/g, "\n").replaceAll("\0", ""); return /[",;|\n\t]|^\s|\s$/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; };
  if (!cols.length) throw cannotSave("There is nothing in this table yet.");
  const line = (cells: string[]): string => `${cells.map(put).join(",") || '""'}\r\n`;
  const text = [line(cols.map((c) => sheet.columns[c]?.name ?? "")), ...rows.map((r) => line(cols.map((c) => sheet.text(r, c))))].join("");
  // Excel reads letters with accents wrongly without this mark, which plain English has no need of.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: every character that is not plain English
  return new TextEncoder().encode(/[^\x00-\x7f]/.test(text) ? `\ufeff${text}` : text);
}

const DATES = ["yyyy-mm-dd", "dd/mm/yyyy", "d/m/yyyy", "mm/dd/yyyy", "m/d/yyyy", "dd.mm.yyyy", "d mmm yyyy", "dd mmm yyyy", "mmm d, yyyy", "d mmmm yyyy", "mmmm d, yyyy", "dd-mm-yyyy", "dd-mmm-yyyy"];
const quoted = (s: string): string => (s ? `"${s.replaceAll('"', "")}"` : "");

/** A number, with the format that writes it as the cell does. */
function numberCell(text: string, n: number): { value: number; code: string } {
  // Of the two ways to read "1,250 kg", the one that gives this number.
  const ways = [readNumber(text), readNumber(text, true)], read = ways.find((w) => w?.n === n) ?? ways[0] ?? ways[1], decimals = Math.min(read?.decimals ?? 0, 10), percent = read?.sign === "%";
  const digits = `${/\d[,.\u00a0\u202f '\u2019]\d{3}(?!\d)/.test(text) && Math.abs(n) >= 1000 ? "#,##0" : "0"}${decimals ? `.${"0".repeat(decimals)}` : ""}`;
  if (!read || /e/i.test(text)) return { value: n, code: "General" };
  if (percent) return { value: Number((n / 100).toPrecision(15)), code: `${digits}%` };
  return { value: n, code: read.before ? `${quoted(read.form)}${digits}` : read.form ? `${digits}${quoted(read.form)}` : decimals || digits.includes(",") ? digits : "General" };
}
function dateCell(text: string, ms: number): { value: number; code: string } | null {
  const value = toSerial(ms, false);
  if (value < 61) return null; // before March 1900 a spreadsheet's days are off by one
  const timed = !Number.isInteger(value), codes = timed ? DATES.flatMap((d) => [`${d} hh:mm`, `${d} hh:mm:ss`]) : DATES;
  return { value, code: codes.find((c) => makeFormat(c, false).show(value) === text.trim()) ?? (!timed ? "yyyy-mm-dd" : ms % 60_000 ? "yyyy-mm-dd hh:mm:ss" : "yyyy-mm-dd hh:mm") };
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PACKAGE = "http://schemas.openxmlformats.org/package/2006";
/** A sheet's name as Excel allows it: no more than 31 characters, and none of seven. */
const sheetName = (s: string): string => [...s.replace(/[[\]:*?/\\\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, 31).join("").replace(/^'+|'+$/g, "").trim() || "Table";

export interface Written {
  /** The headings stand on a ground of their own with a line under them. */
  heading?: boolean;
  /** Rows written in bold: the totals of a summary. */
  strong?: (row: number) => boolean;
}
/** The sheet as an Excel file: figures and dates as such, in the look they have here, all else as text. The names are bold and stay in sight. */
export async function xlsxBytes(sheet: FileSheet, name: string, how: Written = {}): Promise<Uint8Array> {
  const { cols, rows } = kept(sheet), work = new Work(), codes = ["General"], widths = cols.map((c) => (sheet.columns[c]?.name ?? "").length);
  if (!cols.length) throw cannotSave("There is nothing in this table yet.");
  // 0 is a plain cell and 1 a heading; the others come as they are wanted.
  const looks: { code: number; bold: boolean }[] = [{ code: 0, bold: false }, { code: 0, bold: true }];
  const styleOf = (code: string, bold = false): number => {
    let i = codes.indexOf(code);
    if (i < 0) i = codes.push(code) - 1;
    const k = looks.findIndex((l, n) => n !== 1 && l.code === i && l.bold === bold);
    return k < 0 ? looks.push({ code: i, bold }) - 1 : k;
  };
  const words = (at: string, text: string, style = 0): string => {
    if (text.length > EXCEL_CHARS) throw cannotSave("A cell of an Excel file holds up to 32,767 characters. Shorten this text, or save the table as CSV.");
    return `<c r="${at}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${escapeCell(text)}</t></is></c>`;
  };
  /** What the cell is reckoned with, unless it has to stay as it is written. */
  const keyIn = (r: number, c: number): number | null => { const k = sheet.columns[c]; return k?.kind === "number" && !k.work && onlyWritten(sheet.text(r, c), k.adds) ? null : sheet.key(r, c); };
  /** What will stand in a cell, as a formula sees it. */
  const raw = (r: number, c: number): Raw => {
    const text = sheet.text(r, c), key = keyIn(r, c), kind = sheet.columns[c]?.kind;
    if (sheet.columns[c]?.work && sheet instanceof TypedSheet) return sheet.value(r, c);
    return !text.trim() ? null : key !== null && kind === "number" ? numberCell(text, key).value : key !== null && kind === "date" ? dateCell(text, key)?.value ?? text : kind === "yesno" && /^(?:true|false)$/i.test(text.trim()) ? /^t/i.test(text.trim()) : text;
  };
  const cells = { column: (c: number) => sheet.columns[c], key: (r: number, c: number) => sheet.key(r, c), text: (r: number, c: number) => sheet.text(r, c) };
  const works = new Map(cols.flatMap((c) => { const w = sheet.columns[c]?.work; return w && whyValues(w, cells, raw, rows) === null ? [[c, formulasOf(w, cells, { letters: (x) => lettersOf(cols.indexOf(x)), first: 2, last: rows.length + 1 })] as const] : []; }));
  /** The cell of a column that works itself out. */
  const result = (at: string, r: number, c: number, line: number, now: TypedSheet): string => {
    const says = works.get(c), v = now.value(r, c), style = typeof v === "number" ? styleOf(now.code(c)) : 0, f = says ? `<f>${escapeCell(says(line))}</f>` : "";
    if (!f && typeof v !== "number") return v === null ? "" : words(at, v);
    return `<c r="${at}"${style ? ` s="${style}"` : ""}${typeof v === "number" ? "" : ' t="str"'}>${f}<v>${typeof v === "string" ? escapeCell(v) : v ?? ""}</v></c>`;
  };
  const out = [`<row r="1">${cols.map((c, i) => words(`${lettersOf(i)}1`, sheet.columns[c]?.name ?? "", 1)).join("")}</row>`];
  for (const [i, r] of rows.entries()) {
    const line = i + 2, bold = how.strong?.(r) ?? false;
    if ((i & 511) === 511 && work.due()) await work.rest(0);
    out.push(`<row r="${line}">${cols.map((c, k) => {
      const text = sheet.text(r, c), key = keyIn(r, c), kind = sheet.columns[c]?.kind, at = `${lettersOf(k)}${line}`;
      if (sheet.columns[c]?.work && sheet instanceof TypedSheet) { widths[k] = Math.max(widths[k] ?? 0, Math.min(60, text.length)); return result(at, r, c, line, sheet); }
      if (!text.trim()) return "";
      widths[k] = Math.max(widths[k] ?? 0, Math.min(60, text.length));
      const cell = key === null ? null : kind === "number" ? numberCell(text, key) : kind === "date" ? dateCell(text, key) : null;
      if (cell) { const style = styleOf(cell.code, bold); return `<c r="${at}"${style ? ` s="${style}"` : ""}><v>${cell.value}</v></c>`; }
      return kind === "yesno" && /^(?:true|false)$/i.test(text.trim()) ? `<c r="${at}" t="b"><v>${/^t/i.test(text.trim()) ? 1 : 0}</v></c>` : words(at, text, bold ? styleOf("General", true) : 0);
    }).join("")}</row>`);
  }
  const formats = codes.slice(1), last = `${lettersOf(cols.length - 1)}${rows.length + 1}`;
  return archive([
    ["[Content_Types].xml", `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${escapeAttr(sheetName(name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${XML}<styleSheet xmlns="${MAIN}">${formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${200 + i}" formatCode="${escapeAttr(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="${how.heading ? 3 : 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${how.heading ? '<fill><patternFill patternType="solid"><fgColor rgb="FFE8ECF2"/><bgColor indexed="64"/></patternFill></fill>' : ""}</fills><borders count="${how.heading ? 2 : 1}"><border/>${how.heading ? '<border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA5B4"/></bottom><diagonal/></border>' : ""}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${looks.length}">${looks.map((l, i) => `<xf numFmtId="${l.code ? 199 + l.code : 0}" fontId="${l.bold ? 1 : 0}" fillId="${i === 1 && how.heading ? 2 : 0}" borderId="${i === 1 && how.heading ? 1 : 0}" xfId="0"${l.bold ? ' applyFont="1"' : ""}${l.code ? ' applyNumberFormat="1"' : ""}${i === 1 && how.heading ? ' applyFill="1" applyBorder="1"' : ""}/>`).join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${XML}<worksheet xmlns="${MAIN}"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(9, Math.min(60, w + 3))}" customWidth="1"/>`).join("")}</cols><sheetData>${out.join("")}</sheetData></worksheet>`],
  ]);
}
