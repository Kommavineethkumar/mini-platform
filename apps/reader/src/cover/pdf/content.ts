// Cover details in a PDF: what a page's own program shows and uses. Two jobs: the letters it writes, whichever font packs them in
// whichever way, and which fonts, pictures and drawings it reaches. Anything not understood to the last byte says so: such a page
// is never copied, it becomes a picture. No DOM.
import { inflate, undoRows } from "../../../../files/src/pdfpages/pdf/inflate";
import { isDict, latin, nameOf, numberOf, Ink, Ref, Stream, stringBytes, Text, write, type Dict, type Value } from "../../../../files/src/pdfpages/pdf/objects";
import type { PdfFile } from "../../../../files/src/pdfpages/pdf/open";
import { isSpace, Parser } from "../../../../files/src/pdfpages/pdf/parse";
import { SEAM } from "../match";

export type Get = Pick<PdfFile, "get" | "dict" | "array">;
/** The most one part may unpack to. */
const MOST = 48 << 20;
/** Ways of packing that hold a picture; nothing to read in them. */
export const PICTURE_WAYS = new Set(["DCTDecode", "DCT", "JPXDecode", "CCITTFaxDecode", "CCF", "JBIG2Decode"]);

function ascii85(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let group: number[] = [];
  for (const c of src) {
    if (isSpace(c)) continue;
    if (c === 0x7e) break;
    if (c === 0x7a && !group.length) { out.push(0, 0, 0, 0); continue; }
    if (c < 0x21 || c > 0x75) continue;
    group.push(c - 33);
    if (group.length === 5) { let v = 0; for (const d of group) v = v * 85 + d; out.push((v / 2 ** 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255); group = []; }
  }
  if (group.length > 1) { const have = group.length; while (group.length < 5) group.push(84); let v = 0; for (const d of group) v = v * 85 + d; out.push(...[(v / 2 ** 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255].slice(0, have - 1)); }
  return Uint8Array.from(out);
}
function lzw(src: Uint8Array, early: number): Uint8Array {
  const out: number[] = [];
  let table: number[][] = [], bits = 9, held = 0, have = 0, last: number[] | null = null;
  const clear = () => { table = Array.from({ length: 258 }, (_, i) => (i < 256 ? [i] : [])); bits = 9; last = null; };
  clear();
  for (const c of src) {
    held = ((held << 8) | c) & 0xffffff; have += 8;
    while (have >= bits) {
      const code = (held >> (have - bits)) & ((1 << bits) - 1);
      have -= bits;
      if (code === 257) return Uint8Array.from(out);
      if (code === 256) { clear(); continue; }
      const one: number[] | undefined = table[code] ?? (last ? [...last, last[0] as number] : undefined);
      if (!one || out.length > MOST) return Uint8Array.from(out);
      for (const b of one) out.push(b);
      if (last && table.length < 4096) table.push([...last, one[0] as number]);
      last = one;
      const n = table.length + early;
      bits = n >= 2048 ? 12 : n >= 1024 ? 11 : n >= 512 ? 10 : 9;
    }
  }
  return Uint8Array.from(out);
}
function runs(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < src.length;) { const n = src[i++] as number; if (n === 128) break; if (n < 128) { for (let k = 0; k <= n && i < src.length; k++) out.push(src[i++] as number); } else { const v = src[i++] ?? 0; for (let k = 0; k < 257 - n; k++) out.push(v); } }
  return Uint8Array.from(out);
}

/** A stream's bytes with every packing taken off; `picture` when what is left is a picture in a way of its own; null for a way that is not known. */
export function unpacked(get: Get, stream: Stream): { bytes: Uint8Array; picture: boolean } | null {
  const { dict } = stream, ways = get.get(dict.get("Filter") ?? dict.get("F")), all = Array.isArray(ways) ? ways : ways ? [ways] : [], parms = get.get(dict.get("DecodeParms") ?? dict.get("DP"));
  let { bytes } = stream;
  for (const [i, one] of all.entries()) {
    const way = nameOf(get.get(one)) ?? "", how = get.dict(Array.isArray(parms) ? parms[i] : parms), n = (key: string, or: number) => numberOf(get.get(how?.get(key))) ?? or;
    if (PICTURE_WAYS.has(way)) return { bytes, picture: true };
    if (way === "FlateDecode" || way === "Fl") { try { bytes = inflate(bytes, MOST); } catch { return null; } }
    else if (way === "LZWDecode" || way === "LZW") bytes = lzw(bytes, n("EarlyChange", 1));
    else if (way === "ASCII85Decode" || way === "A85") bytes = ascii85(bytes);
    else if (way === "ASCIIHexDecode" || way === "AHx") bytes = Uint8Array.from((latin(bytes).split(">")[0] ?? "").replace(/\s/g, "").match(/..?/g) ?? [], (p) => Number.parseInt(p.padEnd(2, "0"), 16));
    else if (way === "RunLengthDecode" || way === "RL") bytes = runs(bytes);
    else return null;
    const predictor = n("Predictor", 1);
    if (predictor >= 10) bytes = undoRows(bytes, n("Columns", 1), n("Colors", 1), n("BitsPerComponent", 8)); else if (predictor === 2 && nameOf(get.get(dict.get("Subtype"))) !== "Image") return null;
  }
  return { bytes, picture: false };
}

// ---------------------------------------------------------------- letters

const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circumflex: "\u0302", tilde: "\u0303", macron: "\u0304", breve: "\u0306", dotaccent: "\u0307", dieresis: "\u0308", ring: "\u030a", hungarumlaut: "\u030b", caron: "\u030c", cedilla: "\u0327", commaaccent: "\u0327", ogonek: "\u0328" };
const NAMED: Record<string, string> = { space: " ", nbspace: " ", exclam: "!", quotedbl: "\"", numbersign: "#", dollar: "$", percent: "%", ampersand: "&", quotesingle: "'", quoteright: "’", quoteleft: "‘", parenleft: "(", parenright: ")", asterisk: "*", plus: "+", comma: ",", hyphen: "-", sfthyphen: "-", minus: "−", period: ".", slash: "/", zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", colon: ":", semicolon: ";", less: "<", equal: "=", greater: ">", question: "?", at: "@", bracketleft: "[", backslash: "\\", bracketright: "]", asciicircum: "^", underscore: "_", braceleft: "{", bar: "|", braceright: "}", asciitilde: "~", quotedblleft: "“", quotedblright: "”", quotesinglbase: "‚", quotedblbase: "„", endash: "–", emdash: "—", bullet: "•", ellipsis: "…", periodcentered: "·", Euro: "€", sterling: "£", yen: "¥", cent: "¢", section: "§", degree: "°", ordfeminine: "ª", ordmasculine: "º", copyright: "©", registered: "®", trademark: "™", onehalf: "½", onequarter: "¼", threequarters: "¾", guillemotleft: "«", guillemotright: "»", guilsinglleft: "‹", guilsinglright: "›", dagger: "†", daggerdbl: "‡", multiply: "×", divide: "÷", mu: "µ", fraction: "⁄", germandbls: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", oslash: "ø", Oslash: "Ø", lslash: "ł", Lslash: "Ł", eth: "ð", Eth: "Ð", thorn: "þ", Thorn: "Þ", dotlessi: "ı", dcroat: "đ", Dcroat: "Đ", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi", ffl: "ffl", f_i: "fi", f_l: "fl", currency: "¤", exclamdown: "¡", questiondown: "¿", brokenbar: "¦", logicalnot: "¬", plusminus: "±", acute: "´", grave: "`", circumflex: "ˆ", tilde: "˜", dieresis: "¨", cedilla: "¸", macron: "¯", paragraph: "¶", florin: "ƒ", perthousand: "‰", onesuperior: "¹", twosuperior: "²", threesuperior: "³", caron: "ˇ", breve: "˘", dotaccent: "˙", ring: "˚", ogonek: "˛", hungarumlaut: "˝" };
export function letterOf(glyph: string): string | undefined {
  if (/^[A-Za-z]$/.test(glyph)) return glyph;
  const known = NAMED[glyph];
  if (known !== undefined) return known;
  const uni = /^uni((?:[0-9A-F]{4})+)/.exec(glyph)?.[1] ?? /^u([0-9A-F]{4,6})/.exec(glyph)?.[1];
  if (uni) try { return uni.length > 6 ? (uni.match(/.{4}/g) ?? []).map((h) => String.fromCharCode(Number.parseInt(h, 16))).join("") : String.fromCodePoint(Number.parseInt(uni, 16)); } catch { return undefined; }
  const base = /^([A-Za-z])([a-z]+)$/.exec(glyph), accent = base && ACCENTS[base[2] ?? ""];
  if (accent) return `${base[1]}${accent}`.normalize("NFC");
  return glyph.includes(".") && !glyph.startsWith(".") ? letterOf(glyph.split(".")[0] ?? "") : undefined;
}
const WIN = Array.from({ length: 256 }, (_, i) => (i < 32 ? "" : new TextDecoder("windows-1252").decode(Uint8Array.of(i)))), MAC = Array.from({ length: 256 }, (_, i) => (i < 32 ? "" : new TextDecoder("macintosh").decode(Uint8Array.of(i))));
const STANDARD = WIN.map((c, i) => (i < 127 ? (i === 39 ? "’" : i === 96 ? "‘" : c) : ({ 161: "¡", 162: "¢", 163: "£", 164: "⁄", 165: "¥", 167: "§", 169: "'", 170: "“", 171: "«", 172: "‹", 173: "›", 174: "fi", 175: "fl", 177: "–", 180: "·", 183: "•", 184: "‚", 185: "„", 186: "”", 187: "»", 188: "…", 208: "—", 225: "Æ", 232: "Ł", 233: "Ø", 234: "Œ", 241: "æ", 245: "ı", 248: "ł", 249: "ø", 250: "œ", 251: "ß" } as Record<number, string>)[i] ?? ""));

/** What the codes of a font stand for, and how many bytes one takes. */
export interface Letters { wide: 1 | 2; map: Map<number, string> }
const utf16 = (b: Uint8Array) => new TextDecoder("utf-16be").decode(b), codeOf = (b: Uint8Array) => b.reduce((n, c) => n * 256 + c, 0);
/** The table a font carries to say what its codes mean. */
export function toUnicode(bytes: Uint8Array): Letters {
  const map = new Map<number, string>(), p = new Parser(bytes), row: Value[] = [];
  let wide: 1 | 2 = 1;
  for (let guard = 0; p.at < bytes.length && guard < 400_000; guard++) {
    p.space();
    const c = bytes[p.at];
    if (c === undefined) break;
    if ((c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a)) {
      const from = p.at;
      while (p.at < bytes.length && !isSpace(bytes[p.at]) && !"<>[]()/".includes(String.fromCharCode(bytes[p.at] ?? 0))) p.at++;
      const word = latin(bytes.subarray(from, p.at)), texts = row.map((v) => (v instanceof Text ? stringBytes(v) : null));
      if (word === "endcodespacerange") { if (texts.some((t) => (t?.length ?? 0) > 1)) wide = 2; }
      else if (word === "endbfchar") for (let i = 0; i + 1 < texts.length; i += 2) { const a = texts[i], b = texts[i + 1]; if (a && b) map.set(codeOf(a), utf16(b)); }
      else if (word === "endbfrange") for (let i = 0; i + 2 < row.length; i += 3) {
        const a = texts[i], b = texts[i + 1], to = row[i + 2], t = texts[i + 2];
        if (!a || !b) continue;
        const from = codeOf(a), last = Math.min(codeOf(b), from + 65535);
        if (Array.isArray(to)) for (const [k, one] of to.entries()) { if (one instanceof Text && from + k <= last) map.set(from + k, utf16(stringBytes(one))); }
        else if (t?.length) for (let code = from; code <= last; code++) { const u = t.slice(), low = codeOf(u.slice(-2)) + code - from; u[u.length - 1] = low & 255; if (u.length > 1) u[u.length - 2] = (low >> 8) & 255; map.set(code, utf16(u)); }
      }
      row.length = 0;
    } else row.push(p.value());
  }
  return { wide, map };
}
/** Null: nobody can say what it writes. */
export function lettersOf(get: Get, font: Dict): Letters | null {
  const kind = nameOf(get.get(font.get("Subtype"))), stream = get.get(font.get("ToUnicode")), out: Map<number, string> = new Map();
  const said = stream instanceof Stream ? unpacked(get, stream) : null, own = said && !said.picture ? toUnicode(said.bytes) : null;
  if (kind === "Type0") {
    const enc = nameOf(get.get(font.get("Encoding")));
    return own && (enc === "Identity-H" || enc === "Identity-V") ? { wide: 2, map: own.map } : null;
  }
  const enc = get.get(font.get("Encoding")), dict = isDict(enc) ? enc : undefined, base = nameOf(enc) ?? nameOf(get.get(dict?.get("BaseEncoding"))), look = get.dict(font.get("FontDescriptor"));
  const inside = !!look && ["FontFile", "FontFile2", "FontFile3"].some((k) => look.has(k)), start = base === "WinAnsiEncoding" ? WIN : base === "MacRomanEncoding" ? MAC : base === "StandardEncoding" || !inside ? STANDARD : null;
  if (/Symbol|Dingbats/i.test(nameOf(get.get(font.get("BaseFont"))) ?? "") && !own) return null;
  start?.forEach((c, i) => { if (c) out.set(i, c); });
  let code = 0;
  for (const v of get.array(dict?.get("Differences")) ?? []) { const one = get.get(v); if (typeof one === "number") code = one; else if (one instanceof Object && nameOf(one) !== undefined) { const c = letterOf(nameOf(one) ?? ""); if (c !== undefined) out.set(code, c); else out.delete(code); code++; } }
  for (const [k, v] of own?.map ?? []) out.set(k, v);
  return start || own || dict ? { wide: 1, map: out } : null;
}
/** The words of a string in a font. A code that says nothing becomes U+FFFD. */
export function decode(bytes: Uint8Array, { wide, map }: Letters): { text: string; codes: number[] } {
  let text = "";
  const codes: number[] = [];
  for (let i = 0; i + wide <= bytes.length; i += wide) { const code = wide === 2 ? (bytes[i] as number) * 256 + (bytes[i + 1] as number) : (bytes[i] as number); codes.push(code); text += map.get(code) ?? "\ufffd"; }
  return { text, codes };
}

// ---------------------------------------------------------------- the program

export interface Step { op: string; args: Value[]; from: number; to: number }
const KNOWN = new Set("b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \"".split(" "));
/** The steps of a page's program. `ok` is false when something in it is not understood. */
export function stepsOf(src: Uint8Array, each: (s: Step) => void): boolean {
  const p = new Parser(src);
  let args: Value[] = [], from = -1, ok = true;
  for (;;) {
    p.space();
    const c = src[p.at];
    if (c === undefined) return ok && !args.length;
    if (from < 0) from = p.at;
    const alpha = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x27 || c === 0x22;
    if (!alpha) { const was = p.at; args.push(p.value()); if (p.at === was) { p.at++; ok = false; } if (args.length > 4000) return false; continue; }
    const start = p.at;
    while (p.at < src.length && !isSpace(src[p.at]) && !"()<>[]{}/%".includes(String.fromCharCode(src[p.at] as number))) p.at++;
    const op = latin(src.subarray(start, Math.min(p.at, start + 24)));
    if (op === "true" || op === "false" || op === "null") { args.push(op === "null" ? null : op === "true"); continue; }
    if (op === "BI") {
      // A little picture written into the program itself: told apart from what follows it by where it ends.
      let end = -1;
      for (let i = p.at; i < src.length - 3; i++) if (src[i] === 0x49 && src[i + 1] === 0x44 && isSpace(src[i + 2])) { for (let k = i + 3; k < src.length; k++) if (src[k] === 0x45 && src[k + 1] === 0x49 && isSpace(src[k - 1]) && (k + 2 >= src.length || isSpace(src[k + 2])) && !src.subarray(k + 2, k + 12).some((b) => b > 126 || (b < 32 && !isSpace(b)))) { end = k + 2; break; } break; }
      if (end < 0) return false;
      p.at = end;
      each({ op: "BI", args: [], from, to: end });
    } else { if (!KNOWN.has(op)) ok = false; each({ op, args, from, to: p.at }); }
    args = []; from = -1;
  }
}

export interface Shown { text: string; fonts: Set<number>; /** The codes each font is used with. */ codes: Map<number, Set<number>> }
export interface Uses {
  /** Everything it writes, in the order it writes it; a seam where one string ends and the next begins. */
  text: string;
  /** Fonts by their object, and the codes used of each. */
  fonts: Map<number, Set<number>>;
  /** Pictures and drawings by their object. */
  parts: Set<number>;
  /** Why the page cannot be copied as it is, for the program. */
  why: string | null;
}
type Kit = Map<string, Dict>;
const KINDS = ["Font", "XObject", "ExtGState", "ColorSpace", "Pattern", "Shading"] as const;
export const kitOf = (get: Get, resources: Value | undefined): Kit => new Map(KINDS.map((k) => [k, get.dict(get.dict(resources)?.get(k)) ?? new Map()]));

/** A program written out again with only what it uses: no comments, no marks that carry hidden words, nothing it does not name. */
export interface Clean { bytes: Uint8Array; resources: Dict }
/** What a page or a drawing shows and uses. With `clean`, also its program and its things written out again. */
export function programOf(get: Get, src: Uint8Array, resources: Value | undefined, uses: Uses, clean: boolean, take: (kind: string, value: Value) => Value = () => null, depth = 0): Clean {
  const kit = kitOf(get, resources), ink = new Ink(), out = new Map<string, Dict>(), fail = (why: string) => { uses.why ??= why; };
  let letters: Letters | null = null, font = -1;
  const stack: { letters: Letters | null; font: number }[] = [];
  const use = (kind: (typeof KINDS)[number], key: string | undefined): { value: Value; num: number } | null => {
    const value = key === undefined ? undefined : kit.get(kind)?.get(key);
    if (value === undefined || key === undefined) return null;
    if (clean) { const into = out.get(kind) ?? new Map<string, Value>(); out.set(kind, into); if (!into.has(key)) into.set(key, take(kind, value)); }
    return { value: get.get(value), num: value instanceof Ref ? value.num : -1 };
  };
  const inner = (stream: Stream, num: number) => {
    if (depth > 12) return fail("deep");
    const body = unpacked(get, stream);
    if (!body || body.picture) return fail("packed");
    if (num >= 0) uses.parts.add(num);
    // In `clean` the drawing is written out by `take`, which looks through it as well.
    if (!clean) programOf(get, body.bytes, stream.dict.get("Resources") ?? resources, uses, false, take, depth + 1);
  };
  const show = (v: Value | undefined) => {
    if (!(v instanceof Text)) return;
    if (!letters) { if (stringBytes(v).length) fail("letters"); return; }
    const { text, codes } = decode(stringBytes(v), letters);
    if (text.includes("\ufffd")) fail("letters");
    uses.text += text + SEAM;
    const had = uses.fonts.get(font) ?? new Set<number>();
    uses.fonts.set(font, had);
    for (const c of codes) had.add(c);
  };
  const ok = stepsOf(src, ({ op, args, from, to }) => {
    let keep = true;
    switch (op) {
      case "q": stack.push({ letters, font }); break;
      case "Q": { const was = stack.pop(); if (was) ({ letters, font } = was); break; }
      case "Tf": { const f = use("Font", nameOf(args[0])), dict = f && isDict(f.value) ? f.value : undefined; font = f?.num ?? -1; letters = dict ? lettersOf(get, dict) : null; if (dict && nameOf(get.get(dict.get("Subtype"))) === "Type3") fail("drawn letters"); break; }
      case "Tj": show(args[0]); break;
      case "'": uses.text += "\n"; show(args[0]); break;
      case "\"": uses.text += "\n"; show(args[2]); break;
      case "TJ": for (const v of Array.isArray(args[0]) ? args[0] : []) { if (typeof v === "number") { if (v < -160) uses.text += " "; } else show(v); } break;
      case "T*": case "TD": case "Td": case "Tm": case "ET": uses.text += op === "Td" && args[1] === 0 ? " " : "\n"; break;
      case "Do": {
        const x = use("XObject", nameOf(args[0]));
        if (!(x?.value instanceof Stream)) { keep = false; break; }
        const { dict } = x.value, kind = nameOf(get.get(dict.get("Subtype")));
        if (dict.has("OC")) fail("layers");
        if (kind === "Form") inner(x.value, x.num); else if (kind === "Image") { if (x.num >= 0) uses.parts.add(x.num); } else fail("part");
        break;
      }
      case "gs": use("ExtGState", nameOf(args[0])); break;
      case "cs": case "CS": use("ColorSpace", nameOf(args[0])); break;
      case "sh": use("Shading", nameOf(args[0])); break;
      case "scn": case "SCN": { const last = args[args.length - 1], pat = nameOf(last) === undefined ? null : use("Pattern", nameOf(last)); if (pat?.value instanceof Stream) inner(pat.value, pat.num); break; }
      case "BDC": case "DP": if (nameOf(args[0]) === "OC") fail("layers"); keep = false; break;
      case "BMC": case "EMC": case "MP": keep = false; break;
      default:
    }
    if (!clean || !keep) return;
    const raw = src.subarray(from, to);
    if (op !== "BI" && raw.includes(0x25)) { for (const a of args) { write(ink, a); ink.text(" "); } ink.text(op); } else ink.bytes(raw);
    ink.text("\n");
  });
  if (!ok) fail("steps");
  ink.flush();
  return { bytes: ink.pieces.all(), resources: new Map([...out].map(([k, v]) => [k, v])) };
}

/** A page's whole program: its parts are one after another, and a word may be cut between two of them. */
export function pageProgram(get: Get, contents: Value | undefined): Uint8Array | null {
  const one = get.get(contents), parts = Array.isArray(one) ? one.map((v) => get.get(v)) : one === null ? [] : [one], all: Uint8Array[] = [];
  for (const p of parts) { if (p === null) continue; const body = p instanceof Stream ? unpacked(get, p) : null; if (!body || body.picture) return null; all.push(body.bytes, Uint8Array.of(10)); }
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of all) { out.set(a, at); at += a.length; }
  return out;
}
export const nothingUsed = (): Uses => ({ text: "", fonts: new Map(), parts: new Set(), why: null });
