// Make a PDF smaller (Labs): goes through what each page draws, only to learn how large every picture is at its largest and on
// which pages it is. The same file may draw a picture as a stamp on one page and across the whole of the next.
import { isDict, nameOf, numberOf, Ref, Stream, type Dict, type Value } from "../../pdfpages/pdf/objects";
import type { PdfFile } from "../../pdfpages/pdf/open";
import { Parser } from "../../pdfpages/pdf/parse";
import { withoutLetters } from "./pictures";
import { plainRows, unflate } from "./unpack";

type Matrix = readonly [number, number, number, number, number, number];
const PLAIN: Matrix = [1, 0, 0, 1, 0, 0];
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

export interface Drawn { /** In points, at its largest. */ w: number; h: number; pages: Set<number>; /** How much of a page it covers at most, 0 to 1. */ cover: number }
export interface Walked {
  /** By the number of the picture's object. */
  pictures: Map<number, Drawn>;
  /** Pages with something on them that could not be read through: their pictures' sizes may not be the largest. */
  unsure: Set<number>;
}

/** One stream's own words, unpacked. Undefined when it is packed in a way that is not read here. */
export async function wordsOf(file: PdfFile, stream: Stream): Promise<Uint8Array | undefined> {
  const { bytes, filters } = withoutLetters(file, stream), [only, ...more] = filters;
  if (!only) return bytes;
  if (more.length || only.way !== "FlateDecode") return undefined;
  const out = await unflate(bytes, 64 << 20), n = (key: string, or: number) => numberOf(file.get(only.parms?.get(key))) ?? or;
  if (!out) return undefined;
  const predictor = n("Predictor", 1);
  return predictor > 1 ? plainRows(out, { predictor, columns: n("Columns", 1), parts: n("Colors", 1), bits: n("BitsPerComponent", 8) }) : out;
}

const SPACE = /[\0\t\n\f\r ]/, STOP = new Uint8Array(256);
for (const c of "()<>[]{}/%\0\t\n\f\r ") STOP[c.charCodeAt(0)] = 1;

interface Page { at: number; area: number; unit: number }

/**
 * `rest` is awaited every so often, and says whether to go on. A drawing used in many places is only gone through again when
 * it is larger there.
 */
export async function walkPages(file: PdfFile, rest: () => Promise<boolean>, far: (page: number) => void = () => {}): Promise<Walked | undefined> {
  const pictures = new Map<number, Drawn>(), unsure = new Set<number>(), done = new Map<Stream, number[]>();
  let steps = 0;

  const seen = (value: Value | undefined, dict: Dict, page: Page, at: Matrix) => {
    if (!(value instanceof Ref)) return;
    const w = Math.hypot(at[0], at[1]) * page.unit, h = Math.hypot(at[2], at[3]) * page.unit, had = pictures.get(value.num) ?? { w: 0, h: 0, pages: new Set<number>(), cover: 0 };
    // Something that is only a line or a dot says nothing of the other side.
    if (!Number.isFinite(w) || !Number.isFinite(h)) { unsure.add(page.at); return; }
    had.w = Math.max(had.w, w); had.h = Math.max(had.h, h); had.pages.add(page.at);
    had.cover = Math.max(had.cover, Math.min(1, (w * h) / page.area));
    pictures.set(value.num, had);
    // What says how much of it shows lies over it, dot for dot.
    for (const key of ["SMask", "Mask"]) { const veil = dict.get(key); if (veil instanceof Ref && file.get(veil) instanceof Stream) seen(veil, new Map(), page, at); }
  };

  const form = async (stream: Stream, kit: Dict | undefined, page: Page, at: Matrix, depth: number): Promise<boolean> => {
    const own = file.array(stream.dict.get("Matrix"))?.map((n) => numberOf(file.get(n)) ?? 0), into = own?.length === 6 ? times(own as unknown as Matrix, at) : at;
    // The same drawing, no larger, on a page it was already found on: nothing new in it.
    const size = Math.max(Math.hypot(into[0], into[1]), Math.hypot(into[2], into[3])), known = done.get(stream);
    if (known && known[page.at] >= size) return true;
    const list = known ?? []; list[page.at] = size; done.set(stream, list);
    const words = await wordsOf(file, stream);
    if (!words) { unsure.add(page.at); return true; }
    return draw(words, file.dict(stream.dict.get("Resources")) ?? kit, page, into, depth + 1);
  };

  const draw = async (src: Uint8Array, kit: Dict | undefined, page: Page, base: Matrix, depth: number): Promise<boolean> => {
    if (depth > 12) { unsure.add(page.at); return true; }
    const things = file.dict(kit?.get("XObject")), states = file.dict(kit?.get("ExtGState")), p = new Parser(src), stack: Matrix[] = [];
    let at = base, numbers: number[] = [], last: Value = null;
    // Tiles are drawn in the space of the page or form, whatever happens on it.
    for (const one of file.dict(kit?.get("Pattern"))?.values() ?? []) { const tile = file.get(one); if (tile instanceof Stream && !(await form(tile, kit, page, base, depth))) return false; }
    for (const one of file.dict(kit?.get("Font"))?.values() ?? []) {
      const font = file.dict(one);
      if (nameOf(file.get(font?.get("Subtype"))) !== "Type3") continue;
      // Letters that are little drawings: their size depends on the words, so their pictures are left as they are.
      for (const glyph of file.dict(font?.get("CharProcs"))?.values() ?? []) { const letter = file.get(glyph); if (letter instanceof Stream) for (const thing of file.dict(file.dict(font?.get("Resources"))?.get("XObject"))?.values() ?? []) if (thing instanceof Ref) pictures.set(thing.num, { w: Infinity, h: Infinity, pages: new Set([page.at]), cover: 0 }); }
    }
    while (p.at < src.length) {
      if (!(++steps & 0x3fff) && !(await rest())) return false;
      p.space();
      const c = src[p.at];
      if (c === undefined) break;
      if ((c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2d || c === 0x2e || c === 0x2f || c === 0x28 || c === 0x3c || c === 0x5b) {
        const from = p.at, value = c === 0x2f || c === 0x28 || c === 0x3c || c === 0x5b ? p.value() : number(p);
        if (p.at === from) p.at++;
        if (typeof value === "number") { numbers.push(value); if (numbers.length > 6) numbers.shift(); } else last = value;
        continue;
      }
      if (STOP[c]) { p.at++; continue; }
      const from = p.at;
      while (p.at < src.length && !STOP[src[p.at]]) p.at++;
      const word = p.at - from > 3 ? "" : String.fromCharCode(...src.subarray(from, p.at));
      if (word === "q") { if (stack.length < 4096) stack.push(at); }
      else if (word === "Q") at = stack.pop() ?? at;
      else if (word === "cm") { if (numbers.length === 6) at = times(numbers as unknown as Matrix, at); }
      else if (word === "BI") {
        // A picture written into the page itself: past it, to the end mark that stands alone.
        while (p.at < src.length) { p.space(); if (src[p.at] === 0x49 && src[p.at + 1] === 0x44) { p.at += 3; break; } const was = p.at; p.value(); if (p.at === was) p.at++; }
        for (; p.at < src.length; p.at++) if (src[p.at] === 0x45 && src[p.at + 1] === 0x49 && SPACE.test(String.fromCharCode(src[p.at - 1])) && (p.at + 2 >= src.length || STOP[src[p.at + 2]]) && !src.subarray(p.at + 2, p.at + 12).some((v) => v > 127)) { p.at += 2; break; }
      } else if (word === "Do" || word === "gs") {
        const list = word === "Do" ? things : states, ref = list?.get(nameOf(last) ?? ""), thing = file.get(ref);
        if (word === "gs") { const veil = file.dict(file.dict(thing)?.get("SMask"))?.get("G"), group = file.get(veil); if (group instanceof Stream && !(await form(group, kit, page, at, depth))) return false; }
        else if (thing instanceof Stream) {
          if (nameOf(file.get(thing.dict.get("Subtype"))) === "Form") { if (!(await form(thing, kit, page, at, depth))) return false; }
          else seen(ref, thing.dict, page, at);
        }
      }
      numbers = [];
    }
    return true;
  };

  for (const [i, { dict, from }] of file.pages.entries()) {
    far(i);
    if (!(await rest())) return undefined;
    const has = (key: string) => file.get(dict.get(key) ?? from.get(key)), box = (Array.isArray(has("CropBox")) ? has("CropBox") : has("MediaBox")) as Value[] | null, four = (Array.isArray(box) ? box : [0, 0, 612, 792]).map((n) => numberOf(file.get(n)) ?? 0), unit = numberOf(has("UserUnit")) ?? 1;
    const page: Page = { at: i, area: Math.max(1, Math.abs((four[2] - four[0]) * (four[3] - four[1])) * unit * unit), unit }, kit = file.dict(has("Resources")), contents = file.get(dict.get("Contents"));
    const parts: Uint8Array[] = [];
    for (const one of Array.isArray(contents) ? contents : [contents]) {
      const stream = file.get(one);
      if (!(stream instanceof Stream)) continue;
      const words = await wordsOf(file, stream);
      if (words) parts.push(words, Uint8Array.of(10)); else unsure.add(i);
    }
    const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let to = 0;
    for (const part of parts) { all.set(part, to); to += part.length; }
    if (!(await draw(all, kit, page, PLAIN, 0))) return undefined;
    for (const one of file.array(dict.get("Annots")) ?? []) {
      const note = file.dict(one), looks = file.dict(note?.get("AP")), rect = file.array(note?.get("Rect"))?.map((n) => numberOf(file.get(n)) ?? 0) ?? [];
      for (const look of looks?.values() ?? []) {
        const value = file.get(look), streams = value instanceof Stream ? [value] : isDict(value) ? [...value.values()].map((v) => file.get(v)).filter((v): v is Stream => v instanceof Stream) : [];
        for (const stream of streams) {
          const bbox = file.array(stream.dict.get("BBox"))?.map((n) => numberOf(file.get(n)) ?? 0) ?? [], w = Math.abs(bbox[2] - bbox[0]), h = Math.abs(bbox[3] - bbox[1]);
          // The larger of what the box asks for and its own size, whichever way it is turned.
          const scale = w > 0 && h > 0 && rect.length === 4 ? Math.max(1, Math.abs(rect[2] - rect[0]) / w, Math.abs(rect[3] - rect[1]) / h, Math.abs(rect[2] - rect[0]) / h, Math.abs(rect[3] - rect[1]) / w) : 1;
          if (!(await form(stream, kit, page, [scale, 0, 0, scale, 0, 0], 0))) return undefined;
        }
      }
    }
  }
  return { pictures, unsure };
}

function number(p: Parser): number {
  const { src } = p;
  let sign = 1, n = 0, part = 0;
  for (; p.at < src.length; p.at++) {
    const c = src[p.at];
    if (c >= 0x30 && c <= 0x39) { if (part) { n += (c - 0x30) * part; part /= 10; } else n = n * 10 + c - 0x30; }
    else if (c === 0x2d) sign = -1;
    else if (c === 0x2e && !part) part = 0.1;
    else if (c !== 0x2b) break;
  }
  return sign * n;
}
