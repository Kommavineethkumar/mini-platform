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

const QUOTE = 34, LF = 10, CR = 13, COMMA = 44, SEMICOLON = 59, TAB = 9;

/** Most exports use commas; some locales write semicolons or tabs. The first line decides. */
function pickSeparator(text: string, from: number): number {
  const counts = new Map<number, number>([[COMMA, 0], [SEMICOLON, 0], [TAB, 0]]);
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === QUOTE) quoted = !quoted;
    else if (!quoted && (c === LF || c === CR)) break;
    else if (!quoted && counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best = COMMA, most = counts.get(COMMA) ?? 0;
  for (const [sep, n] of counts) if (n > most) { best = sep; most = n; }
  return best;
}

export function parseCsv(text: string): CsvResult {
  const n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const sep = pickSeparator(text, i);
  const out: CsvResult = { rows: [], lines: [] };
  let line = 1;
  let row: string[] = [];
  let rowLine = 1;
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
  while (i < n) {
    let field: string;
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

const needsQuotes = /[",\r\n;\t]|^\s|\s$/;
const csvField = (value: string) => (needsQuotes.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Comma-separated text with CRLF line ends, the form spreadsheets and password managers read. */
export function toCsv(rows: string[][]): string {
  return rows.map(row => `${row.map(csvField).join(",")}\r\n`).join("");
}
