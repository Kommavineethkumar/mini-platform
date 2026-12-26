// Cover details in a PDF: the letters of one page of an open PDF, through pdf.js. Each page is read once.
import type { Matrix, Operators } from "../fill/drawn";
import type { PdfDocument, PdfPage } from "../pdf";
import { glyphsOf, SET_FONT, type FontLook } from "./glyphs";
import { wordsOf, type PageWords } from "./page";

type Layers = { isVisible(group: unknown): boolean };
type Doc = PdfDocument & { getOptionalContentConfig?(o?: object): Promise<Layers>; getAttachments?(): Promise<Record<string, unknown> | null> };
/** A font that never arrives must not hold a page up. */
const FONT_WAIT = 4000;

export async function readWords(doc: PdfDocument, n: number): Promise<PageWords> {
  const page = await doc.getPage(n) as PdfPage, vp = page.getViewport({ scale: 1 }) as ReturnType<PdfPage["getViewport"]> & { transform: number[] }, size = { width: vp.width, height: vp.height };
  const [ops, layers] = await Promise.all([page.getOperatorList() as Promise<Operators>, (doc as Doc).getOptionalContentConfig?.().catch(() => null) ?? null]), names = new Set<string>(), fonts = new Map<string, FontLook>();
  for (let i = 0; i < ops.fnArray.length; i++) { const fn = ops.fnArray[i], a = ops.argsArray[i] as unknown[] | null; if (fn === SET_FONT && a) names.add(String(a[0])); else if (fn === 9 && Array.isArray(a?.[0])) for (const one of a[0] as unknown[]) if (Array.isArray(one) && one[0] === "Font" && Array.isArray(one[1])) names.add(String(one[1][0])); }
  await Promise.all([...names].map((name) => new Promise<void>((ok) => {
    const t = setTimeout(ok, FONT_WAIT), had = (f: unknown) => { clearTimeout(t); if (f && typeof f === "object") fonts.set(name, f as FontLook); ok(); };
    try { page.commonObjs.get(name, had as Parameters<PdfPage["commonObjs"]["get"]>[1]); } catch { had(null); }
  })));
  const visible = (group: unknown) => { try { return layers?.isVisible(group) !== false; } catch { return true; } };
  const read = glyphsOf(ops, [...vp.transform] as unknown as Matrix, size, (f) => fonts.get(f), visible);
  return wordsOf(n, size, read);
}

/** The file's own bookmarks, those without a page to go to as well: their words are words too. */
export { loadOutline } from "../reading/extract";
