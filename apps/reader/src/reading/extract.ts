// pdf.js document -> PageInput[] for the reading model, plus the PDF's own outline resolved to page numbers.
import type { PdfDocument, PdfPage, PdfTextContent } from "../pdf";
import { buildModel, type ModelPage, type PageInput, type ReadingModel, type TextRun } from "./model";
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

export interface ExtractOptions {
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
  /** 1-based page the person is on: its neighbourhood is read first. */
  startPage?: number;
  /** Called once with a preview model after the first `PREVIEW_PAGES` pages, so the reading view can show text while the rest of a long book is still being read. */
  onPreview?: (model: ReadingModel) => void;
}

/** Books shorter than this are read so fast that a preview would only flash. */
export const PREVIEW_MIN_PAGES = 24;
/** Pages read before the preview is offered: the page the person is on and the ones just after it. */
export const PREVIEW_PAGES = 10;

/** Page numbers in the order they are read: from `start` forward (that is where reading goes), with the few before it interleaved, then the rest outward. */
export function extractionOrder(total: number, start: number): number[] {
  const s = Math.min(Math.max(1, Math.floor(start) || 1), Math.max(1, total));
  const key = (p: number) => (p >= s ? p - s : (s - p) * 2 - 1);
  return Array.from({ length: total }, (_, i) => i + 1).sort((a, b) => key(a) - key(b));
}

/** A reading model of the pages read so far, padded with empty `pending` pages so `pages[n - 1]` is still page n. */
export function previewModel(have: Map<number, PageInput>, total: number, labels: string[] | null): ReadingModel {
  const built = buildModel([...have.values()].sort((a, b) => a.pageNumber - b.pageNumber));
  const real = new Map(built.pages.map((p) => [p.pageNumber, p]));
  const pages = Array.from({ length: total }, (_, i): ModelPage => real.get(i + 1) ?? { pageNumber: i + 1, label: labels?.[i] || String(i + 1), hasImages: false, blocks: [], text: "", pending: true });
  return { ...built, pages, partial: true };
}

/** Read the pages' text and build the reading model. Nearest pages first, and the event loop is yielded to so the UI stays responsive on long books. */
export async function extractModel(doc: PdfDocument, opts: ExtractOptions = {}): Promise<ReadingModel | null> {
  let labels: string[] | null = null;
  try { labels = await doc.getPageLabels(); } catch { /* no labels */ }
  const have = new Map<number, PageInput>();
  const order = extractionOrder(doc.numPages, opts.startPage ?? 1);
  const preview = !!opts.onPreview && doc.numPages >= PREVIEW_MIN_PAGES;
  for (let i = 0; i < order.length; i++) {
    if (opts.isCancelled?.()) return null;
    have.set(order[i]!, await extractPage(doc, order[i]!, labels));
    opts.onProgress?.(i + 1, doc.numPages);
    if (preview && i + 1 === PREVIEW_PAGES) opts.onPreview!(previewModel(have, doc.numPages, labels));
    if ((i + 1) % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  if (opts.isCancelled?.()) return null;
  return buildModel(Array.from({ length: doc.numPages }, (_, i) => have.get(i + 1)!));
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
