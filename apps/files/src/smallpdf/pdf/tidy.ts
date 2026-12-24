// Make a PDF smaller (Labs): the whole file written again. Everything that can be reached comes along as it is (words, fonts,
// forms, links, bookmarks, tags, files tucked inside); what nothing leads to stays behind, what is there twice is kept once,
// and what is packed badly or not at all is packed well. The pictures are put in last, so trying another size costs nothing.
import { Ink, isDict, name, Name, nameOf, NewRef, numberOf, Ref, Stream, Text, write, type Dict, type Pieces, type Value } from "../../pdfpages/pdf/objects";
import type { PdfFile } from "../../pdfpages/pdf/open";
import { filtersOf, isPicture, withoutLetters } from "./pictures";
import { deflate, unflate } from "./unpack";
import { wordsOf } from "./walk";

/** Notes that programs leave for themselves, and little pictures of the pages that no reader needs. */
const NOT_SEEN = new Set(["PieceInfo", "Thumb"]);
const DEEP = 120;

/** Not one thing but a name for one: two that read the same still differ. */
const JOINED = new Set(["Font", "FontDescriptor", "Encoding", "ExtGState"]);
const typeOf = (file: PdfFile, value: Value): string | undefined => nameOf(file.get((isDict(value) ? value : value instanceof Stream ? value.dict : undefined)?.get("Type")));

function hash(bytes: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) { a = Math.imul(a ^ bytes[i], 0x01000193); b = Math.imul(b ^ bytes[i], 0x85ebca6b); b ^= b >>> 13; }
  return `${bytes.length} ${a >>> 0} ${b >>> 0}`;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const written = (value: Value): Uint8Array => { const ink = new Ink(); write(ink, value); ink.flush(); return ink.pieces.all(); };
const asText = (bytes: Uint8Array): string => { let out = ""; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };

/** What the bytes of the old file go to. */
export interface Weights { all: number; pictures: number; fonts: number; whole: number; tucked: number; drawing: number; /** Reached by nothing. */ left: number; /** Saved over and over, with what it was before still in it. */ older: boolean }
export interface Tidied {
  /** Each picture once, whatever its doubles; `also` are the doubles. */
  pictures: { num: number; stream: Stream; also: number[] }[];
  weights: Weights;
  signed: boolean;
  /** It says it is made for an archive (PDF/A), of which part. */
  archive?: number;
  /** The new file. `pictures` stand in for the ones of that number; `changed` when any of them looks different from before. */
  compose: (pictures: ReadonlyMap<number, Stream>, changed: boolean) => Promise<Pieces>;
}

// ---- a signature that no longer holds ----

/** A signature that is broken warns everybody who opens the copy. It stays to be seen, as a stamp that claims nothing. */
function unsign(file: PdfFile): Map<Value, Value> | undefined {
  const swap = new Map<Value, Value>(), form = file.dict(file.root.get("AcroForm")), gone = new Set<Dict>();
  const look = (value: Value | undefined, kind: string | undefined, depth: number): void => {
    const field = file.dict(value), own = field && (nameOf(file.get(field.get("FT"))) ?? kind);
    if (!field || depth > 24 || gone.has(field)) return;
    const kids = file.array(field.get("Kids")) ?? [];
    if (own !== "Sig" || !file.dict(field.get("V"))) { for (const kid of kids) look(kid, own, depth + 1); return; }
    gone.add(field);
    for (const widget of [field, ...kids.map((kid) => file.dict(kid))]) {
      if (!widget || nameOf(file.get(widget.get("Subtype"))) !== "Widget") continue;
      const stamp: Dict = new Map<string, Value>([["Type", name("Annot")], ["Subtype", name("Stamp")]]);
      for (const key of ["Rect", "AP", "AS", "OC", "P", "StructParent"]) if (widget.has(key)) stamp.set(key, widget.get(key) ?? null);
      stamp.set("F", (numberOf(file.get(widget.get("F"))) ?? 4) | 64);
      swap.set(widget, stamp);
    }
  };
  for (const field of file.array(form?.get("Fields")) ?? []) look(field, undefined, 0);
  const root = file.root, certified = root.has("Perms");
  if (!gone.size && !certified) return undefined;
  if (certified) { const bare = new Map(root); bare.delete("Perms"); swap.set(root, bare); }
  if (form && gone.size) {
    const bare = new Map(form), kept = (list: readonly Value[]) => list.filter((one) => { const field = file.dict(one); return !field || !gone.has(field); });
    bare.delete("SigFlags");
    bare.set("Fields", kept(file.array(form.get("Fields")) ?? []));
    swap.set(form, bare);
    for (const field of gone) { const parent = file.dict(field.get("Parent")); if (parent && !swap.has(parent)) swap.set(parent, new Map([...parent, ["Kids", kept(file.array(parent.get("Kids")) ?? [])]])); }
  }
  return swap;
}

/** The note that makes it an archive's file is taken out: with pictures of less quality it is none any more. */
function notArchived(words: Uint8Array): Uint8Array {
  const text = asText(words).replace(/\s+pdfaid:[A-Za-z]+\s*=\s*(?:"[^"]*"|'[^']*')/g, "").replace(/<pdfaid:([A-Za-z]+)>[^<]*<\/pdfaid:\1>/g, "");
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/**
 * `rest` is awaited every so often and says whether to go on. "loose": the file is damaged, and its pages were found although its own
 * list does not lead to them.
 */
export async function tidy(file: PdfFile, source: Uint8Array, rest: () => Promise<boolean>): Promise<Tidied | "loose" | undefined> {
  const swap = unsign(file) ?? new Map<Value, Value>(), now = (value: Value): Value => { const other = swap.get(value); return other === undefined ? value : other; };
  const alone = (num: number): Value => now(file.object(num));

  // ---- what there is ----
  const list = (start: readonly Value[], join: (num: number) => number): number[] => {
    const order: number[] = [], seen = new Set<number>(), waiting: Value[] = [...start].reverse();
    while (waiting.length) {
      const value = now(waiting.pop() ?? null);
      if (value instanceof Ref) {
        let { num } = value;
        for (let i = 0, next = alone(num); next instanceof Ref && i < 32; i++) { num = next.num; next = alone(num); }
        num = join(num);
        if (seen.has(num)) continue;
        seen.add(num);
        const next = alone(num);
        if (next === null || next instanceof Ref) continue;
        order.push(num); waiting.push(next);
      } else if (Array.isArray(value)) for (let i = value.length - 1; i >= 0; i--) { const one = value[i]; if (typeof one === "object" && one) waiting.push(one); }
      else {
        const dict = value instanceof Stream ? value.dict : isDict(value) ? value : undefined;
        if (dict) for (const [key, one] of [...dict].reverse()) if (!NOT_SEEN.has(key) && typeof one === "object" && one && !(one instanceof Name) && !(one instanceof Text)) waiting.push(one);
      }
    }
    return order;
  };
  const tops = ["Root", "Info"].map((key) => file.trailer.get(key) ?? null), first = list(tops, (num) => num);
  if (!(await rest())) return undefined;
  const reached = new Set(first);
  if (file.pages.some(({ num }) => num === undefined || !reached.has(num))) return "loose";

  // ---- the same thing twice ----
  const looks = new Set<Value>();
  for (const num of first) { const dict = file.dict(alone(num)), look = dict?.has("Rect") ? file.dict(dict.get("AP")) : undefined; if (look) for (const one of look.values()) { looks.add(file.get(one)); for (const each of file.dict(one)?.values() ?? []) looks.add(file.get(each)); } }
  const rep = new Map<number, number>(), join = (num: number): number => { let at = num; for (let i = 0; i < 32; i++) { const next = rep.get(at); if (next === undefined) break; at = next; } return at; };
  const joins = first.filter((num) => {
    const value = alone(num), type = typeOf(file, value);
    // What a form field looks like may be written over in place by a program that fills it in.
    if (value instanceof Stream) return !looks.has(value) && type !== "Metadata" && type !== "EmbeddedFile" && !value.dict.has("StructParents") && !value.dict.has("StructParent");
    if (Array.isArray(value)) return value.length > 0 && value.every((one, i) => typeof one === "number" || one instanceof Name || (i > 0 && value[0] instanceof Name));
    return isDict(value) && JOINED.has(type ?? "");
  });
  const prints = new Map<number, string>(), pointing = (value: Value, to: (num: number) => Value, depth = 0): Value => {
    const at = now(value);
    if (at instanceof Ref) return to(at.num);
    if (depth > DEEP) return null;
    if (Array.isArray(at)) return at.map((one) => pointing(one, to, depth + 1));
    if (at instanceof Stream) return new Stream(pointing(at.dict, to, depth + 1) as Dict, at.bytes);
    if (isDict(at)) { const out: Dict = new Map(); for (const [key, one] of at) if (!NOT_SEEN.has(key)) out.set(key, pointing(one, to, depth + 1)); return out; }
    return at;
  };
  for (let round = 0, more = joins.length > 1; more && round < 6; round++) {
    more = false;
    const known = new Map<string, number>();
    for (const [i, num] of joins.entries()) {
      if (rep.has(num)) continue;
      if (!(i & 63) && !(await rest())) return undefined;
      const value = alone(num), dict = value instanceof Stream ? new Map(value.dict) : value;
      if (isDict(dict)) dict.delete("Length");
      let print = asText(written(pointing(dict, (to) => new NewRef(join(to)))));
      if (value instanceof Stream) { let own = prints.get(num); if (!own) { own = hash(value.bytes); prints.set(num, own); } print += ` ${own}`; }
      const had = known.get(print);
      if (had === undefined) { known.set(print, num); continue; }
      const other = alone(had);
      if (value instanceof Stream && !(other instanceof Stream && same(value.bytes, other.bytes))) continue;
      rep.set(num, had); more = true;
    }
  }

  // ---- numbers of the new file ----
  const order = list(tops, join), ids = new Map(order.map((num, i) => [num, i + 1])), to = (num: number): Value => {
    let at = num;
    for (let i = 0, next = alone(at); next instanceof Ref && i < 32; i++) { at = next.num; next = alone(at); }
    const id = ids.get(join(at));
    return id === undefined ? null : new NewRef(id);
  };
  const weights: Weights = { all: source.length, pictures: 0, fonts: 0, whole: 0, tucked: 0, drawing: 0, left: 0, older: false };
  const pictures: Tidied["pictures"] = [], plain: number[] = [], fixed = new Map<number, Stream>(), fonts = new Set<number>();
  for (const num of first) {
    const dict = file.dict(alone(num));
    for (const key of ["FontFile", "FontFile2", "FontFile3"]) { const font = dict?.get(key); if (font instanceof Ref) { if (!fonts.has(font.num) && !/^[A-Z]{6}\+/.test(nameOf(file.get(dict?.get("FontName"))) ?? "AAAAAA+")) weights.whole++; fonts.add(font.num); } }
    const value = alone(num);
    if (value instanceof Stream) { if (isPicture(value)) weights.pictures += value.bytes.length; else if (fonts.has(num)) weights.fonts += value.bytes.length; else if (typeOf(file, value) === "EmbeddedFile") weights.tucked += value.bytes.length; else weights.drawing += value.bytes.length; }
  }
  const also = new Map<number, number[]>();
  for (const num of first) { const at = join(num); if (at !== num) also.set(at, [...(also.get(at) ?? []), num]); }

  const about = file.root.get("Metadata"), note = about instanceof Ref ? file.get(about) : undefined, said = note instanceof Stream ? await wordsOf(file, note) : undefined, part = said && /pdfaid:part(?:\s*=\s*["']|>)\s*(\d)/.exec(asText(said)), archive = part ? Number(part[1]) : undefined;
  const old = archive === 1;

  // ---- packed well ----
  for (const [i, num] of order.entries()) {
    const value = alone(num);
    if (!(value instanceof Stream)) { plain.push(num); continue; }
    if (!(await rest())) return undefined;
    const packed = await packedWell(file, value, isPicture(value) || typeOf(file, value) === "Metadata");
    if (isPicture(value)) pictures.push({ num, stream: packed, also: also.get(num) ?? [] }); else fixed.set(num, packed);
  }

  // ---- written, but for the pictures ----
  const streamed = (num: number, stream: Stream) => pointing(stream, to) as Stream;
  const head = new Map<number, Stream>();
  for (const [num, stream] of fixed) head.set(num, streamed(num, stream));
  const boxes: { nums: number[]; stream: Stream }[] = [], values = new Map<number, Uint8Array>();
  let loose = 0;
  for (const [i, num] of plain.entries()) { if (!(i & 255) && !(await rest())) return undefined; const bytes = written(pointing(alone(num), to)); values.set(num, bytes); loose += bytes.length; }
  const BOX = 200;
  if (!old) for (let i = 0; i < plain.length; i += BOX) {
    const nums = plain.slice(i, i + BOX), body = new Ink();
    let front = "", at = 0;
    for (const num of nums) { const bytes = values.get(num) ?? new Uint8Array(); front += `${ids.get(num)} ${at} `; at += bytes.length + 1; }
    body.text(front);
    for (const num of nums) { body.bytes(values.get(num) ?? new Uint8Array()); body.text("\n"); }
    body.flush();
    boxes.push({ nums, stream: new Stream(new Map<string, Value>([["Type", name("ObjStm")], ["N", nums.length], ["First", front.length], ["Filter", name("FlateDecode")]]), await deflate(body.pieces.all())) });
    if (!(await rest())) return undefined;
  }
  const unboxed = boxes.reduce((n, box) => n + box.stream.bytes.length, 0), known = weights.pictures + weights.fonts + weights.tucked + weights.drawing + (file.trailer.get("Type") ? unboxed : loose + first.length * 40);
  weights.left = Math.max(0, source.length - known);
  // One made to open quickly over a network has two tables from the start.
  weights.older = file.trailer.has("Prev") && !/\/Linearized/.test(asText(source.subarray(0, 2048)));

  const version = /%PDF-(\d\.\d)/.exec(asText(source.subarray(0, 2048)))?.[1] ?? "1.4", id = file.array(file.trailer.get("ID")), info = file.trailer.get("Info");
  const compose = async (chosen: ReadonlyMap<number, Stream>, changed: boolean): Promise<Pieces> => {
    const ink = new Ink(), total = order.length + 1 + boxes.length + (old ? 0 : 1), kinds = new Uint8Array(total), at = new Float64Array(total), index = new Uint16Array(total);
    ink.text(`%PDF-${!old && Number(version) < 1.5 ? "1.5" : version}\n%`);
    ink.bytes(Uint8Array.of(0xe2, 0xe3, 0xcf, 0xd3)); ink.text("\n");
    const put = (num: number, body: Uint8Array | Stream) => { kinds[num] = 1; at[num] = ink.size; ink.text(`${num} 0 obj\n`); if (body instanceof Stream) write(ink, body); else ink.bytes(body); ink.text("\nendobj\n"); };
    if (old) for (const num of plain) put(ids.get(num) ?? 0, values.get(num) ?? new Uint8Array());
    const gone = changed && archive !== undefined && said && about instanceof Ref ? about.num : undefined;
    for (const [num, stream] of head) put(ids.get(num) ?? 0, num === gone && said ? new Stream(new Map<string, Value>([["Type", name("Metadata")], ["Subtype", name("XML")]]), notArchived(said)) : stream);
    for (const { num, stream } of pictures) put(ids.get(num) ?? 0, streamed(num, chosen.get(num) ?? stream));
    for (const [i, box] of boxes.entries()) { const own = order.length + 1 + i; put(own, box.stream); for (const [k, num] of box.nums.entries()) { const each = ids.get(num) ?? 0; kinds[each] = 2; at[each] = own; index[each] = k; } }
    const trailer: Dict = new Map<string, Value>([["Size", total], ["Root", pointing(file.trailer.get("Root") ?? null, to)]]), table = ink.size;
    if (info !== undefined) trailer.set("Info", pointing(info, to));
    if (id?.[0] instanceof Text) { const mark = hash(Uint8Array.from(`${ink.size} ${source.length}`, (c) => c.charCodeAt(0))).split(" ").slice(1).map((n) => Number(n).toString(16).padStart(8, "0")).join(""); trailer.set("ID", [id[0], new Text(Uint8Array.from(`<${mark}${mark}>`, (c) => c.charCodeAt(0)))]); }
    if (old) {
      ink.text(`xref\n0 ${total}\n0000000000 65535 f \n`);
      for (let num = 1; num < total; num++) ink.text(`${String(at[num]).padStart(10, "0")} 00000 n \n`);
      ink.text("trailer\n");
      write(ink, trailer);
      ink.text("\n");
    } else {
      const own = total - 1, wide = table > 0xffffff ? 4 : 3, row = 1 + wide + 1, rows = new Uint8Array(total * (row + 1));
      kinds[own] = 1; at[own] = table;
      let before = new Uint8Array(row);
      for (let num = 0; num < total; num++) {
        const now = new Uint8Array(row);
        now[0] = kinds[num];
        for (let k = 0; k < wide; k++) now[1 + k] = Math.floor(at[num] / 256 ** (wide - 1 - k));
        now[row - 1] = num ? index[num] : 255;
        rows[num * (row + 1)] = 2;
        for (let k = 0; k < row; k++) rows[num * (row + 1) + 1 + k] = now[k] - before[k];
        before = now;
      }
      const dict: Dict = new Map<string, Value>([["Type", name("XRef")], ...trailer, ["W", [1, wide, 1]], ["Filter", name("FlateDecode")], ["DecodeParms", new Map<string, Value>([["Predictor", 12], ["Columns", row]])]]);
      put(own, new Stream(dict, await deflate(rows)));
    }
    ink.text(`startxref\n${table}\n%%EOF\n`);
    ink.flush();
    return ink.pieces;
  };
  return { pictures, weights, signed: swap.size > 0, ...(archive === undefined ? {} : { archive }), compose };
}

/** The same stream, packed with less. `light`: only what turned its bytes into letters is taken off. */
async function packedWell(file: PdfFile, stream: Stream, light: boolean): Promise<Stream> {
  const { dict } = stream;
  if (dict.has("F") || dict.has("FFilter")) return stream;
  const { bytes, filters } = withoutLetters(file, stream), lettered = filters.length !== filtersOf(file, dict).length, [only, ...more] = filters;
  const as = (to: Uint8Array, left: typeof filters): Stream => {
    const out: Dict = new Map(dict);
    for (const key of ["Filter", "DecodeParms", "Length", "DL"]) out.delete(key);
    if (left.length === 1) out.set("Filter", name(left[0].way)); else if (left.length) out.set("Filter", left.map(({ way }) => name(way)));
    if (left.some(({ parms }) => parms)) out.set("DecodeParms", left.length === 1 ? left[0].parms ?? null : left.map(({ parms }) => parms ?? null));
    return new Stream(out, to);
  };
  const best = lettered ? as(bytes, filters) : stream;
  if (light || bytes.length < 64 || more.length || (only && (only.way !== "FlateDecode" || (numberOf(file.get(only.parms?.get("Predictor"))) ?? 1) > 1))) return best;
  const data = only ? await unflate(bytes, 32 << 20) : bytes;
  if (!data?.length) return best;
  const less = await deflate(data), flate = [{ way: "FlateDecode", parms: undefined }];
  return less.length + 24 < bytes.length * (only ? 0.97 : 1) ? as(less, flate) : best;
}
