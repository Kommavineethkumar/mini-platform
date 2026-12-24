// The rows of a sheet's XML, read by hand from its text as it is unpacked. A browser's own XML reader would hold the window for
// seconds on 200,000 rows and use many times the memory; this looks only for the few tags a sheet's cells are made of.

import { damaged } from "./limits";
import { attrsAt, type Attrs } from "./xml";

const GT = 62, SLASH = 47, EQ = 61;

/** One `<c>`, as places in the text being read. The same object is used again for the next cell. */
export interface CellAt {
  col: number;
  from: number;
  to: number;
  style: number;
  type: string;
  /** Inside `<v>`, and inside `<is>`. -1: there is none. */
  v: number; vEnd: number;
  is: number; isEnd: number;
  /** Inside `<f>`, with its attributes. */
  f: number; fEnd: number; fAttrs: Attrs | null;
}
const cell: CellAt = { col: 0, from: 0, to: 0, style: 0, type: "", v: -1, vEnd: -1, is: -1, isEnd: -1, f: -1, fEnd: -1, fAttrs: null };

const isName = (s: string, at: number, name: string): boolean => { if (!s.startsWith(name, at)) return false; const c = s.charCodeAt(at + name.length); return c <= 32 || c === GT || c === SLASH; };

/** Every cell between `from` and `to`, the inside of one row. `pre` is the prefix the file writes before its tags: "" or "x:". */
export function eachCell(s: string, from: number, to: number, pre: string, on: (c: CellAt) => void): void {
  const name = `${pre}c`, value = `${pre}v`, formula = `${pre}f`, inline = `${pre}is`, close = `</${name}>`;
  let p = from, last = -1;
  for (;;) {
    p = s.indexOf("<", p);
    if (p < 0 || p >= to) return;
    if (!isName(s, p + 1, name)) { const e = s.indexOf(">", p); if (e < 0) return; p = e + 1; continue; }
    cell.from = p; cell.style = 0; cell.type = ""; cell.v = cell.is = cell.f = -1; cell.fAttrs = null;
    let i = p + 1 + name.length, col = -1, empty = false;
    for (;;) {
      let c = s.charCodeAt(i);
      while (c <= 32) c = s.charCodeAt(++i);
      if (c === GT) { i++; break; }
      if (c === SLASH) { empty = true; i++; continue; }
      const eq = s.indexOf("=", i);
      if (eq < 0 || eq >= to) throw damaged();
      let q = eq + 1;
      while (s.charCodeAt(q) <= 32) q++;
      const end = s.indexOf(s[q], q + 1);
      if (end < 0 || end >= to) throw damaged();
      if (eq === i + 1 || s.charCodeAt(i + 1) <= 32) {
        if (c === 114) { let n = 0; for (let k = q + 1; k < end; k++) { const l = s.charCodeAt(k); if (l < 65) break; n = n * 26 + (l & 31); } col = n - 1; }
        else if (c === 115) cell.style = Number(s.slice(q + 1, end)) | 0;
        else if (c === 116) cell.type = s.slice(q + 1, end);
      }
      i = end + 1;
    }
    cell.col = last = col >= 0 ? col : last + 1;
    if (!empty) {
      const end = s.indexOf(close, i);
      if (end < 0 || end >= to) throw damaged();
      let k = s.indexOf("<", i);
      while (k < end) {
        const at = k + 1, which = isName(s, at, value) ? 1 : isName(s, at, formula) ? 2 : isName(s, at, inline) ? 3 : 0;
        let open: number, bare: boolean;
        if (which === 2) { const a = attrsAt(s, at + formula.length); open = a.end; bare = a.empty; cell.fAttrs = a.attrs; }
        else { open = s.indexOf(">", at) + 1; bare = s.charCodeAt(open - 2) === SLASH; }
        if (open <= 0 || open > end) throw damaged();
        const stop = which === 0 || bare ? open : which === 3 ? s.indexOf(`</${inline}`, open) : s.indexOf("</", open);
        if (stop < 0 || stop > end) throw damaged();
        if (which === 1) { cell.v = open; cell.vEnd = stop; } else if (which === 2) { cell.f = open; cell.fEnd = stop; } else if (which === 3) { cell.is = open; cell.isEnd = stop; }
        k = s.indexOf("<", which === 0 || bare ? open : s.indexOf(">", stop) + 1);
        if (k < 0) break;
      }
      i = end + close.length;
    }
    cell.to = p = i;
    on(cell);
  }
}

/** The text of a shared or inline string: its runs one after the other, without the reading aids of Japanese text. */
export function runsOf(s: string, from: number, to: number, pre: string): string {
  const t = `${pre}t`, aid = `${pre}rPh`, stop = `</${t}`;
  let out = "", p = from;
  for (;;) {
    p = s.indexOf("<", p);
    if (p < 0 || p >= to) return out;
    if (isName(s, p + 1, aid)) { const e = s.indexOf(`</${aid}`, p); if (e < 0) return out; p = e + 2; continue; }
    const open = s.indexOf(">", p) + 1;
    if (open <= 0) return out;
    if (isName(s, p + 1, t) && s.charCodeAt(open - 2) !== SLASH) { const e = s.indexOf(stop, open); if (e < 0) return out; out += s.slice(open, e); p = e + 2; } else p = open;
  }
}

/** One row, as places in `text`. For `<row .../>`, `inner` and `innerEnd` are both its end. */
export interface RowAt { text: string; row: number; from: number; open: number; innerEnd: number; to: number; empty: boolean }

/** What a sheet's text is read into: what comes before the rows, the rows, and what comes after. */
export interface Rows {
  /** Everything up to and with `<sheetData>`. */
  head(text: string, pre: string): void | Promise<void>;
  /** A stretch of whole rows, `text.slice(from, to)`. Return false to stop reading. */
  rows(text: string, from: number, to: number, pre: string): boolean | Promise<boolean>;
  /** From `</sheetData>` to the end. */
  tail(text: string, pre: string): void | Promise<void>;
}

/** The most text that is held while waiting for the end of one row, or of the part before or after them. */
const MAX_HELD = 32 * 1024 * 1024;
/** Text is taken in stretches of about this many characters. */
const STRETCH = 1 << 17;

export async function readRows(source: AsyncIterable<string>, to: Rows): Promise<void> {
  let state = "head" as "head" | "rows" | "tail", held: string[] = [], size = 0, all = 0, pre = "", close = "", end = "";
  /** Works on what is held; what is left over waits for more. */
  const step = async (last: boolean): Promise<boolean> => {
    let s = held.join("");
    if (state === "head") {
      const m = /<([A-Za-z_][\w.-]*:)?sheetData(?=[\s/>])[^>]*>/.exec(s);
      if (!m) { if (last || /<!DOCTYPE|<!ENTITY/i.test(s)) throw damaged(); held = [s]; return true; }
      pre = m[1] ?? ""; close = `</${pre}row>`; end = `</${pre}sheetData>`;
      const at = m.index + m[0].length;
      if (/<!DOCTYPE|<!ENTITY/i.test(s.slice(0, at))) throw damaged();
      await to.head(s.slice(0, at), pre);
      s = s.slice(at);
      // `<sheetData/>`: a sheet with no rows at all.
      state = m[0].endsWith("/>") ? "tail" : "rows";
    }
    if (state === "rows") {
      const lastRow = s.lastIndexOf(close), whole = lastRow < 0 ? 0 : lastRow + close.length, over = s.indexOf(end, whole);
      const stop = over >= 0 ? over : whole;
      if (stop > 0 && !(await to.rows(s, 0, stop, pre))) return false;
      s = s.slice(stop);
      if (over >= 0) state = "tail"; else if (last) throw damaged();
    }
    held = s ? [s] : [];
    size = s.length;
    if (last) await to.tail(s, pre);
    return true;
  };
  for await (const s of source) {
    held.push(s); size += s.length; all += s.length;
    if (size > MAX_HELD) throw damaged();
    if (all < STRETCH || state === "tail") continue;
    // A row that is longer than a stretch waits until it is twice as long again, so it is not searched over and over.
    all = 0;
    if (!(await step(false))) return;
    all = -size;
  }
  await step(true);
}

/** Every row in a stretch, numbered from 1 as the file does. `before` is the last number of the stretch before. False from `on` stops. */
export function eachRow(s: string, from: number, to: number, pre: string, before: number, on: (r: RowAt) => boolean): number {
  const open = `<${pre}row`, close = `</${pre}row>`;
  const at: RowAt = { text: s, row: before, from: 0, open: 0, innerEnd: 0, to: 0, empty: false };
  let p = s.indexOf(open, from);
  while (p >= 0 && p < to) {
    if (!isName(s, p + 1, open.slice(1))) { p = s.indexOf(open, p + 1); continue; }
    // The number, without reading the other attributes: there are many rows and few that need them.
    let gt = s.indexOf(">", p);
    if (gt < 0) throw damaged();
    const quick = /^\s+r="(\d{1,7})"/.exec(s.slice(p + open.length, Math.min(gt, p + open.length + 16)));
    let row = quick ? Number(quick[1]) : 0;
    if (!quick) { const a = attrsAt(s, p + open.length); gt = a.end - 1; row = Number(a.attrs.r ?? at.row + 1); }
    // Rows go down the sheet. A file where they do not cannot be told apart from a damaged one.
    if (!(row > at.row)) throw damaged();
    at.row = row; at.from = p; at.open = gt + 1; at.empty = s.charCodeAt(gt - 1) === SLASH;
    if (at.empty) at.innerEnd = at.to = gt + 1;
    else { at.innerEnd = s.indexOf(close, gt); if (at.innerEnd < 0) throw damaged(); at.to = at.innerEnd + close.length; }
    if (!on(at)) return at.row;
    p = s.indexOf(open, at.to);
  }
  return at.row;
}
