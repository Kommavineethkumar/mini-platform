// Make a PDF smaller (Labs): what the file says about a picture, in the form the crunching takes it, and the other way round.
// A kind that can't be opened with certainty is left as it is, with the reason.
import { name, nameOf, numberOf, Stream, stringBytes, Text, type Dict, type Value } from "../../pdfpages/pdf/objects";
import type { PdfFile } from "../../pdfpages/pdf/open";
import { bareJpeg, jpegFacts } from "../../papers/pdf";
import { MOST_DOTS, type Packed, type Picture, type Rung } from "../pixels/crunch";
import { fromHex, fromLetters, type Rows } from "./unpack";

/** Why a picture stays as it is. */
export type Left = "print colours" | "already packed" | "odd";
const LONG_NAMES: Record<string, string> = { Fl: "FlateDecode", DCT: "DCTDecode", A85: "ASCII85Decode", AHx: "ASCIIHexDecode", CCF: "CCITTFaxDecode", RL: "RunLengthDecode", LZW: "LZWDecode" };

/** The ways a stream is packed, in the order they are undone. */
export function filtersOf(file: PdfFile, dict: Dict): { way: string; parms: Dict | undefined }[] {
  const ways = file.get(dict.get("Filter")), all = Array.isArray(ways) ? ways : ways ? [ways] : [], parms = file.get(dict.get("DecodeParms") ?? dict.get("DP"));
  return all.map((one, i) => { const way = nameOf(file.get(one)) ?? "?"; return { way: LONG_NAMES[way] ?? way, parms: file.dict(Array.isArray(parms) ? parms[i] : parms) }; });
}
/** What only turns bytes into letters is taken off: it makes a file a quarter larger and nothing else. */
export function withoutLetters(file: PdfFile, stream: Stream): { bytes: Uint8Array; filters: ReturnType<typeof filtersOf> } {
  const filters = filtersOf(file, stream.dict);
  let { bytes } = stream;
  while (filters[0]?.way === "ASCII85Decode" || filters[0]?.way === "ASCIIHexDecode") bytes = filters.shift()?.way === "ASCII85Decode" ? fromLetters(bytes) : fromHex(bytes);
  return { bytes, filters };
}

interface Space { parts: 1 | 3; plain: boolean; palette?: Uint8Array; /** The space the palette's colours are in, or the space itself. */ base: Value }
function spaceOf(file: PdfFile, value: Value | undefined, inside = false): Space | "print colours" | undefined {
  const space = file.get(value), kind = nameOf(space);
  if (kind === "DeviceRGB" || kind === "RGB") return { parts: 3, plain: true, base: name("DeviceRGB") };
  if (kind === "DeviceGray" || kind === "G") return { parts: 1, plain: true, base: name("DeviceGray") };
  if (kind === "DeviceCMYK" || kind === "CMYK") return "print colours";
  if (!Array.isArray(space)) return undefined;
  const type = nameOf(file.get(space[0]));
  if (space.length === 1) return spaceOf(file, space[0], inside);
  if (type === "CalRGB") return { parts: 3, plain: false, base: value ?? null };
  if (type === "CalGray") return { parts: 1, plain: false, base: value ?? null };
  if (type === "ICCBased") {
    const n = numberOf(file.get(file.dict(space[1])?.get("N")));
    return n === 3 || n === 1 ? { parts: n, plain: false, base: value ?? null } : n === 4 ? "print colours" : undefined;
  }
  if ((type === "Indexed" || type === "I") && !inside) {
    const base = spaceOf(file, space[1], true), table = file.get(space[3]);
    if (!base || typeof base === "string") return base;
    const bytes = table instanceof Text ? stringBytes(table) : table instanceof Stream && !withoutLetters(file, table).filters.length ? withoutLetters(file, table).bytes : undefined;
    return bytes && { parts: base.parts, plain: base.plain, palette: bytes, base: base.base };
  }
  // Inks and what runs over a function: "all three alike" need not be grey there.
  return type === "DeviceN" || type === "Separation" ? "print colours" : undefined;
}

const row = (file: PdfFile, dict: Dict, key: string, short: string) => file.get(dict.get(key) ?? dict.get(short));

export interface Known { picture: Picture; base: Value }
/** The picture, ready to be opened, or why it is left alone. */
export function pictureOf(file: PdfFile, stream: Stream, drawn: { w: number; h: number } | undefined, veil = false): Known | { left: Left } {
  const { dict } = stream, w = numberOf(row(file, dict, "Width", "W")) ?? 0, h = numberOf(row(file, dict, "Height", "H")) ?? 0, stencil = row(file, dict, "ImageMask", "IM") === true;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > MOST_DOTS) return { left: "odd" };
  const space = stencil ? { parts: 1 as const, plain: false, base: null, palette: undefined } : spaceOf(file, dict.get("ColorSpace") ?? dict.get("CS")), { bytes, filters } = withoutLetters(file, stream), [only, ...more] = filters;
  if (more.length || (only && only.way !== "FlateDecode" && only.way !== "DCTDecode")) return { left: "already packed" };
  if (space === "print colours") return { left: space };
  if (!space) return { left: "odd" };
  const bits = stencil ? 1 : numberOf(row(file, dict, "BitsPerComponent", "BPC")) ?? 8, decode = file.array(row(file, dict, "Decode", "D"))?.map((n) => numberOf(file.get(n)) ?? NaN);
  const most = space.palette ? (1 << bits) - 1 : 1, usual = !decode || decode.every((n, i) => n === (i % 2 ? most : 0)), over = !usual && !space.palette && !!decode?.every((n, i) => n === (i % 2 ? 0 : 1));
  // One colour that is not painted, or numbers that stand for others: they may be packed again and not changed.
  const key = Array.isArray(file.get(dict.get("Mask"))), veiling = file.get(dict.get("SMask")), matte = veiling instanceof Stream && veiling.dict.has("Matte");
  const fixed = stencil || key || matte || (!usual && !over) || (veil && dict.has("Matte"));
  let packed: Packed;
  if (only?.way === "DCTDecode") {
    const facts = jpegFacts(bytes);
    // What the reader is told about its colours and what the browser would do have to be the same. Its own colour profile and the
    // note on how it is turned go: a PDF reader follows neither, and the browser would follow both.
    if (fixed || space.palette || !facts || facts.w !== w || facts.h !== h || only.parms?.has("ColorTransform")) return { left: facts?.parts === 4 ? "print colours" : "odd" };
    if (facts.parts !== space.parts) return { left: "odd" };
    packed = { how: "jpeg", bytes: bareJpeg(bytes), parts: space.parts };
  } else {
    if (bits !== 1 && bits !== 2 && bits !== 4 && bits !== 8 && bits !== 16) return { left: "odd" };
    const n = (key: string, or: number) => numberOf(file.get(only?.parms?.get(key))) ?? or, predictor = n("Predictor", 1), parts = space.palette ? 1 : space.parts;
    const rows: Rows | undefined = predictor > 1 ? { predictor, columns: n("Columns", 1), parts: n("Colors", 1), bits: n("BitsPerComponent", 8) } : undefined;
    if (rows && (rows.columns !== w || rows.parts !== parts || rows.bits !== bits || (predictor === 2 && bits !== 8))) return { left: "odd" };
    if (predictor > 15 || (space.palette && bits === 16)) return { left: "odd" };
    packed = { how: only ? "flate" : "plain", bytes, bits, parts, ...(rows ? { rows } : {}), ...(space.palette ? { palette: space.palette, paletteParts: space.parts } : {}) };
  }
  const clear = !fixed && veiling instanceof Stream ? pictureOf(file, veiling, undefined, true) : undefined;
  return { base: space.base, picture: {
    w, h, packed, bytes: stream.bytes.length, ...(over ? { over } : {}), ...(fixed ? { fixed } : {}), ...(drawn ? { drawn } : {}), ...(veil ? { veil } : {}), ...(space.plain ? { plain: true } : {}),
    ...(clear && "picture" in clear ? { clear: clear.picture } : {}),
  } };
}

/** What stays of a picture's own description. How it is packed, and what its numbers mean, comes from the rung. */
const STAYS = /^(Type|Subtype|Interpolate|SMask|Mask|Intent|OC|Name|SMaskInData|Matte|ImageMask|StructParents?|AF|Metadata)$/;
/** The picture as it is written now. */
export function rewritten(file: PdfFile, was: Stream, rung: Pick<Rung, "w" | "h" | "write" | "bytes">, base: Value): Stream {
  const dict: Dict = new Map(), { write } = rung, asWas = !!write.asWas, set = (key: string, value: Value) => dict.set(key, value);
  for (const [key, value] of was.dict) if (STAYS.test(key) || (asWas && (key === "ColorSpace" || key === "Decode"))) dict.set(key, value);
  set("Width", rung.w); set("Height", rung.h);
  if (file.get(was.dict.get("ImageMask")) !== true || !asWas) set("BitsPerComponent", write.bits);
  if (!asWas) {
    const space = write.space === "grey" ? name("DeviceGray") : base;
    if (!write.palette) set("ColorSpace", space);
    else {
      const each = write.space === "grey" || spaceParts(file, base) === 1 ? 1 : 3;
      set("ColorSpace", [name("Indexed"), space, write.palette.length / each - 1, new Text(Uint8Array.from(`<${[...write.palette].map((v) => v.toString(16).padStart(2, "0")).join("")}>`, (c) => c.charCodeAt(0)))]);
    }
  }
  if (write.filter === "jpeg") set("Filter", name("DCTDecode"));
  else if (write.filter === "fax") { set("Filter", name("CCITTFaxDecode")); set("DecodeParms", new Map<string, Value>([["K", -1], ["Columns", rung.w], ["Rows", rung.h]])); }
  else { set("Filter", name("FlateDecode")); if (write.rows) set("DecodeParms", new Map<string, Value>([["Predictor", write.rows], ["Colors", write.parts], ["Columns", rung.w], ...(write.bits === 8 ? [] : [["BitsPerComponent", write.bits] as [string, Value]])])); }
  return new Stream(dict, rung.bytes);
}
const spaceParts = (file: PdfFile, base: Value): number => { const space = spaceOf(file, base); return space && typeof space !== "string" ? space.parts : 3; };

export const isPicture = (stream: Stream): boolean => nameOf(stream.dict.get("Subtype")) === "Image";
