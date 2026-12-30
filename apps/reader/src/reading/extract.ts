// pdf.js document -> PageInput[] for the reading model, plus the PDF's own outline resolved to page numbers.
import { pageOfDest } from "../dest";
import { pageItemsOf, type PageItems, type PdfDocument, type PdfPage, type PdfTextContent } from "../pdf";
import { buildModel, type ModelPage, type PageInput, type ReadingModel, type TextRun } from "./model";
import type { PdfOutlineNode } from "./queries";
import { upright } from "./upright";

/** How long a page waits for fonts pdf.js has not handed over yet once its operator list is in. Fonts normally arrive
 *  within milliseconds (the main thread binds the font face after the worker sends it); this only caps a font that never
 *  comes, which is then remembered, so a document pays it at most once per such font. */
export const FONT_WAIT_MS = 1000;

/** Per document: font ids still unresolved after their page's operator list was loaded. Weak, so it goes with the document. */
const unresolvable = new WeakMap<PdfDocument, Set<string>>();

const hasFont = (page: PdfPage, id: string): boolean => { try { return page.commonObjs.has(id); } catch { return false; } };

/** Resolves once every id is in `commonObjs`, or after `FONT_WAIT_MS`, whichever comes first. */
function waitForFonts(page: PdfPage, ids: string[]): Promise<void> {
  return new Promise<void>((resolve) => {
    let left = ids.length;
    const timer = setTimeout(resolve, FONT_WAIT_MS);
    const one = () => { if (--left === 0) { clearTimeout(timer); resolve(); } };
    for (const id of ids) {
      try { page.commonObjs.get(id, one); } catch { /* cannot wait for this one: the timer ends the wait */ }
    }
  });
}

/**
 * Make the fonts the text uses available in `commonObjs`, so their names do not depend on whether the page was drawn
 * (drawing is the other thing that loads them). Fonts are shared across a document's pages, so only a page that
 * introduces a font loads its operator list; the operator list cache is separate from drawing's, so a draw of the same
 * page is neither cancelled nor restarted.
 */
async function loadFonts(doc: PdfDocument, page: PdfPage, ids: Set<string>): Promise<void> {
  let known = unresolvable.get(doc);
  const missing = [...ids].filter((id) => !hasFont(page, id) && !known?.has(id));
  if (!missing.length) return;
  try { await page.getOperatorList(); } catch { return; } // the CSS family stands in for this page; a later page may load them
  const still = missing.filter((id) => !hasFont(page, id));
  if (still.length) await waitForFonts(page, still);
  for (const id of still) {
    if (hasFont(page, id)) continue;
    if (!known) { known = new Set(); unresolvable.set(doc, known); }
    known.add(id);
  }
}

/** Real font names, which are what bold/italic/mono detection reads (the item's own `fontName` is an opaque id like "g_d0_f1"). */
async function resolveFontNames(doc: PdfDocument, page: PdfPage, tc: PdfTextContent): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = new Set(tc.items.map((i) => i.fontName).filter((n): n is string => !!n));
  if (!ids.size) return out;
  await loadFonts(doc, page, ids);
  for (const id of ids) {
    let name = "";
    try { if (page.commonObjs.has(id)) name = page.commonObjs.get(id).name ?? ""; } catch { /* font not loaded: fall back to the CSS family */ }
    const family = tc.styles?.[id]?.fontFamily ?? "";
    out.set(id, name || (family === "monospace" ? "Mono" : family === "sans-serif" ? "Sans" : id));
  }
  return out;
}

export async function extractPage(doc: PdfDocument, n: number, labels: string[] | null): Promise<PageInput> {
  return (await readPage(doc, n, labels)).input;
}

/** One page read once: its runs where the file has them, the same as a person reads them (what the reading model takes), and as find's items. */
async function readPage(doc: PdfDocument, n: number, labels: string[] | null): Promise<{ input: PageInput; items: PageItems; read: PageInput }> {
  const page = await doc.getPage(n);
  try {
    const tc = await page.getTextContent();
    const pageItems = pageItemsOf(tc);
    const viewport = page.getViewport({ scale: 1 });
    const names = await resolveFontNames(doc, page, tc);
    const items: TextRun[] = [];
    for (const it of tc.items) {
      if (typeof it.str !== "string" || !it.transform) continue;
      items.push({ str: it.str, transform: it.transform, width: it.width ?? 0, ...(it.dir ? { dir: it.dir } : {}), ...(it.fontName ? { fontName: names.get(it.fontName) ?? it.fontName } : {}) });
    }
    const input: PageInput = { pageNumber: n, label: labels?.[n - 1] || String(n), width: viewport.width, height: viewport.height, items };
    return { input, items: pageItems, read: upright(input, (rotation) => page.getViewport({ scale: 1, rotation })) };
  } finally { page.cleanup(); }
}

export interface ExtractOptions {
  onProgress?: (done: number, total: number) => void;
  /** Called with each page's text items as that page is read (pages come in reading order, not 1..n), before its `onProgress`. */
  onItems?: (page: number, items: PageItems) => void;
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
    const read = await readPage(doc, order[i], labels);
    have.set(order[i], read.read);
    opts.onItems?.(order[i], read.items);
    opts.onProgress?.(i + 1, doc.numPages);
    if (preview && i + 1 === PREVIEW_PAGES) opts.onPreview!(previewModel(have, doc.numPages, labels));
    if ((i + 1) % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  if (opts.isCancelled?.()) return null;
  return buildModel(Array.from({ length: doc.numPages }, (_, i) => have.get(i + 1)!));
}

/** The PDF's bookmarks with destinations resolved to 1-based pages (null when a destination cannot be resolved). */
export async function loadOutline(doc: PdfDocument, limit = 600): Promise<PdfOutlineNode[]> {
  const raw = await doc.getOutline();
  let budget = limit;
  const walk = async (nodes: NonNullable<typeof raw>): Promise<PdfOutlineNode[]> => {
    const out: PdfOutlineNode[] = [];
    for (const n of nodes) {
      if (budget-- <= 0) break;
      out.push({ title: n.title, page: await pageOfDest(doc, n.dest), ...(n.items?.length ? { items: await walk(n.items) } : {}) });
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
