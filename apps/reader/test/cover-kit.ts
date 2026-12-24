// Test helper for Cover details in a PDF: pages of letters without a PDF, and small PDFs written object by object with the places
// people's names hide in.
import { deflateSync } from "node:zlib";
import type { Glyph } from "../src/cover/glyphs";
import { wordsOf, type PageWords } from "../src/cover/page";

/** A page from lines of words: [text, left, top], ten points high, half a size to a letter. */
export function pageOf(lines: [text: string, x: number, y: number][], page = 1, mix = false): PageWords {
  const glyphs: Glyph[] = [];
  for (const [text, x, y] of lines) [...text].forEach((ch, i) => { glyphs.push({ ch, x: x + i * 5, y: y - 9.3, w: 5, h: 11.8, u: x + i * 5, v: y, along: 5, size: 10, angle: 0, hidden: false, space: ch === " " }); });
  if (mix) glyphs.sort((a, b) => ((a.x * 7919) % 13) - ((b.x * 7919) % 13));
  return wordsOf(page, { width: 595, height: 842 }, { glyphs, pictures: [], cut: false });
}

export type Body = string | { dict: string; data: string | Uint8Array; pack?: boolean };
const bin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255), text = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");
export const stream = (dict: string, data: string | Uint8Array, pack = true): Body => ({ dict, data, pack });
const bodyOf = (b: Body): string => {
  if (typeof b === "string") return b;
  const raw = typeof b.data === "string" ? bin(b.data) : b.data, out = b.pack === false ? raw : new Uint8Array(deflateSync(raw));
  return `<< ${b.dict} ${b.pack === false ? "" : "/Filter /FlateDecode "}/Length ${out.length} >>\nstream\n${text(out)}\nendstream`;
};
/** Objects 1 to n; 1 is the catalog. `more` is written after the end, as a newer version of the file. */
export function pdfOf(objects: Body[], o: { info?: number; more?: Record<number, Body> } = {}): Uint8Array {
  let out = "%PDF-1.7\n";
  const at = new Map<number, number>(), put = (n: number, b: Body) => { at.set(n, out.length); out += `${n} 0 obj\n${bodyOf(b)}\nendobj\n`; };
  const end = (nums: number[], prev?: number) => { const from = out.length; out += `xref\n${prev === undefined ? "0 1\n0000000000 65535 f \n" : ""}${nums.map((n) => `${n} 1\n${String(at.get(n)).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${o.info ? ` /Info ${o.info} 0 R` : ""}${prev === undefined ? "" : ` /Prev ${prev}`} >>\nstartxref\n${from}\n%%EOF\n`; return from; };
  objects.forEach((b, i) => { put(i + 1, b); });
  const first = end(objects.map((_, i) => i + 1));
  if (o.more) { const nums = Object.keys(o.more).map(Number); for (const n of nums) put(n, o.more[n] as Body); end(nums, first); }
  return bin(out);
}
export const HELV = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
/** One page with this program; objects 1 to 4 are the catalog, the list, the page and its program, 5 the font, then `more`. */
export const onePage = (program: string, more: Body[] = [], page = "", catalog = "", resources = "", o: Parameters<typeof pdfOf>[1] = {}): Uint8Array =>
  pdfOf([`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> ${resources} >> ${page} >>`, stream("", program), HELV, ...more], o);
/** The thing itself; a test that has none has failed. */
export function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("nothing there"); return v; }
