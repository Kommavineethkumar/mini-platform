// CSV and its relatives: text with a separator. The text stays as it is in the file and cells are places in it, so a save
// changes only the cells that were typed in, and the rest goes back byte for byte.

import { type FileSheet, type SheetChanges, TableError, type TableFile } from "../types";
import { findHeading, LOOKED_AT, peekText } from "./heading";
import { keyOf, type Tally } from "./column";
import { cannotSave, damaged, leftOut, MAX_COLS, MAX_ROWS, passedOver } from "./limits";
import { openSheet, plainMade, type OpenSheet, type Source } from "./sheet";
import type { Work } from "./work";

const QUOTE = 34, LF = 10, CR = 13, SPACE = 32;
type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

// ---------------------------------------------------------------------------------------------- bytes and text

/** Decode a stretch at a time. Null when the bytes are not text in this encoding. */
async function decode(bytes: Uint8Array, encoding: Encoding, work: Work): Promise<string | null> {
  const decoder = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }), out: string[] = [], step = 1 << 20;
  try {
    for (let i = 0; i < bytes.length; i += step) {
      out.push(decoder.decode(bytes.subarray(i, i + step), { stream: true }));
      if (work.due()) await work.rest((i + step) / bytes.length);
    }
    out.push(decoder.decode());
  } catch (e) {
    if (e instanceof TableError) throw e;
    return null;
  }
  return out.join("");
}

async function toText(bytes: Uint8Array, work: Work): Promise<{ text: string; encoding: Encoding }> {
  if (bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0xfe && bytes[1] === 0xff) {
    const encoding = bytes[0] === 0xff ? "utf-16le" : "utf-16be", text = await decode(bytes, encoding, work);
    if (text === null) throw damaged();
    return { text, encoding };
  }
  if (bytes.subarray(0, 1 << 16).includes(0)) throw new TableError("not-a-table", "This file does not hold a table that can be read here. Tables opens .csv and .xlsx files.");
  const utf8 = await decode(bytes, "utf-8", work);
  if (utf8 !== null) return { text: utf8, encoding: "utf-8" };
  // Every byte means something in this one, so what is read can always be written back.
  return { text: (await decode(bytes, "windows-1252", work)) ?? "", encoding: "windows-1252" };
}

let western: Map<number, number> | undefined;
function toWestern(text: string): Uint8Array {
  if (!western) { western = new Map(); const all = new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, i) => i)); for (let i = 0; i < 256; i++) western.set(all.charCodeAt(i), i); }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), b = c < 128 ? c : western.get(c);
    if (b === undefined) {
      const bad = String.fromCodePoint(text.codePointAt(i) ?? 0xfffd);
      // The rest of the file is written this way too. Changing it all to UTF-8 would keep the character, and break every other
      // letter with an accent for the program that made the file, so that is left for the person to decide.
      throw cannotSave(`This file uses an older text format that can't hold “${bad}”. Leave that character out, or save the file as “CSV UTF-8” first.`);
    }
    out[i] = b;
  }
  return out;
}
function toUtf16(text: string, little: boolean): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i * 2 + (little ? 0 : 1)] = c & 255; out[i * 2 + (little ? 1 : 0)] = c >> 8; }
  return out;
}
const encoder = new TextEncoder();
const encode = (text: string, encoding: Encoding): Uint8Array =>
  encoding === "utf-8" ? encoder.encode(text) : encoding === "windows-1252" ? toWestern(text) : toUtf16(text, encoding === "utf-16le");

// ---------------------------------------------------------------------------------------------- the separator

// A tie goes to the one a person is least likely to write inside a cell: "1,5;2,5" is two numbers, not three.
const MARKS = ["\t", ";", "|", ","];

/** The separator that splits the first lines most evenly. A title above the table counts for little, as most lines decide. */
export function separatorOf(text: string, start = 0): string {
  const lines: number[][] = [], end = Math.min(text.length, start + 64_000);
  let row = MARKS.map(() => 0), quoted = false, any = false, before = "\n";
  const close = (): void => { if (any) lines.push(row); row = MARKS.map(() => 0); any = false; };
  for (let i = start; i < end && lines.length < 100; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') i++; else quoted = false; } continue; }
    if (ch === '"' && (before === "\n" || before === "\r" || MARKS.includes(before))) { quoted = true; any = true; before = ch; continue; }
    before = ch;
    if (ch === "\n" || ch === "\r") { close(); continue; }
    any = true;
    const k = MARKS.indexOf(ch);
    if (k >= 0) row[k]++;
  }
  if (lines.length < 100 && end === text.length) close();
  let best = ",", most = 0;
  for (const [k, mark] of MARKS.entries()) {
    const times = new Map<number, number>();
    for (const l of lines) if (l[k]) times.set(l[k], (times.get(l[k]) ?? 0) + 1);
    // Rows of uneven length still speak for their separator, at a lower rate than even ones.
    const even = Math.max(0, ...times.values()), some = [...times.values()].reduce((a, b) => a + b, 0);
    const score = even + (some - even) * 0.5;
    // A mark on a few lines only is punctuation.
    if (score > most && (mark === "," || score >= lines.length * 0.3)) { best = mark; most = score; }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------- cells as places in the text

/** Grows by doubling: how many cells a file has is known only at its end. */
class Places {
  list: Uint32Array;
  length = 0;
  constructor(size: number) { this.list = new Uint32Array(Math.max(16, size)); }
  push(n: number): void { if (this.length === this.list.length) { const more = new Uint32Array(this.length * 2); more.set(this.list); this.list = more; } this.list[this.length++] = n; }
  done(): Uint32Array { return this.length < this.list.length * 0.8 ? this.list.slice(0, this.length) : this.list.subarray(0, this.length); }
}

/**
 * Cell `c` of row `r` is `text.slice(from[first[r] + c], from[first[r] + c + 1] - 1)`: each row's places end with one past its
 * last cell. Rows with nothing in them are left out, as are cells past the last column that is opened.
 */
interface Cells { from: Uint32Array; first: Uint32Array; rows: number; width: number; wider: boolean; more: boolean; /** Where the last row with something in it ends, before its line break. */ end: number; /** The file's own line break. */ eol: string }

async function split(text: string, start: number, delim: string, work: Work): Promise<Cells> {
  const d = delim.charCodeAt(0), n = text.length, limit = MAX_ROWS + 25;
  const from = new Places(n / 8), first = new Places(n / 64);
  let eol = "";
  let i = start, width = 0, wider = false, more = false, end = start, rows = 0, turns = 0, quotes = true;
  // The first character of a flattened text: joined pieces are put together here, once.
  text.charCodeAt(0);
  while (i < n) {
    const at = from.length;
    let cols = 0, filled = false, stop: number;
    for (;;) {
      if (cols < MAX_COLS && !more) from.push(i); else if (cols === MAX_COLS && !more) { from.push(i); wider = true; }
      cols++;
      stop = -1;
      if (quotes && text.charCodeAt(i) === QUOTE) {
        let q = i + 1;
        for (;;) {
          q = text.indexOf('"', q);
          if (q < 0 || text.charCodeAt(q + 1) !== QUOTE) break;
          q += 2;
        }
        if (q < 0) quotes = false; // A quote that never closes is a character like any other, and so are those after it.
        else {
          let e = q + 1;
          while (e < n && text.charCodeAt(e) === SPACE) e++;
          const c = e < n ? text.charCodeAt(e) : LF;
          // Anything else after the closing quote: the cell only starts with one, as in "Big" Tom.
          if (c === d || c === LF || c === CR) { stop = e; filled ||= q > i + 1; }
        }
      }
      if (stop < 0) {
        stop = i;
        while (stop < n) { const c = text.charCodeAt(stop); if (c === d || c === LF || c === CR) break; if (c > SPACE) filled = true; stop++; }
      }
      i = stop;
      if (i < n && text.charCodeAt(i) === d && d !== LF) { i++; if (i === n) { if (cols < MAX_COLS && !more) from.push(i); cols++; break; } continue; }
      break;
    }
    if (filled) {
      end = i;
      if (rows < limit) { if (cols <= MAX_COLS) from.push(i + 1); first.push(at); rows++; if (cols > width) width = Math.min(cols, MAX_COLS); }
      else { more = true; from.length = at; }
    } else from.length = at;
    if (i < n) { const long = text.charCodeAt(i) === CR && text.charCodeAt(i + 1) === LF ? 2 : 1; eol ||= text.slice(i, i + long); i += long; }
    if ((++turns & 255) === 0 && work.due()) await work.rest(i / n);
  }
  first.push(from.length);
  return { from: from.done(), first: first.done(), rows, width, wider, more, end, eol: eol || "\n" };
}

const unquoted = (raw: string): string => {
  if (raw.charCodeAt(0) !== QUOTE) return raw;
  const s = raw.trimEnd();
  // Only a cell that was split as a quoted one ends in a quote that is not half of a pair.
  if (s.length < 2 || s.charCodeAt(s.length - 1) !== QUOTE) return raw;
  const inner = s.slice(1, -1);
  if (!inner.includes('"')) return inner;
  return inner.replaceAll('""', "").includes('"') ? raw : inner.replaceAll('""', '"');
};

class CsvCells implements Source {
  base = 0;
  constructor(readonly file: string, readonly cells: Cells, readonly head: number) {}
  get rows(): number { return Math.min(MAX_ROWS, this.cells.rows - this.base); }
  get width(): number { return this.cells.width; }
  /** The cell as it stands in the file, quotes and all. Null where the row is too short to have it. */
  place(line: number, col: number): { from: number; to: number } | null {
    const { first, from } = this.cells, at = first[line] + col;
    return at + 1 < first[line + 1] ? { from: from[at], to: from[at + 1] - 1 } : null;
  }
  line(line: number, col: number): string { const p = this.place(line, col); return p ? unquoted(this.file.slice(p.from, p.to)) : ""; }
  heading(col: number): string { return this.head < 0 ? "" : this.line(this.head, col); }
  text(row: number, col: number): string { return this.line(row + this.base, col); }
  tally(row: number, col: number, t: Tally, way: 1 | -1): void { t.text(this.line(row + this.base, col), way); }
  key(row: number, col: number, how: Parameters<typeof keyOf>[1]): number | null { return keyOf(this.line(row + this.base, col), how); }
  formula(): null { return null; }
  hasFormula(): boolean { return false; }
  made(_row: number, _col: number, text: string): ReturnType<typeof plainMade> { return plainMade(text); }
}

// ---------------------------------------------------------------------------------------------- saving

const needsQuotes = (v: string, delim: string): boolean => v.includes(delim) || v.includes('"') || v.includes("\n") || v.includes("\r");
/** A value as it is written: in quotes when it needs them, or when its neighbours have them. */
function written(value: string, delim: string, quoted: boolean): string {
  const v = value.replace(/\r\n?/g, "\n");
  return quoted || needsQuotes(v, delim) ? `"${v.replaceAll('"', '""')}"` : v;
}

interface Splice { from: number; to: number; insert: string }

function splices(source: CsvCells, sheet: OpenSheet, delim: string, cells: SheetChanges["cells"]): Splice[] {
  const rows = new Map<number, Map<number, string>>(), out: Splice[] = [];
  for (const { row, col, text } of cells) {
    const part = sheet.parts[col];
    if (!part || row < 0 || !Number.isInteger(row)) throw cannotSave("This file has no such cell.");
    let r = rows.get(row);
    if (!r) { r = new Map(); rows.set(row, r); }
    r.set(part.col, text);
  }
    const lines: string[] = [];
  for (const [row, typed] of [...rows].sort((a, b) => a[0] - b[0])) {
    if (row < source.rows) {
      const line = row + source.base, { first, from } = source.cells, wide = first[line + 1] - first[line] - 1;
      let tail = "", width = wide;
      for (const [col, text] of [...typed].sort((a, b) => a[0] - b[0])) {
        if (source.line(line, col) === text) continue;
        const p = source.place(line, col);
        if (p) out.push({ from: p.from, to: p.to, insert: written(text, delim, quotes(source, line, col, delim) ?? quotedColumn(source, col, delim)) || (wide === 1 ? '""' : "") });
        else { tail += delim.repeat(col - width + 1) + written(text, delim, quotedColumn(source, col, delim)); width = col + 1; }
      }
      if (tail) { const at = from[first[line] + wide] - 1; out.push({ from: at, to: at, insert: tail }); }
      continue;
    }
    // A new row with nothing in it would be an empty line, which is no row when the file is opened again.
    if (![...typed.values()].some((t) => t.trim())) continue;
    lines.push(Array.from({ length: source.width }, (_, col) => written(typed.get(col) ?? "", delim, quotedColumn(source, col, delim))).join(delim) || '""');
  }
  if (lines.length) {
    // The new rows go right after the last one that holds something, so the file ends as it did: with a line break or without.
    const { eol, end: at } = source.cells;
    out.push({ from: at, to: at, insert: lines.map((l) => eol + l).join("") });
  }
  return out;
}

/** Whether a cell stands in quotes it could do without. Null when it says nothing: it is empty, or it needs them. */
function quotes(source: CsvCells, line: number, col: number, delim: string): boolean | null {
  const p = source.place(line, col);
  if (!p || p.to === p.from) return null;
  if (source.file.charCodeAt(p.from) !== QUOTE) return false;
  return needsQuotes(source.line(line, col), delim) ? null : true;
}
/** Whether this column writes every cell in quotes, going by the last cell that says, or else by its name. */
function quotedColumn(source: CsvCells, col: number, delim: string): boolean {
  for (let line = source.cells.rows - 1, stop = Math.max(source.base, line - 50); line >= stop; line--) { const q = quotes(source, line, col, delim); if (q !== null) return q; }
  return source.head >= 0 && quotes(source, source.head, col, delim) === true;
}

// ---------------------------------------------------------------------------------------------- the file

export async function openCsv(bytes: Uint8Array, work: Work, dayFirst: boolean): Promise<TableFile> {
  work.part(0, 0.15);
  const { text, encoding } = await toText(bytes, work);
  let start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (!text.slice(start, start + 65_536).trim() && !text.slice(start).trim()) throw new TableError("not-a-table", "This file is empty.");
  if (/^\s*<(?:!doctype|html|\?xml|table)/i.test(text.slice(start, start + 200))) throw new TableError("not-a-table", "This file is a web page or another kind of document, not a table. Open it in Excel, save it as .xlsx, then open that file.");
  // Excel's own way to name the separator, in a line before the first.
  const named = /^"?sep=(.)"?(?:\r\n|\r|\n)/i.exec(text.slice(start, start + 12));
  if (named) start += named[0].length;
  const delim = named ? named[1] : separatorOf(text, start);
  work.part(0.15, 0.55);
  const cells = await split(text, start, delim, work);
  const peeker = new CsvCells(text, cells, -1);
  const { at, from } = findHeading((r, c) => peekText(peeker.line(r, c)), Math.min(cells.rows, LOOKED_AT), cells.width, (r) => r);
  const source = new CsvCells(text, cells, at);
  source.base = from;
  const over = cells.more || cells.rows - from > MAX_ROWS;
  work.part(0.55, 1);
  const sheet = await openSheet(source, "", work, dayFirst, [...leftOut(over, cells.wider), ...passedOver(at < 0 ? from : at)], !over && !cells.wider);
  work.say(1);
  return {
    kind: "csv",
    sheets: [{ name: "" }],
    sheet: (index): Promise<FileSheet> => index === 0 ? Promise.resolve(sheet) : Promise.reject(new TableError("not-a-table", "This file has no such sheet.")),
    async save(changes) {
      if (changes.some((c) => c.sheet !== 0)) throw cannotSave("This file has no such sheet.");
      const edits = splices(source, sheet, delim, changes.flatMap((c) => c.cells)).sort((a, b) => a.from - b.from);
      const parts: Uint8Array[] = [], step = 1 << 22, quiet = work.quiet();
      const keep = async (a: number, b: number): Promise<void> => {
        for (let i = a; i < b;) {
          let j = Math.min(b, i + step);
          // Never between the two halves of one character.
          if (j < b && (text.charCodeAt(j) & 0xfc00) === 0xdc00) j++;
          parts.push(encode(text.slice(i, j), encoding));
          i = j;
          if (quiet.due()) await quiet.rest(0);
        }
      };
      let p = 0;
      for (const e of edits) { await keep(p, e.from); if (e.insert) parts.push(encode(e.insert, encoding)); p = e.to; }
      await keep(p, text.length);
      const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
      let o = 0;
      for (const b of parts) { out.set(b, o); o += b.length; }
      return out;
    },
  };
}
