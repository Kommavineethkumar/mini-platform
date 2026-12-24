// Fill in and sign: what one page asks for, read once from the open PDF: its form fields, and the blanks it only draws.
import type { PdfDocument, PdfPage } from "../pdf";
import { piecesOf } from "../labs/tableReader";
import { blanksOn, labelBeside, type Blank, type Words } from "./blanks";
import { drawnOn, type Matrix, type Operators } from "./drawn";
import { fieldsFrom, type Field } from "./fields";

export interface PageRead {
  page: number; width: number; height: number;
  /** From the page's own space to the page as it is meant to be seen, at one pixel to a point. */
  view: Matrix;
  ref: { num: number; gen: number } | null;
  fields: Field[];
  blanks: Blank[];
}
const NONE: Words[] = [];

export async function readPage(doc: PdfDocument, n: number): Promise<PageRead> {
  const page = await doc.getPage(n) as PdfPage & { ref?: { num: number; gen: number } | null };
  const vp = page.getViewport({ scale: 1 }) as ReturnType<PdfPage["getViewport"]> & { transform: number[] }, view = [...vp.transform] as unknown as Matrix;
  const sheet = { width: vp.width, height: vp.height };
  // Each part may fail on its own: words that cannot be read still leave the fields, and the other way round.
  const [annotations, words, ops] = await Promise.all([
    page.getAnnotations().catch(() => [] as unknown[]),
    piecesOf(doc, n).then((p) => p.pieces as Words[]).catch(() => NONE),
    page.getOperatorList().catch(() => null),
  ]);
  const fields = fieldsFrom(annotations, n, sheet, (r) => vp.convertToViewportRectangle(r));
  let blanks: Blank[] = [];
  try { if (ops) blanks = blanksOn(drawnOn(ops as Operators, view, sheet), words, sheet); } catch { /* a page that cannot be made sense of has no blanks to land on */ }
  const on = (b: Blank, f: Field) => Math.min(b.x + b.w, f.x + f.w) - Math.max(b.x, f.x) > 2 && Math.min(b.y + b.h, f.y + f.h) - Math.max(b.y, f.y) > 2;
  for (const f of fields) if (!f.label) f.label = labelBeside(f, words, f.kind === "tick" || f.kind === "radio" ? "square" : "box");
  try { page.cleanup(); } catch { /* still being drawn */ }
  return { page: n, ...sheet, view, ref: page.ref ? { num: page.ref.num, gen: page.ref.gen } : null, fields, blanks: fields.length ? blanks.filter((b) => !fields.some((f) => on(b, f))) : blanks };
}

const read = new WeakMap<PdfDocument, Map<number, Promise<PageRead>>>();
export function pageRead(doc: PdfDocument, n: number): Promise<PageRead> {
  const pages = read.get(doc) ?? new Map<number, Promise<PageRead>>();
  read.set(doc, pages);
  const known = pages.get(n);
  if (known) return known;
  const now = readPage(doc, n);
  pages.set(n, now);
  now.catch(() => { pages.delete(n); });
  return now;
}
