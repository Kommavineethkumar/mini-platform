// Reads a PDF's form through the pdf.js document that is already open: its boxes, in the file's order, and what to call them.
import type { PdfDocument, PdfPage } from "../pdf";
import { fieldsOf, spokenName, type Field, type PageBoxes, type PageWords, type Turn, turnOf } from "./model";

/** A PDF with at most this many pages is looked through whole; in a longer one only the pages the form names. */
const WHOLE = 300;

type FormDoc = PdfDocument & { getFieldObjects?(): Promise<Record<string, { page?: unknown }[]> | null> };
export interface FormRead {
  fields: Field[];
  /** Each page's own turn, for the pages with boxes. */
  turns: Map<number, Turn>;
  /** The form has a second, Adobe-only copy of itself, which the filled copy leaves out. */
  adobe: boolean;
}
export type NotFillable = { why: string };

export const WHY = {
  protected: "This PDF is protected, so Reader can't write a filled copy of it. Ask whoever sent it for one without protection.",
  xfa: "This form only works in Adobe Acrobat (it is an XFA form), so it can't be filled in here. Open it in Acrobat, or ask whoever sent it for an ordinary PDF.",
};

const wordsOf = async (page: PdfPage): Promise<PageWords[]> => {
  try {
    return (await page.getTextContent()).items.flatMap((i) => {
      const t = i.transform;
      if (typeof i.str !== "string" || !i.str.trim() || !t || t.length < 6 || Math.abs(t[1] ?? 0) > 0.01) return [];
      return [{ text: i.str, x: t[4] ?? 0, y: t[5] ?? 0, w: i.width ?? 0, h: Math.abs(t[3] ?? 0) || 10 }];
    });
  } catch { return []; }
};
/** A box the file names in words needs none of the page's. */
const nameless = (a: unknown): boolean => {
  const x = a as { subtype?: unknown; alternativeText?: unknown; fieldName?: unknown; radioButton?: unknown } | null;
  return x?.subtype === "Widget" && (x.radioButton === true || !x.alternativeText || !spokenName(String(x.fieldName ?? "")));
};

export async function readForm(doc: PdfDocument, live: () => boolean, progress?: (done: number, of: number) => void): Promise<FormRead | NotFillable | null> {
  const info: Record<string, unknown> = (await doc.getMetadata().catch(() => null))?.info ?? {};
  if (info.EncryptFilterName) return { why: WHY.protected };
  const pages = new Set<number>();
  const named = await (doc as FormDoc).getFieldObjects?.().catch(() => null);
  for (const list of Object.values(named ?? {})) for (const o of list) if (Number.isSafeInteger(o.page) && (o.page as number) >= 0) pages.add((o.page as number) + 1);
  if (doc.numPages <= WHOLE) for (let n = 1; n <= doc.numPages; n++) pages.add(n);
  const boxes: PageBoxes[] = [], turns = new Map<number, Turn>(), all = [...pages].filter((n) => n <= doc.numPages).sort((a, b) => a - b);
  for (const [i, n] of all.entries()) {
    if (!live()) return null;
    progress?.(i, all.length);
    try {
      const page = await doc.getPage(n), annotations: unknown[] = await page.getAnnotations();
      if (!annotations.some((a) => (a as { subtype?: unknown } | null)?.subtype === "Widget")) continue;
      turns.set(n, turnOf(page.rotate));
      boxes.push({ page: n, annotations, words: annotations.some(nameless) ? await wordsOf(page) : [] });
    } catch (e) { console.warn(`reader: the boxes of page ${n} could not be read`, e); }
  }
  if (!live()) return null;
  const fields = fieldsOf(boxes), adobe = info.IsXFAPresent === true;
  return adobe && !fields.length ? { why: WHY.xfa } : { fields, turns, adobe };
}
