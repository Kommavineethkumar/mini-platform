// pdf.js document -> PageInput[] for the reading model, plus the PDF's own outline resolved to page numbers.
import type { PdfDocument, PdfPage, PdfTextContent } from "../pdf";
import { buildModel, type PageInput, type ReadingModel, type TextRun } from "./model";
import type { PdfOutlineNode } from "./queries";

/** Real font names, which are what bold/italic/mono detection reads (the item's own `fontName` is an opaque id like "g_d0_f1"). */
function resolveFontNames(page: PdfPage, tc: PdfTextContent): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of new Set(tc.items.map((i) => i.fontName).filter((n): n is string => !!n))) {
    let name = "";
    try { if (page.commonObjs.has(id)) name = page.commonObjs.get(id).name ?? ""; } catch { /* font not loaded: fall back to the CSS family */ }
    const family = tc.styles?.[id]?.fontFamily ?? "";
    out.set(id, name || (family === "monospace" ? "Mono" : family === "sans-serif" ? "Sans" : id));
  }
  return out;
}

export async function extractPage(doc: PdfDocument, n: number, labels: string[] | null): Promise<PageInput> {
  const page = await doc.getPage(n);
  try {
    const tc = await page.getTextContent();
    const viewport = page.getViewport({ scale: 1 });
    const names = resolveFontNames(page, tc);
    const items: TextRun[] = [];
    for (const it of tc.items) {
      if (typeof it.str !== "string" || !it.transform) continue;
      items.push({ str: it.str, transform: it.transform, width: it.width ?? 0, ...(it.dir ? { dir: it.dir } : {}), ...(it.fontName ? { fontName: names.get(it.fontName) ?? it.fontName } : {}) });
    }
    return { pageNumber: n, label: labels?.[n - 1] || String(n), width: viewport.width, height: viewport.height, items };
  } finally { page.cleanup(); }
}

export interface ExtractOptions { onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean }

/** Read every page's text and build the reading model. Yields to the event loop so the UI stays responsive on long books. */
export async function extractModel(doc: PdfDocument, opts: ExtractOptions = {}): Promise<ReadingModel | null> {
  let labels: string[] | null = null;
  try { labels = await doc.getPageLabels(); } catch { /* no labels */ }
  const pages: PageInput[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    if (opts.isCancelled?.()) return null;
    pages.push(await extractPage(doc, n, labels));
    opts.onProgress?.(n, doc.numPages);
    if (n % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  if (opts.isCancelled?.()) return null;
  return buildModel(pages);
}

/** The PDF's bookmarks with destinations resolved to 1-based pages (null when a destination cannot be resolved). */
export async function loadOutline(doc: PdfDocument, limit = 600): Promise<PdfOutlineNode[]> {
  let raw: Awaited<ReturnType<PdfDocument["getOutline"]>> = null;
  try { raw = await doc.getOutline(); } catch { return []; }
  let budget = limit;
  const pageOf = async (dest: string | unknown[] | null): Promise<number | null> => {
    try {
      const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
      const ref = Array.isArray(explicit) ? explicit[0] : null;
      if (ref === null || ref === undefined) return null;
      return typeof ref === "number" ? ref + 1 : (await doc.getPageIndex(ref)) + 1;
    } catch { return null; }
  };
  const walk = async (nodes: NonNullable<typeof raw>): Promise<PdfOutlineNode[]> => {
    const out: PdfOutlineNode[] = [];
    for (const n of nodes) {
      if (budget-- <= 0) break;
      out.push({ title: n.title, page: await pageOf(n.dest), ...(n.items?.length ? { items: await walk(n.items) } : {}) });
    }
    return out;
  };
  return raw ? walk(raw) : [];
}

export async function loadInfo(doc: PdfDocument): Promise<{ title: string; author: string }> {
  try {
    const info = (await doc.getMetadata()).info ?? {};
    return { title: typeof info.Title === "string" ? info.Title.trim() : "", author: typeof info.Author === "string" ? info.Author.trim() : "" };
  } catch { return { title: "", author: "" }; }
}
