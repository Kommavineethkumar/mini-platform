// Reading one PDF for Find in all PDFs: its words page by page, and nothing else (no fonts, no reading model), so it is much
// quicker than opening it. Where it is opened and closed again is the session's business (`ReaderSession.aside`).
import { PdfPasswordError, pageItemsOf, type PdfDocument, type PdfTextContent } from "../pdf";
import { usableTitle } from "../reading/queries";
import { loadInfo } from "../reading/extract";
import type { ReaderSession } from "../session";
import { pageText } from "./match";
import { DOC_CHARS, type Words } from "./saved";

/** Fewer letters than this in a whole PDF is a scan with a stamp on it (session.ts goes by the same number). */
const MIN_TEXT = 20;

/** How tall the letters of each item are, in the order `pageItemsOf` keeps them. */
const heightsOf = (tc: PdfTextContent): number[] => (Array.isArray(tc.items) ? tc.items : []).filter((it) => it && typeof it === "object" && it.str !== undefined).map((it) => Math.hypot(Number(it.transform?.[2]) || 0, Number(it.transform?.[3]) || 0));

export async function wordsOf(doc: PdfDocument, stale: () => boolean = () => false): Promise<Words> {
  const title = usableTitle((await loadInfo(doc)).title), pages: string[] = [];
  let chars = 0, failed = 0;
  for (let n = 1; n <= doc.numPages && !stale(); n++) {
    if (chars >= DOC_CHARS) return { outcome: "text", title, pages, cut: true };
    let text = "";
    try {
      const page = await doc.getPage(n);
      try { const content = await page.getTextContent(); text = pageText(pageItemsOf(content), heightsOf(content)); } finally { page.cleanup(); }
    } catch { failed++; } // the other pages can still be looked in
    pages.push(text);
    chars += text.length;
    if (n % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  if (failed && failed === doc.numPages) throw new Error("None of its pages could be read.");
  return chars < MIN_TEXT ? { outcome: "none", title, pages: [] } : { outcome: "text", title, pages };
}

/** The words of the workspace PDF at `path`. A PDF with a password is no failure: it is known, and said. */
export async function readWords(session: ReaderSession, path: string): Promise<Words> {
  try { return await session.aside({ path }, wordsOf); }
  catch (e) {
    if (e instanceof PdfPasswordError) return { outcome: "locked", title: "", pages: [] };
    throw e;
  }
}
