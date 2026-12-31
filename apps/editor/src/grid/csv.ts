// "Tables as a grid" (Labs): a .csv or .tsv text read into cells, and every edit given back as the smallest change to that
// text. No imports, so it is unit-tested alone. Offsets are offsets into the text, so they are CodeMirror positions too.

/** One text change: put `insert` in place of `from..to`. */
export interface Change { from: number; to: number; insert: string }

/** The text as cells. Cell `i` of the file is `text.slice(from[i], to[i])`, quotes included; row `r` holds the cells `first[r]` up to `first[r + 1]`. */
export interface Table {
  text: string;
  delim: string;
  rows: number;
  /** Cells in the longest row. */
  cols: number;
  first: number[];
  from: number[];
  to: number[];
  /** The text ends with a line break, so the next row starts right at the end. */
  ended: boolean;
  /** Where the first cell starts: 1 after a byte order mark. */
  start: number;
}

export type Parsed = { ok: true; table: Table } | { ok: false; reason: string };

/** Above this many rows the file stays as text. */
export const MAX_ROWS = 50_000;
/** Above this many cells in one row the file stays as text: such a file is not read as a table by a person. */
export const MAX_COLS = 1_000;

const QUOTE = 34, LF = 10, CR = 13;

/** The separator of a file: a tab for .tsv, else the one that splits the first lines most evenly (a comma when nothing does). */
export function detectDelim(text: string, name = ""): string {
  if (/\.tsv$/i.test(name)) return "\t";
  const marks = [",", ";", "\t", "|"];
  const counts = marks.map(() => [] as number[]);
  let row = marks.map(() => 0), quoted = false, any = false, lines = 0;
  const end = Math.min(text.length, 64_000);
  const close = () => { if (any) { row.forEach((n, k) => { counts[k]?.push(n); }); lines++; } row = marks.map(() => 0); any = false; };
  for (let i = 0; i < end && lines < 20; i++) {
    const ch = text[i] as string;
    if (ch === '"') { quoted = !quoted; any = true; continue; }
    if (quoted) continue;
    if (ch === "\n") { close(); continue; }
    if (ch === "\r") continue;
    any = true;
    const k = marks.indexOf(ch);
    if (k >= 0) row[k] = (row[k] ?? 0) + 1;
  }
  if (lines < 20 && end === text.length) close();
  let best = ",", bestScore = 0;
  marks.forEach((mark, k) => {
    const seen = counts[k] ?? [];
    const head = seen[0] ?? 0;
    if (!head) return;
    // A separator splits every line the same way; a comma inside a sentence or a price does not.
    const same = seen.filter((n) => n === head).length / seen.length;
    const score = same * 100 + Math.min(head, 50) / 50;
    if (score > bestScore) { best = mark; bestScore = score; }
  });
  return best;
}

const lineOf = (text: string, at: number): number => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };

/** Read `text` as a table. Refused, with a plain sentence, when its quotes do not add up or it is too big. */
export function parseTable(text: string, delim: string): Parsed {
  const d = delim.charCodeAt(0), n = text.length, start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const first: number[] = [], from: number[] = [], to: number[] = [];
  let i = start, cols = 0, ended = false;
  while (i < n) {
    first.push(from.length);
    if (first.length > MAX_ROWS + 1) return { ok: false, reason: `This file has more than ${MAX_ROWS.toLocaleString()} rows, so it opens as text.` };
    const rowFirst = from.length;
    for (;;) {
      const at = i;
      if (text.charCodeAt(i) === QUOTE) {
        i++;
        for (;;) {
          const q = text.indexOf('"', i);
          if (q < 0) return { ok: false, reason: `This file opens as text because the quotation mark on line ${lineOf(text, at)} is never closed.` };
          if (text.charCodeAt(q + 1) === QUOTE) { i = q + 2; continue; }
          i = q + 1;
          break;
        }
        const c = i < n ? text.charCodeAt(i) : LF;
        if (c !== d && c !== LF && c !== CR) return { ok: false, reason: `This file opens as text because there is text after a closing quotation mark on line ${lineOf(text, i)}.` };
      } else {
        while (i < n) { const c = text.charCodeAt(i); if (c === d || c === LF || c === CR) break; i++; }
      }
      from.push(at); to.push(i);
      if (i < n && text.charCodeAt(i) === d) { i++; continue; }
      break;
    }
    const wide = from.length - rowFirst;
    if (wide > MAX_COLS) return { ok: false, reason: `This file has more than ${MAX_COLS.toLocaleString()} columns, so it opens as text.` };
    if (wide > cols) cols = wide;
    if (i >= n) { ended = false; break; }
    if (text.charCodeAt(i) === CR && text.charCodeAt(i + 1) === LF) i += 2; else i++;
    ended = true;
  }
  const rows = first.length;
  first.push(from.length);
  return { ok: true, table: { text, delim, rows, cols, first, from, to, ended, start } };
}

const at = (list: number[], i: number): number => list[i] ?? 0;

/** How many cells row `r` has (0 past the end). */
export const rowLen = (t: Table, r: number): number => (r >= 0 && r < t.rows ? at(t.first, r + 1) - at(t.first, r) : 0);
/** Where row `r` starts, and where its last cell ends. */
export const rowFrom = (t: Table, r: number): number => at(t.from, at(t.first, r));
export const rowTo = (t: Table, r: number): number => at(t.to, at(t.first, r + 1) - 1);
/** Where row `r` ends with its line break: the start of the next row, or the end of the text. */
const rowNext = (t: Table, r: number): number => (r + 1 < t.rows ? rowFrom(t, r + 1) : t.text.length);

const raw = (t: Table, r: number, c: number): string => { if (c < 0 || c >= rowLen(t, r)) return ""; const i = at(t.first, r) + c; return t.text.slice(at(t.from, i), at(t.to, i)); };
const isQuoted = (s: string): boolean => s.charCodeAt(0) === QUOTE;

/** The value a person reads in a cell; "" for one the row does not have. */
export function cellValue(t: Table, r: number, c: number): string {
  const s = raw(t, r, c);
  return isQuoted(s) ? s.slice(1, -1).replaceAll('""', '"') : s;
}

/** A value as it is written in the file: in quotes only when it needs them, or when the cell already had them. */
export function encodeCell(value: string, delim: string, keepQuotes = false): string {
  const v = value.replace(/\r\n?/g, "\n");
  const needs = v.includes(delim) || v.includes('"') || v.includes("\n");
  return needs || (keepQuotes && v !== "") ? `"${v.replaceAll('"', '""')}"` : v;
}

/** The text of a new, empty row of `cols` cells. One empty cell alone would be a blank line, which reads as no row at all at the end of a file. */
const blankRow = (cols: number, delim: string): string => (cols > 1 ? delim.repeat(cols - 1) : '""');

export interface CellEdit { row: number; col: number; value: string }

/** The changes that put these values in. A cell that already reads so is left alone; one past the end of its row, or past the last row, is made. */
export function setCells(t: Table, edits: readonly CellEdit[]): Change[] {
  const byRow = new Map<number, Map<number, string>>();
  for (const e of edits) { const row = byRow.get(e.row) ?? new Map<number, string>(); row.set(e.col, e.value); byRow.set(e.row, row); }
  const out: Change[] = [];
  let lastNew = -1;
  for (const [r, cells] of [...byRow].sort((a, b) => a[0] - b[0])) {
    if (r >= t.rows) { if ([...cells.values()].some((v) => v !== "")) lastNew = r; continue; }
    const len = rowLen(t, r);
    let tail = "", width = len;
    for (const [c, value] of [...cells].sort((a, b) => a[0] - b[0])) {
      if (c < len) {
        if (cellValue(t, r, c) === value) continue;
        const i = at(t.first, r) + c, was = raw(t, r, c);
        const next = encodeCell(value, t.delim, isQuoted(was));
        out.push({ from: at(t.from, i), to: at(t.to, i), insert: next === "" && len === 1 ? '""' : next });
      } else if (value !== "") {
        tail += t.delim.repeat(c - width + 1) + encodeCell(value, t.delim);
        width = c + 1;
      }
    }
    if (tail) out.push({ from: rowTo(t, r), to: rowTo(t, r), insert: tail });
  }
  if (lastNew >= 0) {
    // Rows past the end: each is as wide as the table, so the file stays even.
    const lines: string[] = [];
    let width = Math.max(t.cols, 1);
    for (const [r, cells] of byRow) if (r >= t.rows) for (const [c, v] of cells) if (v !== "") width = Math.max(width, c + 1);
    for (let r = t.rows; r <= lastNew; r++) {
      const cells = byRow.get(r) ?? new Map<number, string>();
      lines.push(width === 1 ? encodeCell(cells.get(0) ?? "", t.delim) || '""' : Array.from({ length: width }, (_, c) => encodeCell(cells.get(c) ?? "", t.delim)).join(t.delim));
    }
    const end = t.text.length, open = t.rows > 0 && !t.ended;
    out.push({ from: end, to: end, insert: `${open ? "\n" : ""}${lines.join("\n")}${open ? "" : "\n"}` });
  }
  return out;
}

/** The change that puts an empty row at `row` (0 up to the number of rows). */
export function insertRow(t: Table, row: number, cols = Math.max(t.cols, 1)): Change[] {
  const line = blankRow(cols, t.delim);
  if (row < t.rows) { const p = rowFrom(t, row); return [{ from: p, to: p, insert: `${line}\n` }]; }
  const end = t.text.length;
  return [{ from: end, to: end, insert: t.rows > 0 && !t.ended ? `\n${line}` : `${line}\n` }];
}

/** The changes that take these rows out, with their line breaks. */
export function deleteRows(t: Table, rows: readonly number[]): Change[] {
  const list = [...new Set(rows)].filter((r) => r >= 0 && r < t.rows).sort((a, b) => a - b);
  const out: Change[] = [];
  for (const r of list) {
    const last = out.at(-1), from = rowFrom(t, r), to = rowNext(t, r);
    if (last && last.to === from) last.to = to; else out.push({ from, to, insert: "" });
  }
  // The last row of a file without a closing line break takes the break before it along, so no empty line is left.
  const tail = out.at(-1);
  if (tail && !t.ended && tail.to === t.text.length && tail.from > t.start) {
    tail.from--;
    if (t.text.charCodeAt(tail.from) === LF && t.text.charCodeAt(tail.from - 1) === CR) tail.from--;
  }
  return out;
}

const blankLine = (t: Table, r: number): boolean => rowLen(t, r) === 1 && rowTo(t, r) === rowFrom(t, r);

/** The changes that put an empty column at `col`. A row too short to reach it, and a blank line, are left as they are. */
export function insertCol(t: Table, col: number): Change[] {
  const out: Change[] = [];
  for (let r = 0; r < t.rows; r++) {
    const len = rowLen(t, r);
    if (col > len || (t.cols > 1 && blankLine(t, r))) continue;
    const p = col < len ? at(t.from, at(t.first, r) + col) : rowTo(t, r);
    out.push({ from: p, to: p, insert: t.delim });
  }
  return out;
}

/** The changes that take the columns `a` to `b` out. Never the last one left. */
export function deleteCols(t: Table, a: number, b: number): Change[] {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.max(a, b);
  if (hi - lo + 1 >= t.cols) return [];
  const out: Change[] = [];
  for (let r = 0; r < t.rows; r++) {
    const len = rowLen(t, r), i = at(t.first, r);
    if (lo >= len) continue;
    const end = Math.min(hi, len - 1), left = len - (end - lo + 1);
    let from: number, to: number;
    if (end < len - 1) { from = at(t.from, i + lo); to = at(t.from, i + end + 1); }
    else if (lo > 0) { from = at(t.to, i + lo - 1); to = at(t.to, i + end); }
    else { from = at(t.from, i); to = at(t.to, i + end); }
    // One empty cell left alone would be a blank line: it keeps a pair of quotes, so the row stays a row.
    const alone = left === 1 && raw(t, r, end < len - 1 ? len - 1 : 0) === "";
    if (from !== to || alone) out.push({ from, to, insert: alone ? '""' : "" });
  }
  return out;
}

/** Where columns came in or went between two readings of a table, judged by its first row, and how many (less than 0: went). Null when it is as wide as it was. */
export function movedCols(was: Table, now: Table): { at: number; by: number } | null {
  const by = now.cols - was.cols, least = Math.min(rowLen(was, 0), rowLen(now, 0));
  if (!by) return null;
  // The first row is as long as it was: only a longer row under it grew or shrank, at its end.
  if (rowLen(was, 0) === rowLen(now, 0)) return { at: Math.min(was.cols, now.cols), by };
  let i = 0;
  while (i < least && cellValue(was, 0, i) === cellValue(now, 0, i)) i++;
  return { at: i, by };
}

/** The cell a position of the text is in. */
export function cellAt(t: Table, pos: number): { row: number; col: number } {
  if (!t.rows) return { row: 0, col: 0 };
  let lo = 0, hi = t.rows - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rowFrom(t, mid) <= pos) lo = mid; else hi = mid - 1; }
  const base = at(t.first, lo), len = rowLen(t, lo);
  let col = 0;
  while (col + 1 < len && at(t.from, base + col + 1) <= pos) col++;
  return { row: lo, col };
}

/** Where a cell starts in the text (inside its quotes); the end of the row for one the row does not have. */
export function cellStart(t: Table, r: number, c: number): number {
  if (!t.rows) return t.start;
  if (r >= t.rows) return t.text.length;
  if (c >= rowLen(t, r)) return rowTo(t, r);
  const p = at(t.from, at(t.first, r) + c);
  return t.text.charCodeAt(p) === QUOTE ? p + 1 : p;
}

export const applyChanges = (text: string, changes: readonly Change[]): string => {
  let out = "", p = 0;
  for (const c of changes) { out += text.slice(p, c.from) + c.insert; p = c.to; }
  return out + text.slice(p);
};

// ---------------------------------------------------------------- a block of cells on the clipboard

/** Cells as a spreadsheet reads them from the clipboard: tabs between, a line each, quotes where a cell holds a tab, a line break or a quote. An empty cell alone on the last line has its line ended, or it would read as none. */
export const toClipboard = (block: readonly (readonly string[])[]): string => {
  const text = block.map((row) => row.map((v) => encodeCell(v, "\t")).join("\t")).join("\n");
  return text.endsWith("\n") ? `${text}\n` : text;
};

/** A block copied from a spreadsheet, or any text with tabs and lines. Text whose quotes do not add up is taken as it stands. */
export function fromClipboard(text: string): string[][] {
  const clean = text.replace(/\r\n?/g, "\n");
  const p = parseTable(clean, "\t");
  if (!p.ok) return clean.replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
  const t = p.table;
  return Array.from({ length: t.rows }, (_, r) => Array.from({ length: rowLen(t, r) }, (_, c) => cellValue(t, r, c)));
}

// ---------------------------------------------------------------- numbers

/** A cell as a number, or null. Money signs, a percent sign and thousands separators are read; a code with leading zeros is not a number. */
export function toNumber(value: string, decimalComma = false): number | null {
  let s = value.trim();
  if (!s || s.length > 40 || !/\d/.test(s)) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1).trim(); }
  s = s.replace(/^([+-]?)\s*[$€£¥₹]\s*/, "$1").replace(/\s*[%€$£¥₹]$/, "").replace(/^−/, "-");
  if (/^[+-]?0\d/.test(s)) return null;
  if (decimalComma) return /^[+-]?(\d+|\d{1,3}([.\u00a0\u202f ]\d{3})+)(,\d+)?$/.test(s) ? sign * Number(s.replace(/[.\u00a0\u202f ]/g, "").replace(",", ".")) : null;
  if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return sign * Number(s);
  // Groups of three, or the Indian grouping (12,34,567).
  if (/^[+-]?(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})+,\d{3})(\.\d+)?$/.test(s)) return sign * Number(s.replaceAll(",", ""));
  return null;
}

/** Whether this file writes 1.234,50: only one separated by semicolons can, and only when a cell of it does. */
export const usesDecimalComma = (t: Table): boolean => t.delim === ";" && /(^|[;\n])"?[+-]?[\d.]*\d,\d+"?\s*[%€]?\s*(?=;|\r|\n|$)/.test(t.text.slice(0, 64_000));

/** Whether the cells of `col` are numbers, judged from the first rows that have something in them. */
export function isNumericCol(t: Table, col: number, header: boolean): boolean {
  const comma = usesDecimalComma(t);
  let seen = 0, nums = 0;
  for (let r = header ? 1 : 0; r < t.rows && seen < 200 && r < 2_000; r++) {
    const v = cellValue(t, r, col);
    if (!v.trim()) continue;
    seen++;
    if (toNumber(v, comma) !== null) nums++;
  }
  return seen > 0 && nums / seen >= 0.8;
}

export interface Stats { count: number; numbers: number; sum: number; average: number; percent: boolean; decimals: number }

/** Sum and average of the numbers among these cells, and how many cells have something in them. */
export function stats(values: Iterable<string>, decimalComma = false): Stats {
  let count = 0, numbers = 0, sum = 0, percents = 0, decimals = 0;
  for (const v of values) {
    if (!v.trim()) continue;
    count++;
    const n = toNumber(v, decimalComma);
    if (n === null) continue;
    numbers++; sum += n;
    if (/%\s*\)?$/.test(v)) percents++;
    const frac = (decimalComma ? /,(\d+)/ : /\.(\d+)/).exec(v)?.[1]?.length ?? 0;
    if (frac > decimals) decimals = frac;
  }
  return { count, numbers, sum, average: numbers ? sum / numbers : 0, percent: numbers > 0 && percents === numbers, decimals };
}

// ---------------------------------------------------------------- the view: sorting and filtering, never the file

export interface Sort { col: number; dir: 1 | -1 }

const matches = (t: Table, r: number, low: string): boolean => {
  for (let c = 0, n = rowLen(t, r); c < n; c++) if (cellValue(t, r, c).toLowerCase().includes(low)) return true;
  return false;
};

/** The file's rows in the order they are shown, or null for the file's own order with nothing left out. The header row is not among them. */
export function viewRows(t: Table, header: boolean, sort: Sort | null, filter: string): number[] | null {
  const low = filter.trim().toLowerCase();
  if (!sort && !low) return null;
  const out: number[] = [];
  for (let r = header ? 1 : 0; r < t.rows; r++) if (!low || matches(t, r, low)) out.push(r);
  if (!sort) return out;
  const comma = usesDecimalComma(t), numeric = isNumericCol(t, sort.col, header);
  const keys = new Map<number, { s: string; n: number | null }>();
  for (const r of out) { const s = cellValue(t, r, sort.col).trim(); keys.set(r, { s, n: numeric && s ? toNumber(s, comma) : null }); }
  const text = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  // Empty cells stay last whichever way it is sorted; equal cells keep the file's order.
  return out.sort((a, b) => {
    const x = keys.get(a), y = keys.get(b);
    if (!x || !y) return a - b;
    if (!x.s || !y.s) return x.s ? -1 : y.s ? 1 : a - b;
    if (x.n !== null && y.n !== null) return (x.n - y.n) * sort.dir || a - b;
    if (x.n !== null || y.n !== null) return (x.n !== null ? -1 : 1) * sort.dir;
    return text.compare(x.s, y.s) * sort.dir || a - b;
  });
}

/** The shown order after an empty row went into the file at `row`, shown right after place `after` (-1: first). */
export function viewAfterInsert(view: readonly number[], row: number, after: number): number[] {
  const out = view.map((r) => (r >= row ? r + 1 : r));
  out.splice(after + 1, 0, row);
  return out;
}

/** The shown order after these rows left the file. */
export function viewAfterDelete(view: readonly number[], rows: readonly number[]): number[] {
  const gone = [...new Set(rows)].sort((a, b) => a - b), set = new Set(gone);
  const before = (r: number): number => { let lo = 0, hi = gone.length; while (lo < hi) { const mid = (lo + hi) >> 1; if ((gone[mid] ?? 0) < r) lo = mid + 1; else hi = mid; } return lo; };
  return view.filter((r) => !set.has(r)).map((r) => r - before(r));
}

/** A column's letter, as a spreadsheet names it (A, B, … Z, AA). */
export function colLetter(c: number): string { let s = ""; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }
