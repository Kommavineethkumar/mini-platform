// A page's table as text to paste or save: tab separated, HTML, Markdown and CSV. Pure. Every cell is page text, so nothing in it may
// run where it lands: not as a formula in a spreadsheet, not as markup in a page, not as a link or a picture in a note.
import { isNumber, type PageTable } from "./pageTables";

/** What to write out: the ticked columns of one table. */
export interface TablePick { columns: string[]; header: boolean; rows: string[][]; numeric: boolean[] }

export function pickColumns(t: PageTable, on: readonly boolean[]): TablePick {
  const keep = t.columns.map((_, i) => i).filter((i) => on[i] !== false);
  const cut = <T>(list: readonly T[]) => keep.map((i) => list[i] as T);
  return { columns: cut(t.columns), header: t.header, rows: t.rows.map(cut), numeric: cut(t.numeric) };
}

// A spreadsheet runs a cell that begins with one of these (the wide ones too, in East Asian versions).
const RUNS = /^[=+\-@\uff1d\uff0b\uff0d\uff20]/;
const ONLY_SIGNS = /^[-+]+$/;
/**
 * A cell that a spreadsheet would run as a formula gets an apostrophe in front, the mark for "this is text". A plain number with a
 * sign ("-5", "+3.2%", "-$1,200") and a dash that stands for nothing stay as they are.
 */
export const safeCell = (s: string): string => (RUNS.test(s) && !isNumber(s) && !ONLY_SIGNS.test(s) ? `'${s}` : s);

const lines = (p: TablePick): string[][] => (p.header ? [p.columns, ...p.rows] : p.rows);

/** Tab separated, for pasting into a spreadsheet. A line break in a cell becomes a space, so one row stays one line. */
export const toTsv = (p: TablePick): string =>
  lines(p).map((r) => r.map((c) => {
    const s = safeCell(c.replace(/[\t\n]+/g, " "));
    // A spreadsheet takes a leading quote as the start of a quoted cell.
    return s.startsWith('"') ? `"${s.replace(/"/g, '""')}"` : s;
  }).join("\t")).join("\n");

/** Begins the file so that Excel reads it as UTF-8. */
export const CSV_START = "\ufeff";
export const toCsv = (p: TablePick): string =>
  [CSV_START, ...lines(p).map((r) => `${r.map((c) => {
    const s = safeCell(c);
    return /[",\n\r;\t]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")}\r\n`)].join("");

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const html = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c] ?? c);
// "007" and a 16 digit number lose digits when a spreadsheet reads them as numbers; this tells Excel to keep them as text.
const KEEP_DIGITS = /^(?:0[0-9]+|[0-9]{16,})$/;
/** The same table for a program that takes formatted text: built here from escaped text only, never from the page's own markup. */
export function toHtml(p: TablePick): string {
  const cell = (tag: string) => (c: string) => `<${tag}${KEEP_DIGITS.test(c) ? ` style="mso-number-format:'\\@'"` : ""}>${html(safeCell(c)).replace(/\n/g, '<br style="mso-data-placement:same-cell">')}</${tag}>`;
  const row = (tag: string, r: string[]) => `<tr>${r.map(cell(tag)).join("")}</tr>`;
  return `<table>${p.header ? `<thead>${row("th", p.columns)}</thead>` : ""}<tbody>${p.rows.map((r) => row("td", r)).join("")}</tbody></table>`;
}

const md = (s: string) => s.replace(/[\\`*_[\]<>|~]/g, "\\$&").replace(/\n/g, "<br>");
/** A Markdown table. It needs a header row: without column names from the page, that row is left blank. */
export function toMarkdown(p: TablePick): string {
  const row = (r: string[]) => `| ${r.join(" | ")} |`;
  return [
    row(p.header ? p.columns.map(md) : p.columns.map(() => "")),
    row(p.numeric.map((n) => (n ? "---:" : "---"))),
    ...p.rows.map((r) => row(r.map(md))),
    "",
  ].join("\n");
}

/** A file name from the table's own, safe on every system. */
export function csvFileName(name: string): string {
  const base = [...name.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]+/gu, " ").replace(/\s+/g, " ")].slice(0, 80).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  return `${!base || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(base) ? "Table" : base}.csv`;
}
