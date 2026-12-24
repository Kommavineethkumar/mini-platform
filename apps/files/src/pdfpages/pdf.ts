// Join and split PDFs (Labs): opening a PDF and what has to be known about it first. No imports of the host, so it runs in a test.
import type { PDFArray, PDFDict, PDFDocument, PDFObject, PDFRef, PDFStream } from "pdf-lib";
import type { Facts } from "./model";

export type Lib = typeof import("pdf-lib");
/** Fetched when the first PDF is opened. */
export const lib = (): Promise<Lib> => import("pdf-lib");

/** Something a person can be told as it is. */
export class PageProblem extends Error {}

export interface Box { x: number; y: number; w: number; h: number }
export interface PageShape { /** The part of the page that shows, in points, before it is turned. */ box: Box; /** How the file turns it, clockwise. */ rotate: 0 | 90 | 180 | 270 }
/** One page as the file holds it. What it does not say itself it has from the parts of the file above it. */
export interface Leaf { ref: PDFRef | undefined; dict: PDFDict; get(key: string): PDFObject | undefined }
export interface OpenPdf { kind: "pdf"; doc: PDFDocument; leaves: Leaf[]; shapes: PageShape[]; facts: Facts }

/** Width over height as the page is seen, before any turn made here. */
export const seenSize = ({ box, rotate }: PageShape): { w: number; h: number } => rotate % 180 ? { w: box.h, h: box.w } : { w: box.w, h: box.h };

const has = (bytes: Uint8Array, word: string): boolean => {
  const first = word.charCodeAt(0);
  for (let at = bytes.indexOf(first); at >= 0; at = bytes.indexOf(first, at + 1)) {
    let i = 1;
    while (i < word.length && bytes[at + i] === word.charCodeAt(i)) i++;
    if (i === word.length) return true;
  }
  return false;
};

/** A value that may stand behind a reference, when it is of the wanted kind. Nothing for anything else, also in a damaged file. */
export function dictOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined): PDFDict | undefined {
  const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value;
  return got instanceof l.PDFDict ? got : got instanceof l.PDFStream ? got.dict : undefined;
}
export function arrayOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined): PDFArray | undefined {
  const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value;
  return got instanceof l.PDFArray ? got : undefined;
}
export function streamOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined): PDFStream | undefined {
  const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value;
  return got instanceof l.PDFStream ? got : undefined;
}
export function numbersOf(l: Lib, doc: PDFDocument, value: PDFObject | undefined): number[] {
  return arrayOf(l, doc, value)?.asArray().map((one) => { const got = one instanceof l.PDFRef ? doc.context.lookup(one) : one; return got instanceof l.PDFNumber ? got.asNumber() : Number.NaN; }) ?? [];
}
export const nameOf = (l: Lib, doc: PDFDocument, value: PDFObject | undefined): string | undefined => { const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value; return got instanceof l.PDFName ? got.decodeText() : undefined; };
export const numberOf = (l: Lib, doc: PDFDocument, value: PDFObject | undefined): number | undefined => { const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value; return got instanceof l.PDFNumber ? got.asNumber() : undefined; };

const LETTER: Box = { x: 0, y: 0, w: 612, h: 792 };
function boxOf(numbers: readonly number[]): Box | undefined {
  const [a = Number.NaN, b = Number.NaN, c = Number.NaN, d = Number.NaN] = numbers, w = Math.abs(c - a), h = Math.abs(d - b);
  return w > 0.5 && h > 0.5 && Number.isFinite(w + h) ? { x: Math.min(a, c), y: Math.min(b, d), w, h } : undefined;
}
function shapeOf(l: Lib, doc: PDFDocument, leaf: Leaf): PageShape {
  const own = leaf.get;
  const media = boxOf(numbersOf(l, doc, own("MediaBox"))) ?? LETTER, crop = boxOf(numbersOf(l, doc, own("CropBox")));
  let box = media;
  if (crop) {
    const x = Math.max(media.x, crop.x), y = Math.max(media.y, crop.y), w = Math.min(media.x + media.w, crop.x + crop.w) - x, h = Math.min(media.y + media.h, crop.y + crop.h) - y;
    if (w > 0.5 && h > 0.5) box = { x, y, w, h };
  }
  const angle = numberOf(l, doc, own("Rotate")) ?? 0;
  return { box, rotate: ((((Math.round(angle / 90) * 90) % 360) + 360) % 360) as PageShape["rotate"] };
}

const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
/** Every page in order. Walked here and not by pdf-lib, which leaves out a page that does not say it is one. */
function leavesOf(l: Lib, doc: PDFDocument): { leaves: Leaf[]; gone: number } {
  // A page may stand in the list twice; a part of the list that holds itself would never end.
  const leaves: Leaf[] = [], open = new Set<PDFDict>(), kidsKey = l.PDFName.of("Kids");
  let gone = 0, steps = 0;
  const walk = (value: PDFObject | undefined, above: ReadonlyMap<string, PDFObject>, deep: number) => {
    const dict = dictOf(l, doc, value);
    if (!dict || deep > 64 || open.has(dict) || ++steps > 100_000) { gone++; return; }
    const kids = arrayOf(l, doc, dict.get(kidsKey)), own = new Map(above);
    for (const key of INHERITED) { const got = dict.get(l.PDFName.of(key)); if (got) own.set(key, got); }
    if (kids && nameOf(l, doc, dict.get(l.PDFName.of("Type"))) !== "Page") { open.add(dict); for (const kid of kids.asArray()) walk(kid, own, deep + 1); open.delete(dict); return; }
    leaves.push({ ref: value instanceof l.PDFRef ? value : undefined, dict, get: (key) => dict.get(l.PDFName.of(key)) ?? own.get(key) });
  };
  walk(doc.catalog.get(l.PDFName.of("Pages")), new Map(), 0);
  return { leaves, gone };
}

/** Whether what the page draws is really in the file. */
function drawsSomething(l: Lib, doc: PDFDocument, leaf: Leaf): boolean {
  const value = leaf.dict.get(l.PDFName.of("Contents"));
  // A page with nothing on it is whole.
  if (!value) return true;
  const got = value instanceof l.PDFRef ? doc.context.lookup(value) : value;
  const parts = got instanceof l.PDFArray ? got.asArray() : [value];
  return parts.every((part) => streamOf(l, doc, part));
}

function factsOf(l: Lib, doc: PDFDocument, leaves: readonly Leaf[], gone: number): Facts {
  const root = doc.catalog, at = (dict: PDFDict | undefined, key: string) => dictOf(l, doc, dict?.get(l.PDFName.of(key)));
  const form = at(root, "AcroForm"), fields = arrayOf(l, doc, form?.get(l.PDFName.of("Fields"))), names = at(root, "Names");
  const missing = gone + leaves.filter((leaf) => !drawsSomething(l, doc, leaf)).length;
  let signed = false;
  const look = (field: PDFObject, deep: number, type: string | undefined) => {
    const dict = dictOf(l, doc, field);
    if (!dict || deep > 12 || signed) return;
    const kind = nameOf(l, doc, dict.get(l.PDFName.of("FT"))) ?? type;
    if (kind === "Sig" && at(dict, "V")) { signed = true; return; }
    for (const kid of arrayOf(l, doc, dict.get(l.PDFName.of("Kids")))?.asArray() ?? []) look(kid, deep + 1, kind);
  };
  for (const field of fields?.asArray() ?? []) look(field, 0, undefined);
  return {
    ...(signed ? { signed } : {}), ...(fields?.size() ? { form: true } : {}), ...(form?.has(l.PDFName.of("XFA")) ? { xfa: true } : {}),
    ...(at(at(root, "Outlines"), "First") ? { outline: true } : {}), ...(at(names, "EmbeddedFiles") ? { attached: true } : {}), ...(missing ? { missing } : {}),
  };
}

const PROTECTED = "It is protected with a password, so Files can't take its pages. Ask for a copy without one.";
const DAMAGED = "The file is damaged, or it is not a PDF.";

/** Read the PDF in `bytes`. Throws a `PageProblem` in words when its pages can't be used. */
export async function openPdf(l: Lib, bytes: Uint8Array): Promise<OpenPdf> {
  const locked = has(bytes, "/Encrypt");
  // pdf-lib writes down each object it could not read; what matters of it is said in the sheet.
  let doc: PDFDocument, found: ReturnType<typeof leavesOf>;
  try { doc = await l.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, parseSpeed: l.ParseSpeeds.Medium }); }
  catch { throw new PageProblem(locked ? PROTECTED : DAMAGED); }
  if (doc.isEncrypted) throw new PageProblem(PROTECTED);
  try { found = leavesOf(l, doc); } catch { throw new PageProblem(DAMAGED); }
  const { leaves, gone } = found;
  if (!leaves.length) throw new PageProblem(gone ? DAMAGED : "It has no pages.");
  return { kind: "pdf", doc, leaves, shapes: leaves.map((leaf) => shapeOf(l, doc, leaf)), facts: factsOf(l, doc, leaves, gone) };
}
