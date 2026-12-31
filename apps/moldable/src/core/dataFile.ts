// A data file the person opens in Play, as a value a script can use: a CSV becomes a list of records, JSON what it holds.
import { decodeText } from "@mini/bring/text";

export const DATA_ACCEPT = ".csv,.tsv,.xlsx,.xlsm,.xls,.json,.jsonl,.ndjson,.txt,text/csv,application/json";
export const DATA_MAX_BYTES = 20 * 1024 * 1024;

/**
 * A file's text. Excel's plain CSV is in the old Windows encoding, and some exports are in UTF-16: read as UTF-8 their accents are gone.
 * What is no text comes back with the marks `readData` knows it by.
 */
export function textOf(bytes: Uint8Array): string {
  try { return decodeText(bytes); } catch { return new TextDecoder().decode(bytes); }
}

/**
 * The fields of every line. A quoted field may hold the separator, line breaks and doubled quotes, and may stand after a space. A quote
 * that is never closed is a letter like any other: read as the beginning of a field, it would hold every row that follows.
 */
export function csvFields(text: string, separator: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], field = "", quoted = false, i = 0, opened = 0, before = "";
  // An old Mac ends its lines with "\r" alone.
  const mac = !text.includes("\n");
  const endRow = () => { row.push(field); field = ""; if (row.length > 1 || row[0]) out.push(row); row = []; };
  for (; i <= text.length; i++) {
    if (i === text.length) {
      if (!quoted) break;
      i = opened;
      field = `${before}"`;
      quoted = false;
      continue;
    }
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && field.length < 9 && !field.trim()) { quoted = true; opened = i; before = field; field = ""; }
    else if (c === separator) { row.push(field); field = ""; }
    else if (c === "\n" || (mac && c === "\r")) endRow();
    else if (c !== "\r" || text[i + 1] !== "\n") field += c;
  }
  if (field || row.length) endRow();
  return out;
}

/** The separator the first line uses most, outside quotes: a comma, a semicolon or a tab. A name in quotes may hold a line break. */
export function separatorOf(text: string): string {
  const counts = new Map([",", ";", "\t"].map((s) => [s, 0]));
  let end = text.search(/[\r\n]/), blank = true;
  if (end < 0) end = text.length;
  for (let i = 0; i < end; i++) {
    const c = text[i], n = counts.get(c);
    if (n !== undefined) { counts.set(c, n + 1); blank = true; continue; }
    const opens = c === '"' && blank;
    if (c !== " ") blank = false;
    if (!opens) continue;
    const close = text.indexOf('"', i + 1);
    if (close < 0) continue;
    // The line goes on after the quote.
    if (close >= end) for (end = close; end < text.length && text[end] !== "\n" && text[end] !== "\r";) end++;
    i = close;
  }
  return [...counts].reduce((best, s) => (s[1] > best[1] ? s : best))[0];
}

// "007", "+44 20" and "1e5" stay text: they are codes and phone numbers far more often than amounts. So does what a number can't hold.
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const cellValue = (s: string): unknown => (NUMBER.test(s) && Math.abs(Number(s)) <= Number.MAX_SAFE_INTEGER ? Number(s) : s);

// "1,45,000", "72,000" and "-1,200.50". One "1,200" alone can be 1.2, so a column counts as amounts only when two of its cells are
// written this way and every other one is a number.
const GROUPED = /^-?[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/;
/** Turns the columns of amounts written with commas into numbers, so they can be added up and drawn. */
function readAmounts(rows: Record<string, unknown>[], names: readonly string[]): Record<string, unknown>[] {
  for (const name of names) {
    let grouped = 0;
    const plain = rows.every((r) => { const v = r[name]; if (v === "" || typeof v === "number") return true; if (!GROUPED.test(String(v))) return false; grouped++; return true; });
    if (plain && grouped > 1) for (const r of rows) if (typeof r[name] === "string" && r[name]) r[name] = Number((r[name] as string).replace(/,/g, ""));
  }
  return rows;
}

// "12,50", "1.234,5" and then also "2.000", as written with a semicolon between the cells. "0,500" alone may be a thousand's comma, so one
// cell of the column must say which it is.
const DECIMAL = /^-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d+)?$/, SURE = /\..*,|,(?!\d{3}$)/;
/** A number written the English way, which a sheet with decimal commas has none of. */
const ENGLISH = /^-?\d+\.(?:\d{1,2}|\d{4,})$|^-?\d{1,3}(?:,\d{2,3})*,\d{3}\.\d+$/;
/** Turns the columns of numbers written with a decimal comma into numbers. `lines`: the cells as they were written. */
function readDecimalCommas(rows: Record<string, unknown>[], lines: readonly string[][], names: readonly string[]): Record<string, unknown>[] {
  names.forEach((name, i) => {
    const cells = lines.map((l) => l[i]?.trim() ?? "");
    if (!cells.some((c) => SURE.test(c)) || !cells.every((c) => !c || DECIMAL.test(c))) return;
    rows.forEach((r, at) => { const c = cells[at]; if (c) r[name] = Number(c.replace(/\./g, "").replace(",", ".")); });
  });
  return rows;
}

/** Records named by the first line. A column without a name is "Column 3", and a name used twice gets a number. */
export function parseCsv(source: string): Record<string, unknown>[] {
  // Excel reads, and other programs write for it, a first line that only names the separator: "sep=;".
  const named = /^\uFEFF?"?sep=([,;\t])"?(?:\r\n?|\n)/i.exec(source);
  const text = named ? source.slice(named[0].length) : source.replace(/^\uFEFF/, ""), separator = named?.[1] ?? separatorOf(text);
  return records(csvFields(text, separator), separator);
}

function records([head = [], ...lines]: string[][], separator = ","): Record<string, unknown>[] {
  const names: string[] = [], taken = new Set<string>();
  let width = head.length;
  for (const l of lines) width = Math.max(width, l.length);
  // A line that ends in separators, as sheets often write them, has no more columns for that: one with neither a name nor a cell is left out.
  while (width > 1 && head.length && !head[width - 1]?.trim() && !lines.some((l) => l[width - 1]?.trim())) width--;
  for (let i = 0; i < width; i++) {
    const base = head[i]?.trim() || `Column ${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    names.push(name);
    taken.add(name);
  }
  const rows = readAmounts(lines.map((l) => Object.fromEntries(names.map((name, i) => [name, cellValue(l[i]?.trim() ?? "")]))), names);
  // Cells copied from a sheet have a tab between them whatever their commas mean: one number with a decimal point says it.
  return separator === ";" || (separator === "\t" && !lines.some((l) => l.some((c) => ENGLISH.test(c.trim())))) ? readDecimalCommas(rows, lines, names) : rows;
}

/** How a line of a script starts, or ends before a remark: one lined up with tabs is still a script. */
const CODE = /[;{}(,]\s*$|=>|^\s*\/\//;

/**
 * What a JSON text holds. An id of 16 digits or more is more than a number can hold, and its last digits would be made up: it is kept
 * as text, as in a CSV. Throws like JSON.parse.
 */
function parseJson(text: string): unknown {
  const value = JSON.parse(text) as unknown;
  if (!/\d{16}/.test(text)) return value;
  let long = false;
  const kept = text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (part) => {
    if (!/^-?\d{16,}$/.test(part) || Number.isSafeInteger(Number(part))) return part;
    long = true;
    return `"${part}"`;
  });
  return long ? JSON.parse(kept) : value;
}

const JSON_RECORDS = /^\uFEFF?\s*\[\s*\{/;
/** The end of a script that a value completes: an operator, an open bracket, "return". Not a finished "i++". */
const WAITING = /(?:[=([{,:?&|<>!*/%~]|(?<!\+)\+|(?<!-)-|\b(?:return|of|in|yield|await|default))\s*$/;

/** A JSON list that holds records and nothing else, or null: a list written as code (names without quotes) stays a script. */
function jsonRecords(text: string): Record<string, unknown>[] | null {
  try {
    const rows = parseJson(text.replace(/^\uFEFF/, "")) as unknown[];
    return rows.every((r) => !!r && typeof r === "object" && !Array.isArray(r)) && rows.some((r) => Object.keys(r as object).length) ? (rows as Record<string, unknown>[]) : null;
  } catch { return null; }
}

/** What a script has and the names of columns do not. */
const CODE_IN_NAMES = /[={}[\]<>`]|\w\(|\/\/|^\s*(?:const|let|var|import|return)\b/;

/** A first row that names the columns: words, or words and then years in a row ("Region", "2024", "2025"). */
function isHeading(row: readonly string[]): boolean {
  const cells = row.map((c) => cellValue(c.trim())), years = cells.filter((c): c is number => typeof c === "number");
  if (!cells.every((c) => c !== "")) return false;
  if (!years.length) return true;
  const step = (years[1] ?? 0) - (years[0] ?? 0);
  return typeof cells[0] === "string" && Math.abs(step) === 1 && years.every((y, i) => Number.isInteger(y) && y >= 1900 && y <= 2100 && y === (years[0] ?? 0) + i * step);
}

/** CSV text copied from a file or a message, or null: names, then at least two rows with a cell under each of them. */
function csvRecords(text: string): Record<string, unknown>[] | null {
  const separator = separatorOf(text.replace(/^\uFEFF/, "").trimStart());
  if (separator === "\t") return null;
  const rows = csvFields(text.replace(/^\uFEFF/, "").trim(), separator), names = rows[0] ?? [];
  if (rows.length < 3 || names.length < 2 || rows.some((r) => r.length !== names.length)) return null;
  return isHeading(names) && names.every((c) => !GROUPED.test(c.trim()) && !CODE_IN_NAMES.test(c)) && !rows.some((r) => CODE.test(r[0] ?? "") || /[;{(]\s*$/.test(r.at(-1) ?? "")) ? records(rows, separator) : null;
}

/**
 * Cells copied from a spreadsheet, as records, or null when the text is anything else. A sheet puts a tab between cells and gives
 * every row the same number of them. A first row that is no heading (a number in it, or a gap) is data, under "Column 1", "Column 2".
 * CSV text with names above two rows or more is data as well, and so is a JSON list of records, unless it lands where the script
 * (`before`) waits for a value, as after "const rows =".
 */
export function pastedTable(text: string, before = ""): Record<string, unknown>[] | null {
  if (text.length > DATA_MAX_BYTES) return null;
  if (JSON_RECORDS.test(text)) return WAITING.test(before) ? null : jsonRecords(text);
  // Not where a value is waited for either, nor between the backticks of a text the script reads itself.
  if (!text.includes("\t")) return WAITING.test(before) || before.split("`").length % 2 === 0 ? null : csvRecords(text);
  const rows = csvFields(text, "\t"), width = rows[0]?.length ?? 0;
  if (rows.length < 2 || width < 2) return null;
  if (rows.some((r) => r.length !== width || CODE.test(r[0])) || rows.every((r) => !r[0].trim())) return null;
  const named = isHeading(rows[0]);
  return records(named ? rows : [[], ...rows], "\t");
}

const OTHER_SHEETS = new Set(["ods", "numbers"]);
/** A ZIP (which many kinds of document are), a PDF, and what holds the byte that no text has. */
const isText = (body: string): boolean => !body.startsWith("PK\u0003\u0004") && !body.startsWith("%PDF-") && !body.includes("\u0000");

/** What the file holds. Throws in plain words when it can't be read as what its name says it is. */
export function readData(name: string, text: string): unknown {
  const kind = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  const body = text.replace(/^\uFEFF/, "");
  if (!body.trim()) throw new Error("The file is empty.");
  if (OTHER_SHEETS.has(kind ?? "")) throw new Error("Play can’t read this kind of spreadsheet. Save it as .xlsx or CSV and open that, or copy its cells and paste them here.");
  if (!isText(body)) throw new Error("It is not a text file. Play opens CSV, Excel, JSON and text files.");
  if (kind === "json") {
    try { return parseJson(body); } catch { /* it may be a value on each line */ }
    try { const values = jsonLines(body); if (values.length > 1) return values; } catch { /* nor is it that */ }
    throw new Error("The file is not valid JSON.");
  }
  if (kind === "jsonl" || kind === "ndjson") return jsonLines(body);
  if (kind === "txt") return body;
  return parseCsv(body);
}

/** A JSON value on each line, as many programs export a list, whatever they call the file. */
const jsonLines = (body: string): unknown[] => body.split(/\r?\n/).flatMap((line, i) => {
  if (!line.trim()) return [];
  try { return [parseJson(line)]; } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); }
});

/** Whether the name is of a workbook, which @mini/bring/sheet turns into CSV text first. */
export const isWorkbook = (name: string): boolean => /\.xls[xmb]?$/i.test(name);

/** What Play says of an opened file: with several sheets, which one it is. */
export const openedLine = (file: string, book?: { sheet: string; others: number }): string =>
  `${book?.others ? `The sheet “${book.sheet}” of ${file} is open, not its ${book.others === 1 ? "other one" : `${book.others} others`}.` : `${file} is open.`} Scripts can use it as`;

const RESERVED = new Set("break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield async await".split(" "));

/** A script's name for the file: "Orders 2026.csv" is `orders2026`. */
export function variableFor(name: string, taken: (n: string) => boolean = () => false): string {
  const words = name.replace(/\.[a-z]+$/i, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const joined = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : /^[A-Z]+$/.test(w) ? w.toLowerCase() : w[0].toLowerCase() + w.slice(1))).join("");
  const id = !joined ? "data" : /^\d/.test(joined) ? `data${joined}` : joined;
  return RESERVED.has(id) || taken(id) ? `${id}Data` : id;
}
