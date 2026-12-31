// Reading and writing CSV text (RFC 4180, read leniently). No imports and no host calls, so it runs anywhere.
// Reading is one pass over the text: quoted fields may hold the separator, doubled quotes and line breaks; a byte-order
// mark is dropped; lines may end in LF, CRLF or CR; blank lines are skipped. A quote that never closes ends the reading
// there, and the caller is told on which line it began, so a damaged file is never half-understood in silence.

export interface CsvResult {
  /** One array of fields per row, the header row included. */
  rows: string[][];
  /** The line of the file each row starts on (1-based), for messages a person can follow. */
  lines: number[];
  /** Set when a quoted field never closes: the line that quote is on. Rows before it are in `rows`. */
  unclosedAt?: number;
}

const SPACE = 32, QUOTE = 34, LF = 10, CR = 13, COMMA = 44, SEMICOLON = 59, TAB = 9;

/** The separator a line has most of, how many of them, and where the line ends. */
function marksOf(text: string, from: number): { sep: number; n: number; end: number; counts: ReadonlyMap<number, number> } {
  const counts = new Map<number, number>([[COMMA, 0], [SEMICOLON, 0], [TAB, 0]]);
  let quoted = false, end = from;
  for (; end < text.length; end++) {
    const c = text.charCodeAt(end);
    if (c === QUOTE) quoted = !quoted;
    else if (!quoted && (c === LF || c === CR)) break;
    else if (!quoted && counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let sep = COMMA, n = counts.get(COMMA) ?? 0;
  for (const [mark, times] of counts) if (times > n) { sep = mark; n = times; }
  return { sep, n, end, counts };
}
/** Lines above a table that hold no separator: its title, the name of the bank. */
const TITLES = 10;
/**
 * Most exports use commas; some locales write semicolons or tabs. The first line decides. Under a title, two lines of three cells or
 * more that agree do: in a list of one column a semicolon is only punctuation.
 */
function pickSeparator(text: string, from: number): number {
  let line = marksOf(text, from);
  if (line.n) return line.sep;
  for (let i = 0; i < TITLES && !line.n && line.end < text.length; i++) line = marksOf(text, line.end + 1);
  if (line.n < 2 || line.sep === COMMA) return COMMA;
  const next = marksOf(text, line.end + (text.charCodeAt(line.end) === CR && text.charCodeAt(line.end + 1) === LF ? 2 : 1));
  return next.counts.get(line.sep) === line.n ? line.sep : COMMA;
}

export function parseCsv(text: string): CsvResult {
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  // Excel's own way to name the separator, in a line before the first ("sep=;"). It is no row, and never the names of the columns.
  const named = /^"?sep=([,;\t])"?(?:\r\n|\r|\n)/i.exec(text.slice(i, i + 12));
  i += named?.[0].length ?? 0;
  const sep = named?.[1]?.charCodeAt(0) ?? pickSeparator(text, i);
  const out: CsvResult = { rows: [], lines: [] };
  let line = named ? 2 : 1;
  let row: string[] = [];
  let rowLine = line;
  const endRow = () => {
    if (row.length > 1 || row[0] !== "") { out.rows.push(row); out.lines.push(rowLine); }
    row = [];
  };
  /** The end of an unquoted run: the next separator or line break, or the end of the text. */
  const plainEnd = (from: number) => {
    let k = from;
    for (; k < n; k++) {
      const c = text.charCodeAt(k);
      if (c === sep || c === LF || c === CR) break;
    }
    return k;
  };
  /** Where the quote of a cell written as `, "cell"` is: spaces, a quote that closes, and nothing else after it. Else where the cell starts. */
  const quoteAfterSpaces = (from: number): number => {
    let k = from;
    while (text.charCodeAt(k) === SPACE) k++;
    if (k === from || text.charCodeAt(k) !== QUOTE) return from;
    let end = text.indexOf('"', k + 1);
    while (end >= 0 && text.charCodeAt(end + 1) === QUOTE) end = text.indexOf('"', end + 2);
    return end >= 0 && !text.slice(end + 1, plainEnd(end + 1)).trim() ? k : from;
  };
  while (i < n) {
    let field: string;
    i = quoteAfterSpaces(i);
    if (text.charCodeAt(i) === QUOTE) {
      const quoteLine = line;
      let j = i + 1, from = j, value = "", closed = false;
      while (j < n) {
        const c = text.charCodeAt(j);
        if (c === QUOTE) {
          if (text.charCodeAt(j + 1) !== QUOTE) { closed = true; break; }
          value += text.slice(from, j + 1);
          j += 2;
          from = j;
        } else {
          if (c === LF || (c === CR && text.charCodeAt(j + 1) !== LF)) line++;
          j++;
        }
      }
      if (!closed) { out.unclosedAt = quoteLine; return out; }
      const rest = plainEnd(j + 1);
      field = value + text.slice(from, j) + text.slice(j + 1, rest);
      i = rest;
    } else {
      const end = plainEnd(i);
      field = text.slice(i, end);
      i = end;
    }
    row.push(field);
    if (i >= n) break;
    if (text.charCodeAt(i) === sep) {
      i++;
      if (i >= n) row.push("");
      continue;
    }
    i += text.charCodeAt(i) === CR && text.charCodeAt(i + 1) === LF ? 2 : 1;
    line++;
    endRow();
    rowLine = line;
  }
  if (row.length) endRow();
  return out;
}

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^'*[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n;\t]|^\s|\s$/;

const field = (value: string | number): string => {
  if (typeof value === "number") return String(value);
  const text = FORMULA.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Takes back the apostrophe `toCsv` put in front of a cell, so a file read back holds what was written. */
export const unguard = (cell: string): string => (/^''*[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell);

/**
 * Comma-separated text with CRLF line ends and a byte-order mark, the form every spreadsheet opens with its letters intact.
 * Words that would run as a formula are kept as words; pass a number to have it written as a number.
 */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return `\ufeff${rows.map((row) => `${row.map(field).join(",")}\r\n`).join("")}`;
}

/** A column's name with case, spaces and marks set aside: "Due Date", "due_date" and "due-date" are one. */
export const columnKey = (name: string): string => name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export interface CsvTable {
  /** The header as written. */
  columns: string[];
  /** One entry per row after the header, with the line of the file it starts on. */
  rows: { line: number; cells: string[] }[];
  unclosedAt?: number;
  /** Where the first column with one of these names is, or -1. Names are compared by `columnKey`, in the order given. */
  find(...names: string[]): number;
}

/** A CSV file whose first row names its columns. */
export function readTable(text: string): CsvTable {
  const { rows, lines, unclosedAt } = parseCsv(text);
  const columns = (rows[0] ?? []).map((c) => c.trim());
  const keys = columns.map(columnKey);
  return {
    columns,
    rows: rows.slice(1).map((cells, i) => ({ line: lines[i + 1] ?? 0, cells })),
    ...(unclosedAt === undefined ? {} : { unclosedAt }),
    find: (...names) => {
      for (const name of names) {
        const at = keys.indexOf(columnKey(name));
        if (at >= 0) return at;
      }
      return -1;
    },
  };
}
