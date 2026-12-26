// "Blanks in a form" (Labs): reads one page's fields from the open PDF, each page once for each document and only when the panel
// asks. The page's words are read too, but only where a field has no name of its own. Rules: formFields.ts.
import type { PdfDocument } from "../pdf";
import { nameFromWords, spotsOf, wordsNeeded, type FieldBox, type FieldSpot } from "./formFields";
import { piecesOf } from "./tableReader";

const clamp = (v: number) => Math.min(1, Math.max(0, v));

async function readPage(doc: PdfDocument, n: number): Promise<FieldSpot[]> {
  const page = await doc.getPage(n), view = page.getViewport({ scale: 1 });
  const place = (rect: [number, number, number, number]): FieldBox | null => {
    const [a, b, c, d] = view.convertToViewportRectangle(rect), w = view.width, h = view.height;
    if (!(w > 0) || !(h > 0)) return null;
    const x = clamp(Math.min(a, c) / w), y = clamp(Math.min(b, d) / h);
    return { x, y, w: clamp(Math.max(a, c) / w) - x, h: clamp(Math.max(b, d) / h) - y };
  };
  const spots = spotsOf(await page.getAnnotations(), n, place);
  if (!spots.length || !wordsNeeded(spots)) return spots;
  // A page whose words cannot be read still has its fields.
  try { const { pieces, width, height } = await piecesOf(doc, n); return nameFromWords(spots, pieces, { width, height }); } catch { return spots; }
}

const read = new WeakMap<PdfDocument, Map<number, Promise<FieldSpot[]>>>();
export function readFields(doc: PdfDocument, n: number): Promise<FieldSpot[]> {
  const pages = read.get(doc) ?? new Map<number, Promise<FieldSpot[]>>();
  read.set(doc, pages);
  const known = pages.get(n);
  if (known) return known;
  const now = readPage(doc, n);
  pages.set(n, now);
  now.catch(() => { pages.delete(n); }); // tried again when it is next asked for
  return now;
}

/** Whether the PDF holds an XFA form, which pdf.js is not asked to read: its pages have no fields, or not all of them. */
export async function holdsXfa(doc: PdfDocument): Promise<boolean> {
  try { return (await doc.getMetadata()).info?.IsXFAPresent === true; } catch { return false; }
}
