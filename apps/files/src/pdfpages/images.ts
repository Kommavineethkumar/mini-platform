// Join and split PDFs (Labs): the pictures on a page, made small enough for a page drawn small. No imports of the host.
import type { PDFDict, PDFDocument, PDFObject } from "pdf-lib";
import { unfax } from "./fax";
import { arrayOf, dictOf, nameOf, numberOf, numbersOf, streamOf, type Lib } from "./pdf";

/** More dots than this are not gone through for a small page. */
const MOST_DOTS = 60_000_000;
/** The longest side of what is drawn from. */
const SIDE = 1000;

export type Rgb = [number, number, number];
export const cmyk = (c: number, m: number, y: number, k: number): Rgb => [255 * (1 - Math.min(1, c)) * (1 - Math.min(1, k)), 255 * (1 - Math.min(1, m)) * (1 - Math.min(1, k)), 255 * (1 - Math.min(1, y)) * (1 - Math.min(1, k))];

/** How a colour is written here: how many numbers, and what they come to on screen. Numbers go from 0 to 1. */
export interface Space { parts: number; seen: (v: ArrayLike<number>) => Rgb; /** A list of colours: the number is a place in it. */ indexed?: true; start: number[] }
const gray: Space = { parts: 1, seen: (v) => { const g = 255 * (v[0] ?? 0); return [g, g, g]; }, start: [0] };
const rgb: Space = { parts: 3, seen: (v) => [255 * (v[0] ?? 0), 255 * (v[1] ?? 0), 255 * (v[2] ?? 0)], start: [0, 0, 0] };
const four: Space = { parts: 4, seen: (v) => cmyk(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0), start: [0, 0, 0, 1] };
export const SPACES = { gray, rgb, four };

/** A small rule from numbers to numbers, as shades and named inks use it. Nothing for a kind that is a program of its own. */
export function ruleOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined, deep = 0): ((x: number) => number[]) | undefined {
  const N = (key: string) => l.PDFName.of(key), dict = dictOf(l, doc, value), kind = numberOf(l, doc, dict?.get(N("FunctionType")));
  if (!dict || deep > 4) return undefined;
  const numbers = (key: string) => numbersOf(l, doc, dict.get(N(key))), [low = 0, high = 1] = numbers("Domain"), within = (x: number) => Math.min(high, Math.max(low, x));
  if (kind === 2) { const a = numbers("C0"), b = numbers("C1"), from = a.length ? a : [0], to = b.length ? b : [1], n = numberOf(l, doc, dict.get(N("N"))) ?? 1; return (x) => from.map((v, i) => v + within(x) ** n * ((to[i] ?? v) - v)); }
  if (kind === 3) {
    const rules = (arrayOf(l, doc, dict.get(N("Functions")))?.asArray() ?? []).map((one) => ruleOf(l, doc, one, deep + 1)), bounds = numbers("Bounds"), encode = numbers("Encode");
    return (x) => { const v = within(x), i = bounds.filter((b) => v >= b).length, from = bounds[i - 1] ?? low, to = bounds[i] ?? high, a = encode[i * 2] ?? 0, b = encode[i * 2 + 1] ?? 1; return rules[Math.min(i, rules.length - 1)]?.(to > from ? a + (v - from) / (to - from) * (b - a) : a) ?? [0]; };
  }
  const stream = kind === 0 ? streamOf(l, doc, value) : undefined, [size = 0, more] = numbers("Size"), bits = numberOf(l, doc, dict.get(N("BitsPerSample")));
  if (!(stream instanceof l.PDFRawStream) || more !== undefined || bits !== 8 || size < 1) return undefined;
  const range = numbers("Range"), parts = range.length / 2;
  let data: Uint8Array;
  try { data = l.decodePDFRawStream(stream).decode(); } catch { return undefined; }
  return (x) => { const at = Math.round((within(x) - low) / (high - low || 1) * (size - 1)); return Array.from({ length: parts }, (_, i) => (range[i * 2] ?? 0) + (data[at * parts + i] ?? 0) / 255 * ((range[i * 2 + 1] ?? 1) - (range[i * 2] ?? 0))); };
}

export function spaceOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined, named?: PDFDict, deep = 0): Space {
  const name = nameOf(l, doc, value), list = arrayOf(l, doc, value);
  if (name !== undefined) {
    if (/^(DeviceGray|CalGray|G)$/.test(name)) return gray;
    if (/^(DeviceRGB|CalRGB|RGB)$/.test(name)) return rgb;
    if (/^(DeviceCMYK|CMYK)$/.test(name)) return four;
    const own = named?.get(l.PDFName.of(name));
    return own && deep < 4 ? spaceOf(l, doc, own, undefined, deep + 1) : gray;
  }
  const kind = list && nameOf(l, doc, list.get(0));
  if (!list || !kind || deep > 4) return gray;
  if (kind === "ICCBased") { const n = numberOf(l, doc, dictOf(l, doc, list.get(1))?.get(l.PDFName.of("N"))); return n === 4 ? four : n === 1 ? gray : rgb; }
  if (kind === "Lab") return { parts: 3, start: [0, 0, 0], seen: (v) => { const g = 2.55 * (v[0] ?? 0); return [g, g, g]; } };
  if (kind === "Indexed" || kind === "I") {
    const base = spaceOf(l, doc, list.get(1), named, deep + 1), held = list.get(3), found = held instanceof l.PDFRef ? doc.context.lookup(held) : held;
    let bytes: Uint8Array = new Uint8Array();
    try { bytes = found instanceof l.PDFRawStream ? l.decodePDFRawStream(found).decode() : found instanceof l.PDFString || found instanceof l.PDFHexString ? found.asBytes() : bytes; } catch { /* the colours stay dark */ }
    return { parts: 1, indexed: true, start: [0], seen: (v) => { const at = Math.round(v[0] ?? 0) * base.parts; return base.seen(Array.from(bytes.subarray(at, at + base.parts), (b) => b / 255)); } };
  }
  if (kind === "Separation" || kind === "DeviceN") {
    const under = spaceOf(l, doc, list.get(2), named, deep + 1), rule = kind === "Separation" ? ruleOf(l, doc, list.get(3)) : undefined, parts = kind === "DeviceN" ? arrayOf(l, doc, list.get(1))?.size() ?? 1 : 1;
    return { parts, start: Array.from({ length: parts }, () => 1), seen: (v) => { if (rule) return under.seen(rule(v[0] ?? 0)); const g = 255 * (1 - .85 * Math.max(...Array.from(v))); return [g, g, g]; } };
  }
  return kind === "CalGray" ? gray : rgb;
}

/** Undoes what makes rows of numbers pack smaller: each stands as its difference from its neighbours. */
export function unpredict(data: Uint8Array, predictor: number, colors: number, bits: number, columns: number): Uint8Array {
  if (predictor < 2) return data;
  const bpp = Math.max(1, (colors * bits) >> 3), row = Math.ceil((colors * bits * columns) / 8);
  if (predictor === 2) {
    if (bits === 8) for (let at = 0; at < data.length; at += row) for (let i = bpp; i < row && at + i < data.length; i++) data[at + i] = (data[at + i] ?? 0) + (data[at + i - bpp] ?? 0);
    return data;
  }
  const rows = Math.ceil(data.length / (row + 1)), out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const kind = data[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let i = 0; i < row; i++) {
      const raw = data[from + i] ?? 0, a = i >= bpp ? out[to + i - bpp] ?? 0 : 0, b = y ? out[to + i - row] ?? 0 : 0, c = y && i >= bpp ? out[to + i - row - bpp] ?? 0 : 0;
      let add = 0;
      if (kind === 1) add = a; else if (kind === 2) add = b; else if (kind === 3) add = (a + b) >> 1;
      else if (kind === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[to + i] = raw + add;
    }
  }
  return out;
}

export interface Dots { rgba: Uint8ClampedArray<ArrayBuffer>; w: number; h: number }
export interface DotFacts { w: number; h: number; bits: number; space: Space; /** Painted through, in the colour of the moment. */ mask?: Rgb; decode: readonly number[] }

/** A picture's raw numbers as dots, several of them to one where the picture is large, so that a scan stays grey and readable. */
export function toDots(data: Uint8Array, { w, h, bits, space, mask, decode }: DotFacts): Dots | undefined {
  if (!(w > 0 && h > 0) || w * h > MOST_DOTS || ![1, 2, 4, 8, 16].includes(bits)) return undefined;
  const by = Math.max(1, Math.floor(Math.max(w, h) / SIDE)), tw = Math.ceil(w / by), th = Math.ceil(h / by), sum = new Float32Array(tw * th * 4), row = Math.ceil((w * space.parts * bits) / 8), most = 2 ** Math.min(bits, 8) - 1;
  const turned = (decode[0] ?? 0) > (decode[1] ?? 1), values = new Array<number>(space.parts), every = bits >= 8 && by > 3 ? Math.floor(by / 3) : 1;
  // Few enough colours are worked out once.
  const known = space.parts === 1 ? Array.from({ length: most + 1 }, (_, v): Rgb => space.seen([space.indexed ? v : (turned ? most - v : v) / most])) : undefined;
  const read = (y: number, i: number) => {
    if (bits === 8) return data[y * row + i] ?? 0;
    if (bits === 16) return data[y * row + i * 2] ?? 0;
    const at = i * bits;
    return ((data[y * row + (at >> 3)] ?? 0) >> (8 - bits - (at & 7))) & most;
  };
  for (let y = 0; y < h; y += every) for (let x = 0; x < w; x += every) {
    const to = (Math.floor(y / by) * tw + Math.floor(x / by)) * 4;
    if (mask) { sum[to + 3] = (sum[to + 3] ?? 0) + ((read(y, x) ? 1 : 0) === (turned ? 1 : 0) ? 1 : 0); sum[to] = (sum[to] ?? 0) + 1; continue; }
    let dot: Rgb | undefined;
    if (known) dot = known[read(y, x)];
    else { for (let i = 0; i < space.parts; i++) { const v = read(y, x * space.parts + i) / most; values[i] = turned ? 1 - v : v; } dot = space.seen(values); }
    sum[to] = (sum[to] ?? 0) + (dot?.[0] ?? 0); sum[to + 1] = (sum[to + 1] ?? 0) + (dot?.[1] ?? 0); sum[to + 2] = (sum[to + 2] ?? 0) + (dot?.[2] ?? 0); sum[to + 3] = (sum[to + 3] ?? 0) + 1;
  }
  const rgba = new Uint8ClampedArray(tw * th * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    if (mask) { rgba.set(mask, i); rgba[i + 3] = 255 * (sum[i + 3] ?? 0) / Math.max(1, sum[i] ?? 0); continue; }
    const n = sum[i + 3] || 1;
    rgba[i] = (sum[i] ?? 0) / n; rgba[i + 1] = (sum[i + 1] ?? 0) / n; rgba[i + 2] = (sum[i + 2] ?? 0) / n; rgba[i + 3] = 255;
  }
  return { rgba, w: tw, h: th };
}

/** What is needed of the browser: a JPEG opened small, and dots put on something that can be drawn. */
export interface Screen { jpeg: (bytes: Uint8Array, w: number, h: number) => Promise<CanvasImageSource | undefined>; dots: (dots: Dots) => CanvasImageSource | undefined }

/** One picture of a page, or nothing for a kind that can't be drawn here (JPEG 2000 and JBIG2). */
export async function pictureOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined, colours: PDFDict | undefined, fill: Rgb, screen: Screen, deep = 0): Promise<CanvasImageSource | undefined> {
  const stream = streamOf(l, doc, value), N = (key: string) => l.PDFName.of(key);
  if (!(stream instanceof l.PDFRawStream)) return undefined;
  const { dict } = stream, get = (long: string, short: string) => dict.get(N(long)) ?? dict.get(N(short)), number = (long: string, short: string) => numberOf(l, doc, get(long, short));
  const w = number("Width", "W") ?? 0, h = number("Height", "H") ?? 0, filter = get("Filter", "F"), several = arrayOf(l, doc, filter);
  const filters = (several ? several.asArray() : filter ? [filter] : []).map((one) => nameOf(l, doc, one) ?? ""), last = filters.at(-1) ?? "", parms = get("DecodeParms", "DP");
  if (/^(JBIG2Decode|JPXDecode)$/.test(last)) return undefined;
  const jpeg = last === "DCTDecode" || last === "DCT", fax = last === "CCITTFaxDecode" || last === "CCF", before = jpeg || fax ? filters.slice(0, -1) : filters;
  let bytes = stream.contents;
  const LONG: Record<string, string> = { Fl: "FlateDecode", LZW: "LZWDecode", A85: "ASCII85Decode", AHx: "ASCIIHexDecode", RL: "RunLengthDecode" };
  for (const [i, one] of before.entries()) {
    const about = l.PDFDict.withContext(doc.context), mine = several ? arrayOf(l, doc, parms)?.get(i) : parms, own = dictOf(l, doc, mine);
    about.set(N("Filter"), N(LONG[one] ?? one));
    if (own) about.set(N("DecodeParms"), own);
    bytes = l.decodePDFRawStream(l.PDFRawStream.of(about, bytes)).decode();
    const p = (key: string, or: number) => numberOf(l, doc, own?.get(N(key))) ?? or;
    bytes = unpredict(bytes, p("Predictor", 1), p("Colors", 1), p("BitsPerComponent", 8), p("Columns", 1));
  }
  const mask = dict.get(N("ImageMask")) === l.PDFBool.True || dict.get(N("IM")) === l.PDFBool.True, soft = deep ? undefined : streamOf(l, doc, dict.get(N("SMask")));
  if (fax) {
    const own = dictOf(l, doc, several ? arrayOf(l, doc, parms)?.get(filters.length - 1) : parms), columns = numberOf(l, doc, own?.get(N("Columns"))) ?? 1728;
    // Only the way of packing that office scanners use; the older two are for the telephone line.
    if ((numberOf(l, doc, own?.get(N("K"))) ?? 0) >= 0 || own?.get(N("EncodedByteAlign")) === l.PDFBool.True || columns !== w || w * h > MOST_DOTS) return undefined;
    bytes = unfax(bytes, columns, h);
    if (own?.get(N("BlackIs1")) === l.PDFBool.True) for (let i = 0; i < bytes.length; i++) bytes[i] = ~(bytes[i] ?? 0);
  }
  if (jpeg) return screen.jpeg(bytes, w, h);
  const dots = toDots(bytes, { w, h, bits: mask || fax ? 1 : number("BitsPerComponent", "BPC") ?? 8, space: mask ? gray : spaceOf(l, doc, get("ColorSpace", "CS"), colours), decode: numbersOf(l, doc, get("Decode", "D")), ...(mask ? { mask: fill } : {}) });
  if (!dots) return undefined;
  if (soft) await seeThrough(l, doc, soft, dots);
  return screen.dots(dots);
}

/** How see-through each dot is, from the picture's own grey twin. */
async function seeThrough(l: Lib, doc: PDFDocument, soft: PDFObject, dots: Dots): Promise<void> {
  let twin: Dots | undefined;
  await pictureOf(l, doc, soft, undefined, [0, 0, 0], { jpeg: async () => undefined, dots: (got) => { twin = got; return undefined; } }, 1).catch(() => undefined);
  if (!twin) return;
  for (let y = 0; y < dots.h; y++) for (let x = 0; x < dots.w; x++) {
    const at = (Math.floor(y * twin.h / dots.h) * twin.w + Math.floor(x * twin.w / dots.w)) * 4;
    dots.rgba[(y * dots.w + x) * 4 + 3] = twin.rgba[at] ?? 255;
  }
}
