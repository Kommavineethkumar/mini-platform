// The words of a PDF, read where there is no window: Files' worker cannot run pdf.js (docs/design/recipes-read-inside.md says what
// was tried), so this reads the page's own drawing orders, with the same reader of PDF files that arranges pages (../pdfpages/pdf).
// Only letters and where they stand are followed; nothing is drawn, fetched or run. Words come out as lines the way they lie on the
// page, with a tab where there is a wide gap, so "Total   120.00" reads as one line however the program wrote it.
//
// The file is somebody else's: it is bounded in bytes, pages, letters and time, and one that never ends is given up. Pure.
import { inTime } from "../pdfpages/pdf/inflate";
import { nameOf, numberOf, PdfProblem, Stream, stringBytes, Text, type Dict, type Value } from "../pdfpages/pdf/objects";
import { PdfFile, type PageOf } from "../pdfpages/pdf/open";
import { isSpace, Parser } from "../pdfpages/pdf/parse";
import { fontOf, type Font } from "./pdfFonts";
import { type Room, unpacked } from "./pdfStreams";

export interface PdfWords {
  text: string;
  /** Pages in the file, and how many were looked at from the first. */
  pages: number; read: number;
  /** Text was left out: more pages, or more letters than were asked for. */
  cut: boolean;
  /** Pages among those that have no words: blank, or a picture of a page. */
  silent: number;
  /** Letters that were there and could not be told: a font that does not say what it draws. */
  lost: number;
}
export interface PdfLimits { maxChars: number; pages: number; until: number; /** Unpacked in all. */ bytes: number }

type Matrix = readonly [number, number, number, number, number, number];
const SAME: Matrix = [1, 0, 0, 1, 0, 0];
/** First `a`, then `b`. */
const then = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

interface Item { text: string; x: number; y: number; end: number; size: number }
const MOST_ITEMS = 60_000, MOST_ORDERS = 600_000, DEEP = 6;
const letterStarts = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x27 || c === 0x22;

/** Follows a page's orders and notes each run of letters with its place, turned the way the page is seen. */
class Page {
  readonly items: Item[] = [];
  /** Words that do not stand level: a stamp across the page, a line up its side. */
  readonly aslant: string[] = [];
  private readonly fonts = new Map<Value, Font>();
  private orders = 0;
  constructor(private readonly file: PdfFile, private readonly room: Room, private readonly turn: number) {}
  get lost(): number { let n = 0; for (const f of new Set(this.fonts.values())) n += f.lost; return n; }

  private font(kit: Dict | undefined, name: string): Font {
    const value = this.file.dict(kit?.get("Font"))?.get(name) ?? null, dict = this.file.dict(value), key = dict ?? null;
    let font = this.fonts.get(key);
    if (!font) { font = fontOf(this.file, dict, (s) => unpacked(this.file, s, this.room)); this.fonts.set(key, font); }
    return font;
  }

  private show(font: Font | undefined, bytes: Uint8Array, t: { m: Matrix; size: number; wide: number; gap: number; word: number; rise: number }, at: Matrix): Matrix {
    if (!font) return t.m;
    let text = "", along = 0;
    for (const letter of font.read(bytes)) { text += letter.text; along += ((letter.width / 1000) * t.size + t.gap + (letter.space ? t.word : 0)) * t.wide; }
    const from = then([1, 0, 0, 1, 0, t.rise], then(t.m, at)), after = then([1, 0, 0, 1, along, 0], t.m), to = then([1, 0, 0, 1, 0, t.rise], then(after, at));
    if (text.trim() && this.items.length < MOST_ITEMS) {
      const place = (x: number, y: number) => (this.turn === 90 ? [y, -x] : this.turn === 180 ? [-x, -y] : this.turn === 270 ? [-y, x] : [x, y]) as [number, number];
      const [x, y] = place(from[4], from[5]), [end, endY] = place(to[4], to[5]), size = Math.hypot(from[2], from[3]) * Math.abs(t.size);
      if (Math.abs(endY - y) <= Math.abs(end - x) * 0.05 + 0.01 && end >= x) this.items.push({ text, x, y, end, size: size || 1 });
      else if (this.aslant.length < 400) this.aslant.push(text);
    }
    return after;
  }

  run(data: Uint8Array, kit: Dict | undefined, start: Matrix, depth: number): void {
    const p = new Parser(data), given: Value[] = [], kept: [Matrix, typeof t, Font | undefined][] = [];
    let at = start, font: Font | undefined, line: Matrix = SAME;
    let t = { m: SAME, size: 1, wide: 1, gap: 0, word: 0, rise: 0, lead: 0 };
    const n = (i: number) => numberOf(given[i]) ?? 0;
    const matrix = (): Matrix => [n(0), n(1), n(2), n(3), n(4), n(5)];
    const down = (x: number, y: number) => { line = then([1, 0, 0, 1, x, y], line); t = { ...t, m: line }; };
    const put = (value: Value | undefined) => { if (value instanceof Text) t = { ...t, m: this.show(font, stringBytes(value), t, at) }; };
    for (;;) {
      p.space();
      const c = data[p.at];
      if (c === undefined || this.orders > MOST_ORDERS || this.items.length >= MOST_ITEMS) return;
      if (!letterStarts(c)) { const was = p.at; given.push(p.value()); if (p.at === was) p.at++; if (given.length > 200) given.shift(); continue; }
      const from = p.at;
      while (p.at < data.length && !isSpace(data[p.at]) && !(p.at > from && [0x28, 0x3c, 0x5b, 0x2f, 0x25].includes(data[p.at] ?? 0))) p.at++;
      const order = String.fromCharCode(...data.subarray(from, Math.min(p.at, from + 8)));
      if ((++this.orders & 0x3ff) === 0) inTime(this.room.until);
      switch (order) {
        case "q": if (kept.length < 200) kept.push([at, t, font]); break;
        case "Q": { const was = kept.pop(); if (was) { [at, , font] = was; t = { ...was[1], m: t.m }; } break; }
        case "cm": at = then(matrix(), at); break;
        case "BT": line = SAME; t = { ...t, m: SAME }; break;
        case "Tf": { const name = nameOf(given[0]); if (name !== undefined) font = this.font(kit, name); t = { ...t, size: n(1) }; break; }
        case "Tm": line = matrix(); t = { ...t, m: line }; break;
        case "Td": down(n(0), n(1)); break;
        case "TD": t = { ...t, lead: -n(1) }; down(n(0), n(1)); break;
        case "T*": down(0, -t.lead); break;
        case "TL": t = { ...t, lead: n(0) }; break;
        case "Tc": t = { ...t, gap: n(0) }; break;
        case "Tw": t = { ...t, word: n(0) }; break;
        case "Tz": t = { ...t, wide: n(0) / 100 || 1 }; break;
        case "Ts": t = { ...t, rise: n(0) }; break;
        case "Tj": put(given[0]); break;
        case "'": down(0, -t.lead); put(given[0]); break;
        case '"': t = { ...t, word: n(0), gap: n(1) }; down(0, -t.lead); put(given[2]); break;
        case "TJ": {
          const all = given[0];
          if (Array.isArray(all)) for (const one of all) { if (typeof one === "number") t = { ...t, m: then([1, 0, 0, 1, (-one / 1000) * t.size * t.wide, 0], t.m) }; else put(one); }
          break;
        }
        case "Do": {
          const name = nameOf(given[0]), form = name === undefined ? null : this.file.get(this.file.dict(kit?.get("XObject"))?.get(name));
          if (form instanceof Stream && nameOf(this.file.get(form.dict.get("Subtype"))) === "Form" && depth < DEEP) {
            const inner = unpacked(this.file, form, this.room), m = (this.file.array(form.dict.get("Matrix")) ?? []).map((v) => numberOf(this.file.get(v)) ?? 0);
            if (inner) this.run(inner, this.file.dict(form.dict.get("Resources")) ?? kit, m.length === 6 ? then(m as unknown as Matrix, at) : at, depth + 1);
          }
          break;
        }
        // A picture in the middle of the orders: past its bytes.
        case "ID": {
          let i = p.at + 1;
          while (i < data.length && !(data[i] === 0x45 && data[i + 1] === 0x49 && isSpace(data[i - 1]) && (i + 2 >= data.length || isSpace(data[i + 2])))) i++;
          p.at = Math.min(data.length, i + 2);
          break;
        }
      }
      given.length = 0;
    }
  }
}

/** Runs of letters as lines: from the top down, each from the left. */
export function linesOf(items: readonly Item[]): string {
  const rows: { y: number; size: number; items: Item[] }[] = [];
  for (const one of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - one.y) <= Math.min(row.size, one.size) * 0.4) row.items.push(one);
    else rows.push({ y: one.y, size: one.size, items: [one] });
  }
  let out = "", last: { y: number; size: number } | undefined;
  for (const row of rows) {
    let line = "", before: Item | undefined;
    for (const one of row.items.sort((a, b) => a.x - b.x)) {
      if (before) {
        // The same letters drawn twice, a hair apart, are how some programs make them bold.
        if (one.text === before.text && Math.abs(one.x - before.x) < one.size * 0.2) continue;
        const gap = one.x - before.end, size = Math.min(one.size, before.size);
        if (gap > size * 1.6) line = `${line.trimEnd()}\t`;
        else if (gap > size * 0.16 && !/\s$/.test(line) && !/^\s/.test(one.text)) line += " ";
      }
      line += one.text;
      before = one;
    }
    line = line.replace(/[^\S\t]+/g, " ").replace(/ ?\t ?/g, "\t").trim();
    if (!line) continue;
    if (last) out += last.y - row.y > Math.max(last.size, row.size) * 1.9 ? "\n\n" : "\n";
    out += line;
    last = row;
  }
  return out;
}

function contents(file: PdfFile, page: PageOf, room: Room): Uint8Array | undefined {
  const given = file.get(page.dict.get("Contents")), parts: Uint8Array[] = [];
  for (const one of (Array.isArray(given) ? given : [given]).slice(0, 2000)) { const s = file.get(one); const part = s instanceof Stream ? unpacked(file, s, room) : undefined; if (part) parts.push(part); }
  if (parts.length < 2) return parts[0];
  // Two parts are one text with a space between them: an order may be cut in the middle.
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length + 1, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; all[at++] = 10; }
  return all;
}

/** The words of a PDF. Throws `PdfProblem` when it is locked, damaged, too big or takes too long. */
export function pdfWords(bytes: Uint8Array, limits: PdfLimits): PdfWords {
  const file = new PdfFile(bytes, { list: limits.bytes, lists: limits.bytes * 2, until: limits.until }), room: Room = { left: limits.bytes, until: limits.until };
  const out: PdfWords = { text: "", pages: file.pages.length, read: 0, cut: false, silent: 0, lost: 0 };
  for (const page of file.pages.slice(0, limits.pages)) {
    if (out.text.length > limits.maxChars) break;
    try {
      inTime(limits.until);
      const kit = file.dict(page.dict.get("Resources") ?? page.from.get("Resources")), raw = numberOf(file.get(page.dict.get("Rotate") ?? page.from.get("Rotate"))) ?? 0, turn = raw % 90 ? 0 : ((raw % 360) + 360) % 360;
      const seen = new Page(file, room, turn), data = contents(file, page, room);
      if (data) seen.run(data, kit, SAME, 0);
      const text = [linesOf(seen.items), ...(seen.aslant.length ? [seen.aslant.join(" ").trim()] : [])].filter(Boolean).join("\n\n");
      out.lost += seen.lost;
      out.read++;
      if (text) out.text += (out.text ? "\n\n" : "") + text; else out.silent++;
    } catch (e) {
      // The pages before it were read: they are worth more than nothing.
      if (e instanceof PdfProblem && (e.kind === "slow" || e.kind === "large") && out.text) { out.cut = true; break; }
      if (e instanceof PdfProblem && e.kind === "damaged") { out.read++; out.silent++; continue; }
      throw e;
    }
  }
  if (out.read < out.pages || out.text.length > limits.maxChars) out.cut = true;
  if (out.text.length > limits.maxChars) out.text = out.text.slice(0, limits.maxChars).replace(/[\uD800-\uDBFF]$/, "");
  return out;
}
