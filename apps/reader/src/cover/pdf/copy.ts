// Cover details in a PDF: writes the copy, from nothing. A page that has something covered is a picture of itself with the words
// that may stay laid over it, unseen; any other page is written out again with only what it shows. Nothing of the first file comes
// along by itself: no older versions, no document details, comments, form fields, links, attached files, layers or tags. No DOM.
import { deflate } from "../../fill/pdf/flate";
import { digits, Ink, isDict, latin, name, nameOf, NewRef, numberOf, Ref, Stream, Text, textOf, write, type Dict, type Value } from "../../../../files/src/pdfpages/pdf/objects";
import type { PdfFile } from "../../../../files/src/pdfpages/pdf/open";
import { inflate } from "../../../../files/src/pdfpages/pdf/inflate";
import { lettersOf, nothingUsed, pageProgram, programOf, unpacked } from "./content";

export interface Picture { w: number; h: number; bytes: Uint8Array; /** How it is packed: a JPEG, or plain points through a table of colours. */ jpeg: boolean; colours?: Uint8Array }
/** A word of the unseen text: where it starts on its line, its length and size, in points from the page's left and top. */
export interface LayerWord { text: string; x: number; y: number; w: number; size: number; angle: number }
export type Part = { kind: "picture"; w: number; h: number; picture: Picture; words: LayerWord[] } | { kind: "copy"; at: number };
export interface Chapter { title: string; page: number; kids: Chapter[] }

const str = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const dict = (o: Record<string, Value | undefined>): Dict => new Map(Object.entries(o).filter((e): e is [string, Value] => e[1] !== undefined));
const FONT = ["Type", "Subtype", "BaseFont", "FirstChar", "LastChar", "CIDSystemInfo", "DW", "DW2", "W2", "CIDToGIDMap"], LOOK = ["Type", "FontName", "FontFamily", "FontStretch", "FontWeight", "Flags", "FontBBox", "ItalicAngle", "Ascent", "Descent", "Leading", "CapHeight", "XHeight", "StemV", "StemH", "AvgWidth", "MaxWidth", "MissingWidth", "FontFile", "FontFile2", "FontFile3"];
const STATE = new Set(["Type", "LW", "LC", "LJ", "ML", "D", "RI", "OP", "op", "OPM", "FL", "SM", "SA", "BM", "CA", "ca", "AIS", "TK"]);
const PICTURE = new Set(["Type", "Subtype", "Width", "Height", "ColorSpace", "BitsPerComponent", "Decode", "DecodeParms", "Filter", "ImageMask", "Interpolate", "Intent", "Mask", "SMask", "Matte"]);
const NEVER = /^(Catalog|Pages?|Annot|StructTreeRoot|StructElem|EmbeddedFile|Filespec|Metadata|OCG|OCMD)$/;

/** Of a JPEG, only what draws it: not who took it, where, or with what. */
export function plainJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  for (let i = 2; i + 3 < b.length;) {
    if (b[i] !== 0xff) return b;
    const mark = b[i + 1] as number;
    if (mark === 0xff) { i++; continue; }
    if (mark === 0xda) {
      let end = b.length;
      for (let k = b.length - 2; k > i; k--) if (b[k] === 0xff && b[k + 1] === 0xd9) { end = k + 2; break; }
      keep.push(b.subarray(i, end));
      break;
    }
    const size = 2 + (b[i + 2] as number) * 256 + (b[i + 3] as number), icc = mark === 0xe2 && String.fromCharCode(...b.subarray(i + 4, i + 15)) === "ICC_PROFILE";
    if (!(mark === 0xfe || (mark >= 0xe1 && mark <= 0xef && mark !== 0xee && !icc))) keep.push(b.subarray(i, i + size));
    i += size;
  }
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of keep) { out.set(k, at); at += k.length; }
  return out;
}
/** A page that has to be a picture after all. */
export class NotCopied extends Error { at = -1; }

/** The unseen words as steps of a program, with fonts of their own: letters that draw nothing, numbered by the alphabet. */
function layerOf(words: readonly LayerWord[], height: number, add: (v: Value) => NewRef): { steps: string; fonts: Dict } {
  const letters = [...new Set(words.flatMap((w) => [...w.text, " "]))].sort((a, b) => (a.codePointAt(0) ?? 0) - (b.codePointAt(0) ?? 0)), code = new Map(letters.map((c, i) => [c, i])), fonts: Dict = new Map();
  for (let f = 0; f * 254 < letters.length; f++) {
    const some = letters.slice(f * 254, f * 254 + 254), hex = (n: number, wide: number) => n.toString(16).toUpperCase().padStart(wide, "0"), wide = (c: string) => [...Array(c.length).keys()].map((i) => hex(c.charCodeAt(i), 4)).join("");
    let map = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /L def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n";
    for (let i = 0; i < some.length; i += 100) { const row = some.slice(i, i + 100); map += `${row.length} beginbfchar\n${row.map((c, k) => `<${hex(i + k + 1, 2)}> <${wide(c)}>`).join("\n")}\nendbfchar\n`; }
    map += "endcmap\nend\nend";
    fonts.set(`L${f}`, add(dict({ Type: name("Font"), Subtype: name("Type3"), FontBBox: [0, -250, 500, 950], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: dict({ n: add(new Stream(new Map(), str("500 0 d0"))) }), Resources: new Map(),
      Encoding: dict({ Type: name("Encoding"), Differences: [1, ...some.map(() => name("n"))] }), FirstChar: 1, LastChar: some.length, Widths: some.map(() => 500), ToUnicode: add(new Stream(new Map(), str(map))) })));
  }
  let steps = "BT\n3 Tr\n";
  for (const w of words) {
    const all = [...w.text, " "], a = (-w.angle * Math.PI) / 180, cos = Number(Math.cos(a).toFixed(4)), sin = Number(Math.sin(a).toFixed(4)), n = [...w.text].length;
    steps += `${digits(Math.max(1, Math.round((w.w / (n * 0.5 * w.size)) * 100)))} Tz ${cos} ${sin} ${digits(-sin)} ${cos} ${digits(w.x)} ${digits(height - w.y)} Tm`;
    for (let i = 0; i < all.length;) { const f = Math.floor((code.get(all[i] as string) ?? 0) / 254); let row = ""; for (; i < all.length && Math.floor((code.get(all[i] as string) ?? 0) / 254) === f; i++) row += (((code.get(all[i] as string) ?? 0) % 254) + 1).toString(16).padStart(2, "0"); steps += ` /L${f} ${digits(w.size)} Tf <${row}> Tj`; }
    steps += "\n";
  }
  return { steps: `${steps}ET\n`, fonts };
}

export async function writeCopy(parts: readonly Part[], file: PdfFile | null, chapters: readonly Chapter[]): Promise<Uint8Array> {
  const objects: (Value | undefined)[] = [undefined], add = (v: Value): NewRef => { objects.push(v); return new NewRef(objects.length - 1); };
  /** Packed again before it is written; the others are packed already. */
  const loose = new Set<Stream>(), stream = (d: Dict, bytes: Uint8Array): Stream => { const s = new Stream(d, bytes); loose.add(s); return s; };
  const list = add(null);
  // Which letters of each font the copied pages write.
  const used = new Map<number, Set<number>>(), known = new Map<number, NewRef>();
  if (file) for (const p of parts) if (p.kind === "copy") {
    const src = pageProgram(file, file.pages[p.at]?.dict.get("Contents")), uses = nothingUsed();
    if (src) programOf(file, src, resourcesOf(file, p.at), uses, false);
    if (!src || uses.why) throw Object.assign(new NotCopied(uses.why ?? "packed"), { at: p.at });
    for (const [num, codes] of uses.fonts) { const had = used.get(num) ?? new Set<number>(); used.set(num, had); for (const c of codes) had.add(c); }
  }

  const deep = (value: Value | undefined, depth = 0): Value => {
    if (!file || value === undefined || value === null || depth > 60) return null;
    if (value instanceof Ref) {
      const had = known.get(value.num);
      if (had) return had;
      const real = file.object(value.num);
      if (real === null || typeof real === "number" || typeof real === "boolean" || real instanceof Ref) return deep(real, depth + 1);
      const type = nameOf(isDict(real) ? real.get("Type") : real instanceof Stream ? real.dict.get("Type") : undefined);
      if (NEVER.test(type ?? "")) return null;
      const id = add(null);
      known.set(value.num, id);
      objects[id.num] = deep(real, depth + 1);
      return id;
    }
    if (Array.isArray(value)) return value.map((v) => deep(v, depth + 1));
    if (value instanceof Stream) return again(value, (k) => !/^(Length|Metadata|PieceInfo|LastModified|F|FFilter|FDecodeParms|DL|OPI|AF|StructParents?|Filter|DecodeParms)$/.test(k), depth);
    if (isDict(value)) return new Map([...value].filter(([k]) => k !== "Metadata" && k !== "PieceInfo").map(([k, v]) => [k, deep(v, depth + 1)]));
    return value;
  };
  /** A stream opened and packed again, so nothing hangs on behind its end. */
  const again = (s: Stream, keep: (key: string) => boolean, depth: number): Stream => {
    const body = file && unpacked(file, s);
    if (!body || body.picture) throw new NotCopied("packed");
    return stream(new Map([...s.dict].filter(([k]) => keep(k)).map(([k, v]) => [k, deep(v, depth + 1)])), body.bytes);
  };
  const once = (value: Value, make: (v: Value) => Value): Value => {
    if (!(value instanceof Ref)) return make(value);
    const had = known.get(value.num);
    if (had) return had;
    const id = add(null);
    known.set(value.num, id);
    objects[id.num] = make(file?.object(value.num) ?? null);
    return id;
  };
  const picture = (v: Value): Value => {
    if (!file || !(v instanceof Stream)) return null;
    const out: Dict = new Map(), ways = file.get(v.dict.get("Filter")), all = (Array.isArray(ways) ? ways : [ways]).map((w) => nameOf(file.get(w))), only = all.length === 1 ? all[0] : undefined;
    for (const [k, one] of v.dict) if (PICTURE.has(k)) out.set(k, (k === "SMask" || k === "Mask") && file.get(one) instanceof Stream ? once(one, picture) : deep(one));
    if (only === "DCTDecode" || only === "DCT") return new Stream(out, plainJpeg(v.bytes));
    if (only === "CCITTFaxDecode") return new Stream(out, v.bytes);
    if (only === "FlateDecode") { out.delete("Filter"); return stream(out, inflate(v.bytes, 96 << 20)); }
    const body = unpacked(file, v);
    // JPEG 2000 and JBIG2 can carry words of their own that nothing here can read.
    if (!body || body.picture) throw new NotCopied("picture");
    out.delete("Filter"); out.delete("DecodeParms");
    return stream(out, body.bytes);
  };
  const font = (num: number) => (v: Value): Value => {
    if (!file || !isDict(v)) return null;
    const out: Dict = new Map(), codes = used.get(num), letters = lettersOf(file, v), first = numberOf(file.get(v.get("FirstChar"))) ?? 0;
    for (const k of FONT) if (v.has(k)) out.set(k, deep(v.get(k)));
    if (v.has("Widths")) out.set("Widths", (file.array(v.get("Widths")) ?? []).map((w, i) => (!codes || codes.has(first + i) ? file.get(w) : 0)));
    const enc = file.get(v.get("Encoding"));
    if (isDict(enc)) {
      const said: Value[] = [];
      let code = 0;
      for (const one of file.array(enc.get("Differences")) ?? []) { const d = file.get(one); if (typeof d === "number") code = d; else { if (!codes || codes.has(code)) said.push(code, d); code++; } }
      out.set("Encoding", dict({ Type: name("Encoding"), BaseEncoding: enc.has("BaseEncoding") ? file.get(enc.get("BaseEncoding")) : undefined, Differences: said }));
    } else if (nameOf(enc) !== undefined) out.set("Encoding", enc);
    if (v.has("ToUnicode") && letters) {
      const w = letters.wide * 2, hex = (n: number, size: number) => n.toString(16).toUpperCase().padStart(size, "0"), rows = [...letters.map].filter(([c]) => !codes || codes.has(c)).sort((a, b) => a[0] - b[0]);
      let map = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /C def\n/CMapType 2 def\n1 begincodespacerange\n<${"0".repeat(w)}> <${"F".repeat(w)}>\nendcodespacerange\n`;
      for (let i = 0; i < rows.length; i += 100) { const some = rows.slice(i, i + 100); map += `${some.length} beginbfchar\n${some.map(([c, t]) => `<${hex(c, w)}> <${[...Array(t.length).keys()].map((k) => hex(t.charCodeAt(k), 4)).join("")}>`).join("\n")}\nendbfchar\n`; }
      out.set("ToUnicode", add(stream(new Map(), str(`${map}endcmap\nend\nend`))));
    }
    const down = file.dict(file.array(v.get("DescendantFonts"))?.[0]);
    if (down) {
      const kid: Dict = new Map(), wide: Value[] = [];
      for (const k of FONT) if (down.has(k)) kid.set(k, deep(down.get(k)));
      const w = (file.array(down.get("W")) ?? []).map((x) => file.get(x)), put = (c: number, x: Value) => { if (!codes || codes.has(c)) wide.push(c, [x]); };
      for (let i = 0; i < w.length;) {
        const from = numberOf(w[i]) ?? 0, next = w[i + 1];
        if (Array.isArray(next)) { for (const [k, x] of next.entries()) put(from + k, file.get(x)); i += 2; }
        else { const to = Math.min(numberOf(next) ?? from, from + 65535); for (let c = from; c <= to; c++) if (codes?.has(c)) wide.push(c, [w[i + 2] ?? 0]); i += 3; }
      }
      if (wide.length) kid.set("W", wide);
      kid.set("FontDescriptor", look(down.get("FontDescriptor")));
      out.set("DescendantFonts", [add(kid)]);
    }
    if (v.has("FontDescriptor")) out.set("FontDescriptor", look(v.get("FontDescriptor")));
    return out;
  };
  const look = (value: Value | undefined): Value => (value === undefined ? null : once(value, (v) => { const out: Dict = new Map(); if (isDict(v)) for (const k of LOOK) if (v.has(k)) out.set(k, deep(v.get(k))); return out; }));
  const drawing = (v: Value): Value => {
    if (!file || !(v instanceof Stream)) return deep(v);
    const body = unpacked(file, v);
    // One that borrows its page's fonts and pictures without saying which.
    if (!body || body.picture || (!v.dict.has("Resources") && /\/\w/.test(latin(body.bytes)))) throw new NotCopied("packed");
    const { bytes, resources } = programOf(file, body.bytes, v.dict.get("Resources") ?? new Map(), nothingUsed(), true, take), out: Dict = new Map();
    for (const k of ["Type", "Subtype", "BBox", "Matrix", "Group", "PatternType", "PaintType", "TilingType", "XStep", "YStep"]) if (v.dict.has(k)) out.set(k, deep(v.dict.get(k)));
    out.set("Resources", resources);
    return stream(out, bytes);
  };
  const take = (kind: string, value: Value): Value => {
    if (kind === "Font") return once(value, font(value instanceof Ref ? value.num : -1));
    if (kind === "XObject") return once(value, (v) => (file && v instanceof Stream && nameOf(file.get(v.dict.get("Subtype"))) === "Image" ? picture(v) : drawing(v)));
    if (kind === "Pattern") return once(value, drawing);
    if (kind === "ExtGState") return once(value, (v) => {
      const out: Dict = new Map();
      if (isDict(v)) for (const [k, one] of v) { if (STATE.has(k)) out.set(k, deep(one)); else if (k === "SMask" && nameOf(file?.get(one)) === "None") out.set(k, name("None")); else if (k === "SMask" || k === "Font") throw new NotCopied("state"); }
      return out;
    });
    return deep(value);
  };

  const ids: NewRef[] = [];
  for (const p of parts) {
    if (p.kind === "copy") try {
      const page = file?.pages[p.at], src = file && page && pageProgram(file, page.dict.get("Contents"));
      if (!file || !page || !src) throw new NotCopied("packed");
      const { bytes, resources } = programOf(file, src, resourcesOf(file, p.at), nothingUsed(), true, take), has = (k: string) => page.dict.get(k) ?? page.from.get(k);
      const box = (k: string) => { const b = file.array(has(k))?.slice(0, 4).map((n) => numberOf(file.get(n)) ?? 0); return b?.length === 4 ? b : undefined; };
      ids.push(add(dict({ Type: name("Page"), Parent: list, MediaBox: box("CropBox") ?? box("MediaBox") ?? [0, 0, 612, 792], Rotate: numberOf(file.get(has("Rotate"))), Group: page.dict.has("Group") ? deep(page.dict.get("Group")) : undefined, Resources: resources, Contents: add(stream(new Map(), bytes)) })));
      continue;
    } catch (e) { throw e instanceof NotCopied ? Object.assign(e, { at: p.at }) : Object.assign(new NotCopied("damaged"), { at: p.at }); }
    const { picture: pic, w, h, words } = p, space: Value = pic.colours ? [name("Indexed"), name("DeviceRGB"), pic.colours.length / 3 - 1, new Text(str(`<${[...pic.colours].map((c) => c.toString(16).padStart(2, "0")).join("")}>`))] : name("DeviceRGB");
    const shown = dict({ Type: name("XObject"), Subtype: name("Image"), Width: pic.w, Height: pic.h, ColorSpace: space, BitsPerComponent: 8, ...(pic.jpeg ? { Filter: name("DCTDecode") } : {}) });
    const image = add(pic.jpeg ? new Stream(shown, pic.bytes) : stream(shown, pic.bytes)), { steps, fonts } = words.length ? layerOf(words, h, add) : { steps: "", fonts: new Map<string, Value>() };
    ids.push(add(dict({ Type: name("Page"), Parent: list, MediaBox: [0, 0, w, h], Resources: dict({ XObject: dict({ P: image }), Font: fonts.size ? fonts : undefined }), Contents: add(stream(new Map(), str(`q\n${digits(w)} 0 0 ${digits(h)} 0 0 cm\n/P Do\nQ\n${steps}`))) })));
  }
  objects[list.num] = dict({ Type: name("Pages"), Count: ids.length, Kids: ids });
  const root = dict({ Type: name("Catalog"), Pages: list });
  if (chapters.length) {
    const top = add(null), row = (items: readonly Chapter[], parent: NewRef): { First: NewRef; Last: NewRef; Count: number } => {
      const own = items.map(() => add(null));
      items.forEach((c, i) => { objects[(own[i] as NewRef).num] = dict({ Title: textOf(c.title), Parent: parent, Dest: ids[c.page - 1] ? [ids[c.page - 1] as NewRef, name("Fit")] : undefined, Prev: own[i - 1], Next: own[i + 1], ...(c.kids.length ? { ...row(c.kids, own[i] as NewRef), Count: -c.kids.length } : {}) }); });
      return { First: own[0] as NewRef, Last: own[own.length - 1] as NewRef, Count: own.length };
    };
    objects[top.num] = dict({ Type: name("Outlines"), ...row(chapters, top) });
    root.set("Outlines", top);
  }
  const catalog = add(root), ink = new Ink(), starts: number[] = [];
  ink.text("%PDF-1.7\n%"); ink.bytes(Uint8Array.of(0xe2, 0xe3, 0xcf, 0xd3)); ink.text("\n");
  for (let id = 1; id < objects.length; id++) {
    let v = objects[id] ?? null;
    if (v instanceof Stream && loose.has(v)) v = new Stream(new Map([...v.dict, ["Filter", name("FlateDecode")]]), await deflate(v.bytes));
    else if (v instanceof Stream && !v.dict.has("Filter") && v.bytes.length > 200) v = new Stream(new Map([...v.dict, ["Filter", name("FlateDecode")]]), await deflate(v.bytes));
    starts[id] = ink.size;
    ink.text(`${id} 0 obj\n`); write(ink, v); ink.text("\nendobj\n");
  }
  const table = ink.size;
  ink.text(`xref\n0 ${objects.length}\n0000000000 65535 f \n`);
  for (let id = 1; id < objects.length; id++) ink.text(`${String(starts[id]).padStart(10, "0")} 00000 n \n`);
  ink.text("trailer\n"); write(ink, dict({ Size: objects.length, Root: catalog })); ink.text(`\nstartxref\n${table}\n%%EOF\n`);
  ink.flush();
  return ink.pieces.all();
}
export const resourcesOf = (file: PdfFile, at: number): Value | undefined => { const p = file.pages[at]; return p?.dict.get("Resources") ?? p?.from.get("Resources"); };
