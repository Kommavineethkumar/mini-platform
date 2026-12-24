// Writes the filled copy with pdf-lib, which is fetched the first time a PDF is filled in. The file that is open is only read. Real
// fields get their value and a drawing of it, so other apps show it and can still change it; or, "so nobody changes it", the
// drawings become part of the page and the fields go. What a person put on a page is drawn into the page. Words the PDF's built-in
// letters cannot show are drawn as a picture (picture.ts), with the words themselves kept beside it.
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFOperator, PDFOperatorNames, PDFRef, PDFStream, PDFString, StandardFonts,
  LineCapStyle, beginText, clip, concatTransformationMatrix, drawObject, endMarkedContent, endPath, endText, fill, lineTo, moveTo, popGraphicsState,
  pushGraphicsState, rectangle, setCharacterSpacing, setDashPattern, setFillingRgbColor, setFontAndSize, setLineCap, setLineJoin, LineJoinStyle, setLineWidth, setStrokingRgbColor,
  setTextMatrix, showText, stroke, type PDFFont, type PDFImage, type PDFObject, type PDFPage,
} from "pdf-lib";
import { DROP, LINE, PAD, STROKES, STROKE_WIDTH, alongTurn, fit, type Measure } from "./layout";
import { labelOf, letters, type Field, type FieldValue, type Item, type MarkShape, type TabOrder, type Turn, type Widget, type WordsItem } from "./model";

/** Lines of words drawn as a picture. In points: its `width`, `up` and `down` from the first line's foot, and `edge`, the room left of the words. */
export interface WordsPicture { png: Uint8Array; width: number; up: number; down: number; edge: number }
export type Draw = (lines: string[], size: number, color: string) => Promise<WordsPicture>;

/** Why a PDF cannot be written. The text is for the person. */
export class FillError extends Error { override name = "FillError"; }
const PROTECTED = "This PDF is protected, so Reader can't write a filled copy of it. Ask whoever sent it for one without protection.";
const ODD = "Reader can't write into this PDF. It may be damaged or made in an unusual way.";

export interface Looked {
  /** The order each page (from 1) asks its boxes to be gone through in. */
  order: Map<number, TabOrder>;
  /** The mark each tick box asks for, by the box's id. */
  shapes: Map<string, MarkShape>;
  /** What the form calls a box whose name is kept with the whole choice, by the box's id. */
  names: Map<string, string>;
  /** Somebody has signed this PDF already. */
  signed: boolean;
}

const N = PDFName.of;
const SHAPES: Record<string, MarkShape> = { "4": "tick", "3": "tick", "8": "cross", "5": "cross", "6": "cross", l: "dot", n: "square", u: "diamond", H: "star" };

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    doc.getPageCount();
    return doc;
  } catch (e) {
    if (/encrypt/i.test(String((e as Error)?.message))) throw new FillError(PROTECTED);
    console.warn("reader: this PDF could not be read for filling in", e);
    throw new FillError(ODD);
  }
}
const dictOf = (doc: PDFDocument, o: PDFObject | undefined): PDFDict | undefined => { const v = o && doc.context.lookup(o); return v instanceof PDFDict ? v : undefined; };
const nameText = (o: PDFObject | undefined): string => (o instanceof PDFName ? o.decodeText() : "");
/** An entry of a field, which its parents may hold for it. */
function inherited(doc: PDFDocument, dict: PDFDict, key: string): PDFObject | undefined {
  for (let d: PDFDict | undefined = dict, i = 0; d && i < 32; d = dictOf(doc, d.get(N("Parent"))), i++) { const v = d.lookup(N(key)); if (v) return v; }
  return undefined;
}
function* annotations(doc: PDFDocument, page: PDFPage): Generator<{ at: number; ref: PDFObject; dict: PDFDict; list: PDFArray }> {
  const list = page.node.lookup(N("Annots"));
  if (!(list instanceof PDFArray)) return;
  for (let at = 0; at < list.size(); at++) { const ref = list.get(at), dict = dictOf(doc, ref); if (dict) yield { at, ref, dict, list }; }
}
const isWidget = (d: PDFDict) => nameText(d.lookup(N("Subtype"))) === "Widget";
const idOf = (ref: PDFObject): string => (ref instanceof PDFRef ? `${ref.objectNumber}R${ref.generationNumber || ""}` : "");

/** Reads the PDF as the saving will, before anybody types into it, so that one that cannot be written says so at the start. */
export async function lookInto(bytes: Uint8Array): Promise<Looked> {
  const doc = await load(bytes), out: Looked = { order: new Map(), shapes: new Map(), names: new Map(), signed: false };
  doc.getPages().forEach((page, i) => {
    const tabs = nameText(page.node.lookup(N("Tabs")));
    if (tabs === "R" || tabs === "C") out.order.set(i + 1, tabs);
    for (const { ref, dict } of annotations(doc, page)) {
      if (!isWidget(dict)) continue;
      const type = nameText(inherited(doc, dict, "FT"));
      if (type === "Sig" && inherited(doc, dict, "V")) out.signed = true;
      if (type !== "Btn") continue;
      const tip = dict.has(N("TU")) ? undefined : inherited(doc, dict, "TU");
      if (tip instanceof PDFString || tip instanceof PDFHexString) out.names.set(idOf(ref), tip.decodeText().trim().slice(0, 90));
      const ca = dictOf(doc, dict.get(N("MK")))?.lookup(N("CA"));
      const shape = ca instanceof PDFString || ca instanceof PDFHexString ? SHAPES[ca.decodeText()] : undefined;
      if (shape) out.shapes.set(idOf(ref), shape);
    }
  });
  return out;
}

export interface WriteInput {
  bytes: Uint8Array;
  fields: readonly Field[];
  /** What each field holds now. */
  value(f: Field): FieldValue;
  /** The person changed it here. */
  changed(f: Field): boolean;
  items: readonly Item[];
  /** Answers become part of the page. */
  flatten: boolean;
  draw: Draw;
}

const rgbOf = (css: string): [number, number, number] => { const c = (css.match(/\d+/g) ?? []).slice(0, 3).map((n) => Math.min(255, Number(n)) / 255); return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]; };

class Writer {
  constructor(readonly doc: PDFDocument, readonly font: PDFFont, readonly draw: Draw) {}
  private known = new Map<string, boolean>();
  /** The built-in letters have every one of these. */
  shows(text: string): boolean {
    let ok = this.known.get(text);
    if (ok === undefined) { try { this.font.encodeText(text); ok = true; } catch { ok = false; } this.known.set(text, ok); }
    return ok;
  }
  /** Letter by letter, as they are drawn: without the closer pairs pdf-lib's own measure counts in. */
  measure: Measure = (text) => { let w = 0; for (const c of text) w += this.widthOf(c); return w; };
  private widths = new Map<string, number>();
  private widthOf(c: string): number {
    let w = this.widths.get(c);
    if (w === undefined) { try { w = this.font.widthOfTextAtSize(c, 1); } catch { w = 1; } this.widths.set(c, w); }
    return w;
  }
  async picture(lines: string[], size: number, color: string): Promise<{ image: PDFImage; at: WordsPicture }> {
    const at = await this.draw(lines, size, color);
    return { image: await this.doc.embedPng(at.png), at };
  }
}

/** The words themselves, for copying and reading aloud, around a picture of them. */
const spoken = (text: string) => PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [N("Span"), `<</ActualText ${PDFHexString.fromText(text).toString()}>>`]);
const colorOps = (css: string) => { const [r, g, b] = rgbOf(css); return [setFillingRgbColor(r, g, b), setStrokingRgbColor(r, g, b)]; };

// ---- the drawing of a field's value ------------------------------------------------------------------------------------------------

type Ops = PDFOperator[];
interface Look { ops: Ops; fonts: boolean; images: PDFImage[] }

/** The box's own ground and frame, as the form describes them. */
function frame(w: Writer, dict: PDFDict, bw: number, width: number, height: number): Ops {
  const mk = dictOf(w.doc, dict.get(N("MK"))), ops: Ops = [];
  const color = (key: string, of: (r: number, g: number, b: number) => PDFOperator): PDFOperator | null => {
    const a = mk?.lookup(N(key));
    const c = a instanceof PDFArray ? a.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : [];
    if (c.length === 1) return of(c[0]!, c[0]!, c[0]!);
    if (c.length === 3) return of(c[0]!, c[1]!, c[2]!);
    if (c.length === 4) { const k = 1 - c[3]!; return of((1 - c[0]!) * k, (1 - c[1]!) * k, (1 - c[2]!) * k); }
    return null;
  };
  const ground = color("BG", setFillingRgbColor), edge = color("BC", setStrokingRgbColor);
  if (ground) ops.push(ground, rectangle(0, 0, width, height), fill());
  if (edge && bw > 0) {
    const bs = dictOf(w.doc, dict.get(N("BS"))), style = nameText(bs?.lookup(N("S")));
    ops.push(edge, setLineWidth(bw));
    if (style === "D") ops.push(setDashPattern([3], 0));
    if (style === "U") ops.push(moveTo(0, bw / 2), lineTo(width, bw / 2), stroke());
    else ops.push(rectangle(bw / 2, bw / 2, width - bw, height - bw), stroke());
  }
  return ops;
}

const startOf = (align: 0 | 1 | 2, room: number, wide: number): number => (align === 0 ? 0 : align === 1 ? (room - wide) / 2 : room - wide);

/** Lines of words in a box; `first` is where the first one stands, from the foot of the box. */
async function words(w: Writer, wd: Widget, lines: string[], size: number, first: number, room: number): Promise<Look> {
  const ops: Ops = [...colorOps(wd.color)], left = wd.border + PAD, inside = room - 2 * left;
  if (lines.every((l) => w.shows(l))) {
    ops.push(beginText(), setFontAndSize("Helv", size));
    lines.forEach((l, i) => { if (l) ops.push(setTextMatrix(1, 0, 0, 1, left + startOf(wd.align, inside, w.measure(l) * size), first - i * LINE * size), showText(w.font.encodeText(l))); });
    return { ops: [...ops, endText()], fonts: true, images: [] };
  }
  const images: PDFImage[] = [];
  for (const [i, l] of lines.entries()) {
    if (!l) continue;
    const { image, at } = await w.picture([l], size, wd.color);
    // A picture's letters can be wider than the ones the size was found with.
    const wide = at.width - 2 * at.edge, k = Math.min(1, inside / wide), y = first - i * LINE * size;
    ops.push(pushGraphicsState(), spoken(l), concatTransformationMatrix(at.width * k, 0, 0, (at.up + at.down) * k, left + startOf(wd.align, inside, wide * k) - at.edge * k, y - at.down * k), drawObject(`Im${images.length}`), endMarkedContent(), popGraphicsState());
    images.push(image);
  }
  return { ops, fonts: false, images };
}

async function comb(w: Writer, f: Field, wd: Widget, text: string, width: number, height: number): Promise<Look> {
  const cell = width / f.max, cells = letters(text).slice(0, f.max);
  const size = Math.max(4, Math.min(wd.size || 12, height * 0.72, cell * 1.1)), y = height / 2 - DROP * size;
  const ops: Ops = [...colorOps(wd.color)], images: PDFImage[] = [];
  for (const [i, c] of cells.entries()) {
    if (!c.trim()) continue;
    const mid = (i + 0.5) * cell;
    if (w.shows(c)) { ops.push(beginText(), setFontAndSize("Helv", size), setTextMatrix(1, 0, 0, 1, mid - (w.measure(c) * size) / 2, y), showText(w.font.encodeText(c)), endText()); continue; }
    const { image, at } = await w.picture([c], size, wd.color);
    ops.push(pushGraphicsState(), spoken(c), concatTransformationMatrix(at.width, 0, 0, at.up + at.down, mid - at.width / 2, y - at.down), drawObject(`Im${images.length}`), endMarkedContent(), popGraphicsState());
    images.push(image);
  }
  return { ops, fonts: true, images };
}

/** What a text or choice field shows. */
async function valueLook(w: Writer, f: Field, wd: Widget, v: FieldValue, width: number, height: number): Promise<Look> {
  if (f.kind === "list") {
    const size = Math.max(4, Math.min(wd.size || 11, 40)), line = LINE * size, rows = Math.max(1, Math.floor((height - 2 * wd.border) / line + 0.25));
    const picked = f.options.map((o, i) => ({ o, i })).filter(({ o }) => (Array.isArray(v) ? v : [v]).includes(o.value));
    // The list opens where its first picked row shows.
    const top = Math.max(0, Math.min((picked[0]?.i ?? 0), f.options.length - rows)), shown = f.options.slice(top, top + rows);
    const ops: Ops = [setFillingRgbColor(0.6, 0.76, 0.93)];
    for (const { i } of picked) if (i >= top && i < top + rows) ops.push(rectangle(wd.border, height - wd.border - (i - top + 1) * line, width - 2 * wd.border, line), fill());
    const rest = await words(w, wd, shown.map((o) => o.label), size, height - wd.border - line / 2 - DROP * size, width);
    return { ...rest, ops: [...ops, ...rest.ops] };
  }
  const text = f.kind === "select" ? labelOf(f, String(v)) : String(v);
  if (f.comb) return comb(w, f, wd, text, width, height);
  const at = fit(text, { w: width, h: height, border: wd.border, want: wd.size, multi: f.multi }, w.measure);
  return words(w, wd, at.lines, at.size, f.multi ? height - wd.border - PAD - (LINE / 2 + DROP) * at.size : height / 2 - DROP * at.size, width);
}

/** A tick, cross or dot of a box that brings no drawing of its own. */
function markOps(shape: MarkShape, width: number, height: number, color: string): Ops {
  const s = Math.min(width, height) * 0.8, x = width / 2, y = height / 2;
  if (shape === "tick" || shape === "cross") return strokeOps(shape, s, (a, b) => [x + a * s, y - b * s], color);
  const r = s * 0.32, k = r * 0.5523;
  const at = (a: number, b: number): PDFOperator => lineTo(x + a, y + b);
  const round = PDFOperatorNames.AppendBezierCurve, curve = (...n: number[]) => PDFOperator.of(round, n.map((v) => PDFNumber.of(v)));
  const path: Ops = shape === "dot"
    ? [moveTo(x + r, y), curve(x + r, y + k, x + k, y + r, x, y + r), curve(x - k, y + r, x - r, y + k, x - r, y), curve(x - r, y - k, x - k, y - r, x, y - r), curve(x + k, y - r, x + r, y - k, x + r, y)]
    : shape === "square" ? [rectangle(x - r, y - r, 2 * r, 2 * r)]
      : shape === "diamond" ? [moveTo(x + r, y), at(0, r), at(-r, 0), at(0, -r)]
        : Array.from({ length: 10 }, (_, i) => { const d = i % 2 ? r * 0.5 : r * 1.2, t = Math.PI / 2 + (i * Math.PI) / 5; return (i ? lineTo : moveTo)(x + d * Math.cos(t), y + d * Math.sin(t)); });
  return [pushGraphicsState(), ...colorOps(color), ...path, fill(), popGraphicsState()];
}
const strokeOps = (kind: "tick" | "cross", size: number, at: (x: number, y: number) => [number, number], color: string): Ops => [
  pushGraphicsState(), ...colorOps(color), setLineWidth(STROKE_WIDTH * size), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round),
  ...STROKES[kind].flatMap((line) => [...line.map(([x, y], i) => (i ? lineTo : moveTo)(...at(x, y))), stroke()]), popGraphicsState(),
];

/** Upright words in a box the form turned. */
const turnOps = (turn: Turn, w: number, h: number): Ops => (turn === 90 ? [concatTransformationMatrix(0, 1, -1, 0, w, 0)] : turn === 180 ? [concatTransformationMatrix(-1, 0, 0, -1, w, h)] : turn === 270 ? [concatTransformationMatrix(0, -1, 1, 0, 0, h)] : []);

function form(w: Writer, wd: Widget, look: Look): PDFRef {
  const width = wd.rect[2] - wd.rect[0], height = wd.rect[3] - wd.rect[1], ctx = w.doc.context;
  const XObject = Object.fromEntries(look.images.map((im, i) => [`Im${i}`, im.ref]));
  return ctx.register(ctx.formXObject([pushGraphicsState(), ...turnOps(wd.turn, width, height), ...look.ops, popGraphicsState()], {
    BBox: ctx.obj([0, 0, width, height]), Resources: ctx.obj({ ...(look.fonts ? { Font: { Helv: w.font.ref } } : {}), ...(look.images.length ? { XObject } : {}) }),
  }));
}
const setLook = (doc: PDFDocument, dict: PDFDict, look: PDFObject) => {
  const ap = dictOf(doc, dict.get(N("AP")));
  if (ap) ap.set(N("N"), look); else dict.set(N("AP"), doc.context.obj({ N: look }));
};

/** The dictionary that holds a box's field: its own, or the parent's when the box is only one of several. */
const ownerOf = (doc: PDFDocument, dict: PDFDict): PDFDict => {
  let d = dict;
  for (let i = 0; i < 32 && !d.has(N("T")); i++) { const up = dictOf(doc, d.get(N("Parent"))); if (!up) break; d = up; }
  return d;
};

async function writeField(w: Writer, f: Field, v: FieldValue, find: (wd: Widget) => PDFDict | undefined, changed: boolean) {
  const { doc } = w;
  for (const wd of f.widgets) {
    const dict = find(wd);
    if (!dict) throw new FillError(ODD);
    const owner = ownerOf(doc, dict), had = dictOf(doc, dict.get(N("AP")))?.lookup(N("N"));
    const iw = wd.rect[2] - wd.rect[0], ih = wd.rect[3] - wd.rect[1], side = wd.turn === 90 || wd.turn === 270, width = side ? ih : iw, height = side ? iw : ih;
    if (f.kind === "check" || f.kind === "radio") {
      const on = v === wd.on;
      if (changed) {
        const V = v ? N(String(v)) : N("Off");
        owner.set(N("V"), V);
        if (dict !== owner) dict.delete(N("V"));
        dict.set(N("AS"), on ? V : N("Off"));
      }
      if (!(had instanceof PDFDict) || !had.has(N(wd.on ?? "Yes"))) {
        const shape = wd.shape ?? (f.kind === "radio" ? "dot" : "tick"), ground = frame(w, dict, wd.border, width, height);
        setLook(doc, dict, doc.context.obj({
          [wd.on ?? "Yes"]: form(w, wd, { ops: [...ground, ...markOps(shape, width, height, wd.color)], fonts: false, images: [] }),
          Off: form(w, wd, { ops: ground, fonts: false, images: [] }),
        }));
      }
      continue;
    }
    if (!changed && had) continue;
    if (changed) {
      const text = (s: string) => PDFHexString.fromText(s);
      if (f.kind === "list") {
        const list = Array.isArray(v) ? v : [v];
        owner.set(N("V"), list.length === 1 ? text(list[0]!) : doc.context.obj(list.map(text)));
        const at = f.options.flatMap((o, i) => (list.includes(o.value) ? [i] : []));
        owner.set(N("I"), doc.context.obj(at));
      } else { owner.set(N("V"), text(String(v))); owner.delete(N("I")); }
      owner.delete(N("RV"));
      if (dict !== owner) { dict.delete(N("V")); dict.delete(N("RV")); }
    }
    const look = await valueLook(w, f, wd, v, width, height);
    look.ops = [...frame(w, dict, wd.border, width, height), PDFOperator.of(PDFOperatorNames.BeginMarkedContent, [N("Tx")]), pushGraphicsState(),
      rectangle(wd.border, wd.border, Math.max(0, width - 2 * wd.border), Math.max(0, height - 2 * wd.border)), clip(), endPath(), ...look.ops, popGraphicsState(), endMarkedContent()];
    setLook(doc, dict, form(w, wd, look));
  }
}

// ---- "so nobody changes it" -----------------------------------------------------------------------------------------------------------

const numbers = (o: PDFObject | undefined): number[] => (o instanceof PDFArray ? o.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : []);

/** Draws every box as it looks into its page and takes the fields out. A box to sign in stays, empty, for the person. */
function flatten(doc: PDFDocument) {
  for (const page of doc.getPages()) {
    const gone: number[] = [];
    let list: PDFArray | undefined;
    for (const { at, dict, list: l } of annotations(doc, page)) {
      if (!isWidget(dict) || nameText(inherited(doc, dict, "FT")) === "Sig") continue;
      list = l;
      gone.push(at);
      const flags = dict.lookup(N("F")), bits = flags instanceof PDFNumber ? flags.asNumber() : 0;
      if (bits & 0x22) continue;
      const n = dictOf(doc, dict.get(N("AP")))?.get(N("N")), state = nameText(dict.lookup(N("AS")));
      const direct = n && doc.context.lookup(n);
      const ref = direct instanceof PDFStream ? n : direct instanceof PDFDict ? direct.get(N(state || "Off")) : undefined;
      const look = ref && doc.context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(look instanceof PDFStream)) continue;
      const rect = numbers(dict.lookup(N("Rect"))), bbox = numbers(look.dict.lookup(N("BBox"))), m = numbers(look.dict.lookup(N("Matrix")));
      if (rect.length !== 4 || bbox.length !== 4) continue;
      const [a, b, c, d, e, f] = (m.length === 6 ? m : [1, 0, 0, 1, 0, 0]) as [number, number, number, number, number, number];
      const corners = [[0, 1], [2, 1], [2, 3], [0, 3]].map(([i, j]) => { const x = bbox[i!]!, y = bbox[j!]!; return [a * x + c * y + e, b * x + d * y + f] as const; });
      const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), bw = Math.max(...xs) - x0, bh = Math.max(...ys) - y0;
      if (!bw || !bh) continue;
      const sx = Math.abs(rect[2]! - rect[0]!) / bw, sy = Math.abs(rect[3]! - rect[1]!) / bh;
      look.dict.set(N("Type"), N("XObject"));
      look.dict.set(N("Subtype"), N("Form"));
      const name = page.node.newXObject("Filled", ref);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, Math.min(rect[0]!, rect[2]!) - x0 * sx, Math.min(rect[1]!, rect[3]!) - y0 * sy), drawObject(name), popGraphicsState());
    }
    for (const at of gone.reverse()) list?.remove(at);
  }
  const acro = dictOf(doc, doc.catalog.get(N("AcroForm")));
  if (!acro) return;
  const signs: PDFObject[] = [];
  const keep = (o: PDFObject, depth: number) => {
    const d = dictOf(doc, o);
    if (!d || depth > 32) return;
    if (nameText(inherited(doc, d, "FT")) === "Sig") { signs.push(o); return; }
    const kids = d.lookup(N("Kids"));
    if (kids instanceof PDFArray) for (const k of kids.asArray()) keep(k, depth + 1);
  };
  const top = acro.lookup(N("Fields"));
  if (top instanceof PDFArray) for (const o of top.asArray()) keep(o, 0);
  if (!signs.length) { doc.catalog.delete(N("AcroForm")); return; }
  acro.set(N("Fields"), doc.context.obj(signs));
  for (const k of ["NeedAppearances", "CO"]) acro.delete(N(k));
}

// ---- things put on a page -------------------------------------------------------------------------------------------------------------------

async function placeWords(w: Writer, page: PDFPage, it: WordsItem, color: string) {
  const lines = it.text.replace(/\s+$/u, "").normalize("NFC").split("\n");
  const r = (it.turn * Math.PI) / 180, cos = Math.round(Math.cos(r)), sin = Math.round(Math.sin(r));
  if (lines.every((l) => w.shows(l))) {
    const font = page.node.newFontDictionary("Helv", w.font.ref);
    page.pushOperators(pushGraphicsState(), ...colorOps(color), beginText(), setCharacterSpacing(0), setFontAndSize(font, it.size),
      ...lines.flatMap((l, i) => { if (!l) return []; const p = alongTurn(it, it.turn, 0, i * LINE * it.size); return [setTextMatrix(cos, sin, -sin, cos, p.x, p.y), showText(w.font.encodeText(l))]; }),
      endText(), popGraphicsState());
    return;
  }
  const { image, at } = await w.picture(lines, it.size, color), h = at.up + at.down, p = alongTurn(it, it.turn, -at.edge, at.down);
  const name = page.node.newXObject("Words", image.ref);
  page.pushOperators(pushGraphicsState(), spoken(lines.join("\n")), concatTransformationMatrix(at.width * cos, at.width * sin, -h * sin, h * cos, p.x, p.y), drawObject(name), endMarkedContent(), popGraphicsState());
}

/** What is put on a page is written in near black. */
export const INK = "rgb(17, 17, 17)"; // style-ok: ink in the PDF, not on screen

/** The filled copy's bytes. Throws a `FillError` with words for the person when this PDF cannot be written. */
export async function writeFilled(input: WriteInput): Promise<Uint8Array> {
  const doc = await load(input.bytes), pages = doc.getPages();
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), input.draw);
  // Values are given to boxes by their object number, as pdf.js named them; a box written straight into its page is found by its place.
  const byId = new Map<string, PDFDict>(), loose: { page: number; dict: PDFDict; rect: number[] }[] = [];
  pages.forEach((page, i) => { for (const { ref, dict } of annotations(doc, page)) if (isWidget(dict)) { const id = idOf(ref); if (id) byId.set(id, dict); else loose.push({ page: i + 1, dict, rect: numbers(dict.lookup(N("Rect"))) }); } });
  const find = (wd: Widget) => byId.get(wd.id) ?? loose.find((l) => l.page === wd.page && l.rect.every((n, i) => Math.abs(n - (wd.rect[i] ?? 0)) < 0.5))?.dict;
  const acro = dictOf(doc, doc.catalog.get(N("AcroForm"))), touched = input.fields.some((f) => input.changed(f));
  // The Adobe-only copy of the form would go on showing the old answers.
  if (acro && (touched || input.flatten)) acro.delete(N("XFA"));
  for (const f of input.fields) {
    if (f.kind === "sign") continue;
    const changed = !f.readOnly && input.changed(f), v = input.value(f);
    // An answer the file holds but never drew is drawn too, so the copy shows what the screen did.
    if (changed || v.length > 0) await writeField(w, f, v, find, changed);
  }
  if (input.flatten) flatten(doc);
  for (const it of input.items) {
    const page = pages[it.page - 1];
    if (!page) continue;
    if (it.kind === "words") { if (it.text.trim()) await placeWords(w, page, it, INK); continue; }
    page.pushOperators(...strokeOps(it.kind, it.size, (x, y) => { const p = alongTurn(it, it.turn, x * it.size, y * it.size); return [p.x, p.y]; }, INK));
  }
  let out: Uint8Array;
  try { out = await doc.save({ updateFieldAppearances: false }); } catch (e) { console.warn("reader: the filled copy could not be written", e); throw new FillError(ODD); }
  await reread(out, input, pages.length);
  return out;
}

/** The copy, opened again before it is handed over: as many pages, and every answer in it. */
async function reread(bytes: Uint8Array, input: WriteInput, pages: number) {
  const doc = await load(bytes);
  if (doc.getPageCount() !== pages) throw new FillError(ODD);
  if (input.flatten) return;
  const values = new Map<string, string[]>();
  for (const page of doc.getPages()) for (const { ref, dict } of annotations(doc, page)) {
    if (!isWidget(dict) || !idOf(ref)) continue;
    const v = inherited(doc, dict, "V"), one = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : nameText(o));
    values.set(idOf(ref), v instanceof PDFArray ? v.asArray().map((o) => one(doc.context.lookup(o))) : [one(v)]);
  }
  for (const f of input.fields) {
    if (f.readOnly || f.kind === "sign" || !input.changed(f)) continue;
    const want = input.value(f), list = Array.isArray(want) ? want : [want || (f.kind === "check" || f.kind === "radio" ? "Off" : "")];
    for (const wd of f.widgets) { const got = values.get(wd.id); if (got && got.filter(Boolean).join("\n") !== list.filter(Boolean).join("\n")) throw new FillError("The copy did not come out right, so it was not saved. What you typed is still here."); }
  }
}
