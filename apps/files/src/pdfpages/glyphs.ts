// Join and split PDFs (Labs): what the codes in a page's text mean, and how wide each is. Enough to draw a page small and to say
// its first words; a font that does not tell is drawn as grey bars. No imports of the host.
import type { PDFDict, PDFDocument, PDFObject } from "pdf-lib";
import { arrayOf, dictOf, nameOf, numberOf, numbersOf, streamOf, type Lib } from "./pdf";

/** One code of a string that is shown: its text ("" when the font does not tell), and its width in thousandths of the font's size. */
export interface Glyph { text: string; width: number | undefined; space: boolean }
export interface Font { read: (bytes: Uint8Array) => Glyph[]; family: string; bold: boolean; italic: boolean }

const latin1 = new TextDecoder("latin1");
const unhex = (hex: string): number[] => (hex.match(/../g) ?? []).map((two) => Number.parseInt(two, 16));
const utf16 = (hex: string): string => { const b = unhex(hex.length % 4 ? hex.padStart(Math.ceil(hex.length / 4) * 4, "0") : hex); let s = ""; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(((b[i] ?? 0) << 8) | (b[i + 1] ?? 0)); return s; };

/** The font's own table from codes to text (`ToUnicode`). `bytes`: how long a code is there. */
export function toUnicode(source: string): { map: Map<number, string>; bytes: number } {
  const map = new Map<number, string>();
  let bytes = 0;
  const space = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(source)?.[1]?.match(/<\s*([0-9a-fA-F]+)\s*>/);
  if (space?.[1]) bytes = Math.ceil(space[1].length / 2);
  for (const [, block = ""] of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, from = "", to = ""] of block.matchAll(/<\s*([0-9a-fA-F]+)\s*>\s*<\s*([0-9a-fA-F\s]*)>/g)) map.set(Number.parseInt(from, 16), utf16(to.replace(/\s/g, "")));
  for (const [, block = ""] of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, a = "", b = "", one, several] of block.matchAll(/<\s*([0-9a-fA-F]+)\s*>\s*<\s*([0-9a-fA-F]+)\s*>\s*(?:<\s*([0-9a-fA-F]+)\s*>|\[([^\]]*)\])/g)) {
      const from = Number.parseInt(a, 16), to = Math.min(Number.parseInt(b, 16), from + 0xffff);
      if (several !== undefined) { [...several.matchAll(/<\s*([0-9a-fA-F]+)\s*>/g)].forEach(([, hex = ""], i) => { if (from + i <= to) map.set(from + i, utf16(hex)); }); continue; }
      const start = utf16(one ?? ""), head = start.slice(0, -1), last = start.charCodeAt(start.length - 1);
      if (start) for (let code = from; code <= to; code++) map.set(code, head + String.fromCharCode(last + code - from));
    }
  return { map, bytes };
}

const NAMED: Record<string, string> = {
  space: " ", exclam: "!", quotedbl: "\"", numbersign: "#", dollar: "$", percent: "%", ampersand: "&", quotesingle: "'", quoteright: "’", quoteleft: "‘", parenleft: "(", parenright: ")", asterisk: "*", plus: "+", comma: ",", hyphen: "-", period: ".", slash: "/",
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", colon: ":", semicolon: ";", less: "<", equal: "=", greater: ">", question: "?", at: "@", bracketleft: "[", backslash: "\\", bracketright: "]",
  underscore: "_", grave: "`", braceleft: "{", bar: "|", braceright: "}", asciitilde: "~", asciicircum: "^", bullet: "•", endash: "–", emdash: "—", quotedblleft: "“", quotedblright: "”", quotedblbase: "„", quotesinglbase: "‚", ellipsis: "…", Euro: "€", sterling: "£", yen: "¥",
  cent: "¢", section: "§", degree: "°", copyright: "©", registered: "®", trademark: "™", germandbls: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", oslash: "ø", Oslash: "Ø", dotlessi: "ı", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi", ffl: "ffl", minus: "−", multiply: "×",
  guillemotleft: "«", guillemotright: "»", periodcentered: "·", nbspace: " ", eth: "ð", Eth: "Ð", thorn: "þ", Thorn: "Þ", lslash: "ł", Lslash: "Ł", exclamdown: "¡", questiondown: "¿", mu: "µ",
};
const ACCENTS: [string, string][] = [["acute", "\u0301"], ["grave", "\u0300"], ["circumflex", "\u0302"], ["dieresis", "\u0308"], ["tilde", "\u0303"], ["ring", "\u030a"], ["caron", "\u030c"], ["cedilla", "\u0327"], ["ogonek", "\u0328"], ["macron", "\u0304"], ["breve", "\u0306"], ["dotaccent", "\u0307"], ["hungarumlaut", "\u030b"]];
/** The letter a glyph's name stands for: "A", "eacute", "uni20AC", "one.alt". */
export function namedGlyph(name: string): string {
  const plain = name.split(".")[0] ?? "";
  if (plain.length === 1) return plain;
  const known = NAMED[plain];
  if (known !== undefined) return known;
  const code = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/.exec(plain);
  if (code) { const n = Number.parseInt(code[1] ?? code[2] ?? "", 16); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; }
  for (const [end, mark] of ACCENTS) if (plain.length === end.length + 1 && plain.endsWith(end)) return ((plain[0] ?? "") + mark).normalize("NFC");
  return "";
}

const table = (label: string): string[] => { let decoder: TextDecoder; try { decoder = new TextDecoder(label); } catch { decoder = latin1; } return Array.from({ length: 256 }, (_, code) => code < 32 ? "" : decoder.decode(Uint8Array.of(code))); };
let windows: string[] | undefined, mac: string[] | undefined;

const looks = (name: string, flags: number) => {
  const plain = name.replace(/^[A-Z]{6}\+/, "");
  return {
    family: /cour|mono|consol|menlo|typewriter|cmtt/i.test(plain) || flags & 1 ? "monospace" : /times|serif|roman|georgia|garamond|palatino|book|minion|cambria|century|cmr|cmb|nimbusrom|song|ming/i.test(plain) && !/sans/i.test(plain) ? "serif" : flags & 2 && !/arial|helv|sans|calibri|verdana/i.test(plain) ? "serif" : "sans-serif",
    bold: /bold|black|heavy|semibold|demi|cmbx/i.test(plain) || !!(flags & (1 << 18)), italic: /ital|obli/i.test(plain) || !!(flags & 64),
  };
};

export function readFont(l: Lib, doc: PDFDocument, value: PDFObject | undefined): Font {
  const N = (key: string) => l.PDFName.of(key), dict = dictOf(l, doc, value), get = (from: PDFDict | undefined, key: string) => from?.get(N(key));
  const words = (() => { const stream = streamOf(l, doc, get(dict, "ToUnicode")); try { return stream instanceof l.PDFRawStream ? toUnicode(latin1.decode(l.decodePDFRawStream(stream).decode())) : undefined; } catch { return undefined; } })();
  const name = nameOf(l, doc, get(dict, "BaseFont")) ?? "", kind = nameOf(l, doc, get(dict, "Subtype"));
  if (kind === "Type0") {
    const inner = dictOf(l, doc, arrayOf(l, doc, get(dict, "DescendantFonts"))?.get(0)), about = dictOf(l, doc, get(inner, "FontDescriptor"));
    const encoding = nameOf(l, doc, get(dict, "Encoding")) ?? "", size = words?.bytes || 2, usual = numberOf(l, doc, get(inner, "DW")) ?? 1000, widths = new Map<number, number>();
    const list = arrayOf(l, doc, get(inner, "W"))?.asArray() ?? [];
    for (let i = 0; i < list.length;) {
      const from = numberOf(l, doc, list[i]) ?? 0, each = arrayOf(l, doc, list[i + 1]);
      if (each) { numbersOf(l, doc, each).forEach((w, n) => { widths.set(from + n, w); }); i += 2; }
      else { const to = numberOf(l, doc, list[i + 1]) ?? from, w = numberOf(l, doc, list[i + 2]) ?? usual; for (let code = from; code <= Math.min(to, from + 0xffff); code++) widths.set(code, w); i += 3; }
    }
    const unicode = /UCS2|UTF16/.test(encoding);
    return { ...looks(name, numberOf(l, doc, get(about, "Flags")) ?? 0), read: (bytes) => {
      const out: Glyph[] = [];
      for (let i = 0; i + size <= bytes.length; i += size) {
        let code = 0;
        for (let k = 0; k < size; k++) code = code * 256 + (bytes[i + k] ?? 0);
        const text = words?.map.get(code) ?? (unicode ? String.fromCharCode(code) : "");
        out.push({ text, width: widths.get(code) ?? usual, space: false });
      }
      return out;
    } };
  }
  const about = dictOf(l, doc, get(dict, "FontDescriptor")), encoding = get(dict, "Encoding"), changed = dictOf(l, doc, encoding), base = nameOf(l, doc, encoding) ?? nameOf(l, doc, get(changed, "BaseEncoding"));
  const symbols = /symbol|dingbat|wingding|webding/i.test(name) && !words, flags = numberOf(l, doc, get(about, "Flags")) ?? 0;
  windows ??= table("windows-1252"); mac ??= table("macintosh");
  const codes = [...(base === "MacRomanEncoding" ? mac : windows)];
  // Made for this file alone, with letters in an order of its own: without a table its codes say nothing.
  if (kind === "Type3" && !words) codes.fill("");
  if (symbols) codes.fill("•", 33);
  let at = 0;
  for (const one of arrayOf(l, doc, get(changed, "Differences"))?.asArray() ?? []) {
    const number = numberOf(l, doc, one);
    if (number !== undefined) at = number;
    else { const glyph = nameOf(l, doc, one); if (glyph !== undefined && at >= 0 && at < 256) codes[at] = namedGlyph(glyph); at++; }
  }
  const first = numberOf(l, doc, get(dict, "FirstChar")) ?? 0, widths = numbersOf(l, doc, get(dict, "Widths")), missing = numberOf(l, doc, get(about, "MissingWidth"));
  const scale = kind === "Type3" ? Math.abs(numbersOf(l, doc, get(dict, "FontMatrix"))[0] ?? .001) * 1000 : 1;
  return { ...looks(name, flags), read: (bytes) => Array.from(bytes, (code) => {
    const width = widths[code - first], known = width !== undefined && Number.isFinite(width) ? width * scale : widths.length ? missing ?? 0 : undefined;
    return { text: words?.map.get(code) ?? codes[code] ?? "", width: known, space: code === 32 };
  }) };
}
