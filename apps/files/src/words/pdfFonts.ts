// Which letters a PDF's text codes stand for, and how wide they are. A font says so in one of several ways: a table to Unicode
// (what nearly every program writes today), an encoding by name, or names for single letters. Where a font says nothing that can be
// used, its codes give no letters: no words are better than wrong ones. Pure.
import { windowsLetter } from "@mini/filetext/headless";
import { isDict, latin, nameOf, numberOf, Stream, type Dict, type Value } from "../pdfpages/pdf/objects";
import type { PdfFile } from "../pdfpages/pdf/open";

export interface Letter { text: string; /** In thousandths of the letter size. */ width: number; space: boolean }
export interface Font { /** The codes of one shown string, as letters in order. */ read(bytes: Uint8Array): Letter[]; /** Codes that stand for no letter this file names. */ lost: number }

// ---- letters by name ----

const ASCII = "space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde".split(" ");
const LATIN = "space exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown".split(" ");
const MORE: Readonly<Record<string, string>> = {
  quoteleft: "‘", quoteright: "’", quotedblleft: "“", quotedblright: "”", quotesinglbase: "‚", quotedblbase: "„", guilsinglleft: "‹", guilsinglright: "›", endash: "–", emdash: "—", bullet: "•", ellipsis: "…",
  dagger: "†", daggerdbl: "‡", perthousand: "‰", fraction: "/", florin: "ƒ", trademark: "™", minus: "-", multiply: "×", divide: "÷", Euro: "€", euro: "€", rupee: "₹", indianrupee: "₹", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi", ffl: "ffl",
  AE: "Æ", ae: "æ", OE: "Œ", oe: "œ", Oslash: "Ø", oslash: "ø", germandbls: "ß", Eth: "Ð", eth: "ð", Thorn: "Þ", thorn: "þ", dotlessi: "ı", Lslash: "Ł", lslash: "ł", Dcroat: "Đ", dcroat: "đ", nbspace: " ", nonbreakingspace: " ", sfthyphen: "-", numero: "№", mu1: "µ", circumflex: "ˆ", tilde: "˜", caron: "ˇ",
};
const MARKS: readonly [string, string][] = [["grave", "\u0300"], ["acute", "\u0301"], ["circumflex", "\u0302"], ["tilde", "\u0303"], ["macron", "\u0304"], ["breve", "\u0306"], ["dotaccent", "\u0307"], ["dieresis", "\u0308"], ["ring", "\u030a"], ["hungarumlaut", "\u030b"], ["caron", "\u030c"], ["cedilla", "\u0327"], ["commaaccent", "\u0327"], ["ogonek", "\u0328"]];
const NAMED = new Map<string, string>([...ASCII.map((n, i) => [n, String.fromCharCode(32 + i)] as const), ...LATIN.map((n, i) => [n, String.fromCharCode(160 + i)] as const), ...Object.entries(MORE), ["space", " "], ["hyphen", "-"]]);

/** The letter a name stands for: "eacute", "uni20AC", "ccaron", "one.oldstyle", "f_i". */
export function namedLetter(name: string): string | undefined {
  const stem = name.split(".")[0] ?? "";
  const known = NAMED.get(stem);
  if (known) return known;
  const code = /^uni((?:[0-9A-F]{4})+)$/.exec(stem)?.[1]?.match(/.{4}/g) ?? /^u([0-9A-F]{4,6})$/.exec(stem)?.slice(1);
  if (code) return code.map((c) => Number.parseInt(c, 16)).filter((c) => c > 0 && c <= 0x10ffff).map((c) => String.fromCodePoint(c)).join("") || undefined;
  if (stem.includes("_")) { const parts = stem.split("_").map((p) => NAMED.get(p)); return parts.every(Boolean) ? parts.join("") : undefined; }
  for (const [word, mark] of MARKS) if (stem.length === word.length + 1 && stem.endsWith(word)) return ((stem[0] ?? "") + mark).normalize("NFC");
  return undefined;
}

// ---- whole encodings ----

const MAC = "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ/€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";
const OLD: Readonly<Record<number, string>> = {
  39: "’", 96: "‘", 161: "¡", 162: "¢", 163: "£", 164: "/", 165: "¥", 166: "ƒ", 167: "§", 168: "¤", 169: "'", 170: "“", 171: "«", 172: "‹", 173: "›", 174: "fi", 175: "fl", 177: "–", 178: "†", 179: "‡", 180: "·",
  182: "¶", 183: "•", 184: "‚", 185: "„", 186: "”", 187: "»", 188: "…", 189: "‰", 191: "¿", 208: "—", 225: "Æ", 227: "ª", 232: "Ł", 233: "Ø", 234: "Œ", 235: "º", 241: "æ", 245: "ı", 248: "ł", 249: "ø", 250: "œ", 251: "ß",
};
type Base = (code: number) => string | undefined;
const printed = (c: number) => (c >= 0x20 && c !== 0x7f ? String.fromCharCode(c) : undefined);
const windows: Base = (c) => (c < 0x80 ? printed(c) : windowsLetter(c));
const mac: Base = (c) => (c < 0x80 ? printed(c) : MAC[c - 0x80]);
const standard: Base = (c) => OLD[c] ?? (c < 0x80 ? printed(c) : undefined);

// ---- the table to Unicode ----

interface Range { from: number; to: number; text: string }
/** What a table says: single codes, runs of them, and how many bytes a code has. */
export interface ToLetters { one: Map<number, string>; runs: Range[]; sizes: Set<number> }
const MOST_CODES = 70_000;
const units = (hex: string): string => { let out = ""; for (let i = 0; i + 1 < hex.length; i += 4) out += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16) || 0); return out; };

export function toLetters(source: string): ToLetters {
  const out: ToLetters = { one: new Map(), runs: [], sizes: new Set() };
  const bare = (s: string) => s.replace(/\s+/g, "");
  for (const part of source.matchAll(/begin(codespacerange|bfchar|bfrange)([\s\S]*?)end\1/g)) {
    const [, kind, body = ""] = part;
    const list = body.match(/<[0-9a-fA-F\s]*>|\[[^\]]*\]/g) ?? [];
    const hex = (i: number) => bare((list[i] ?? "").replace(/[<>]/g, ""));
    if (kind === "codespacerange") { for (let i = 0; i < list.length; i += 2) if (hex(i)) out.sizes.add(Math.max(1, Math.ceil(hex(i).length / 2))); continue; }
    const step = kind === "bfchar" ? 2 : 3;
    for (let i = 0; i + step <= list.length; i += step) {
      if (out.one.size + out.runs.length > MOST_CODES) return out;
      const from = Number.parseInt(hex(i), 16);
      if (!Number.isFinite(from)) continue;
      if (kind === "bfchar") { out.one.set(from, units(hex(i + 1))); continue; }
      const to = Number.parseInt(hex(i + 1), 16), at = list[i + 2] ?? "";
      if (!(to >= from) || to - from > 0xffff) continue;
      if (at.startsWith("[")) for (const [k, one] of (at.match(/<[0-9a-fA-F\s]*>/g) ?? []).entries()) { if (from + k <= to) out.one.set(from + k, units(bare(one.slice(1, -1)))); }
      else out.runs.push({ from, to, text: units(hex(i + 2)) });
    }
  }
  return out;
}
export function letterAt(table: ToLetters, code: number): string | undefined {
  const one = table.one.get(code);
  if (one !== undefined) return one;
  for (const r of table.runs) if (code >= r.from && code <= r.to) return r.text.slice(0, -1) + String.fromCharCode(r.text.charCodeAt(r.text.length - 1) + code - r.from);
  return undefined;
}

// ---- widths ----

/** Helvetica's, from the space on: a file need not say the widths of the fonts every reader has. */
const PLAIN = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const usual = (name: string) => (code: number): number => (/courier|mono|consol/i.test(name) ? 600 : (PLAIN[code - 32] ?? 556) * (/times|serif|roman|garamond|georgia/i.test(name) ? 0.92 : 1));

const numbers = (file: PdfFile, value: Value | undefined): (number | undefined)[] => (file.array(value) ?? []).slice(0, 70_000).map((v) => numberOf(file.get(v)));

/** The widths of a font with many letters: "[ 3 [250 300] 10 20 500 ]". */
function wideWidths(file: PdfFile, value: Value | undefined): (code: number) => number | undefined {
  const all = file.array(value) ?? [], one = new Map<number, number>(), runs: [number, number, number][] = [];
  for (let i = 0; i < all.length && one.size < 70_000 && runs.length < 10_000;) {
    const from = numberOf(file.get(all[i])), next = file.get(all[i + 1]);
    if (from === undefined) { i++; continue; }
    if (Array.isArray(next)) { for (const [k, w] of numbers(file, next).entries()) if (w !== undefined) one.set(from + k, w); i += 2; continue; }
    const to = numberOf(next), w = numberOf(file.get(all[i + 2]));
    if (to !== undefined && w !== undefined) runs.push([from, to, w]);
    i += 3;
  }
  return (code) => one.get(code) ?? runs.find(([a, b]) => code >= a && code <= b)?.[2];
}

// ---- a font ----

/** `unpack`: a stream's bytes, or nothing. */
export function fontOf(file: PdfFile, dict: Dict | undefined, unpack: (s: Stream) => Uint8Array | undefined): Font {
  const kind = nameOf(file.get(dict?.get("Subtype"))), name = nameOf(file.get(dict?.get("BaseFont"))) ?? "", said = file.get(dict?.get("ToUnicode"));
  const bytes = said instanceof Stream ? unpack(said) : undefined, table = bytes && toLetters(latin(bytes)), encoding = file.get(dict?.get("Encoding"));
  if (kind === "Type0") {
    const under = file.dict(file.array(dict?.get("DescendantFonts"))?.[0]), wide = wideWidths(file, under?.get("W")), usually = numberOf(file.get(under?.get("DW"))) ?? 1000;
    const direct = /UCS2|UTF16/.test(nameOf(encoding) ?? ""), two = !table?.sizes.has(1);
    const font: Font = {
      lost: 0,
      read(shown) {
        const out: Letter[] = [];
        for (let i = 0; i < shown.length;) {
          let code = shown[i] ?? 0, text = !two && table ? letterAt(table, code) : undefined;
          if (text !== undefined) i++;
          else { code = (code << 8) | (shown[i + 1] ?? 0); i += 2; text = table ? letterAt(table, code) : direct ? String.fromCharCode(code) : undefined; }
          if (text === undefined) font.lost++;
          out.push({ text: text ?? "", width: wide(code) ?? usually, space: false });
        }
        return out;
      },
    };
    return font;
  }
  const own = isDict(encoding) ? encoding : undefined, base = nameOf(own ? file.get(own.get("BaseEncoding")) : encoding);
  const embedded = !!file.dict(dict?.get("FontDescriptor")), way: Base = base === "MacRomanEncoding" ? mac : base === "WinAnsiEncoding" ? windows : base === "StandardEncoding" || (kind === "Type1" && !embedded) ? standard : windows;
  const named = new Map<number, string | undefined>();
  let at = 0;
  for (const one of (file.array(own?.get("Differences")) ?? []).slice(0, 2000)) { const v = file.get(one), n = numberOf(v), letter = nameOf(v); if (n !== undefined) at = n; else if (letter !== undefined) named.set(at++, namedLetter(letter)); }
  const first = numberOf(file.get(dict?.get("FirstChar"))) ?? 0, widths = numbers(file, dict?.get("Widths")), missing = numberOf(file.get(file.dict(dict?.get("FontDescriptor"))?.get("MissingWidth"))), guess = usual(name);
  // The widths of a font drawn in the file itself are in its own measure.
  const scale = kind === "Type3" ? Math.abs(numbers(file, dict?.get("FontMatrix"))[0] ?? 0.001) * 1000 : 1;
  const font: Font = {
    lost: 0,
    read: (shown) => Array.from(shown, (code) => {
      const text = (table && letterAt(table, code)) ?? (named.has(code) ? named.get(code) : way(code)), width = widths.length ? (widths[code - first] ?? missing ?? 0) * scale : guess(code);
      if (text === undefined) font.lost++;
      return { text: text ?? "", width, space: code === 32 };
    }),
  };
  return font;
}
