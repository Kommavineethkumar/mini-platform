// Copy a table as cells (Labs): reads one page's words from the open PDF, where they stand as the page is meant to be seen, and
// has tables.ts look for tables in them. Each page is read once for each document, and only when something asks for it.
import type { PdfDocument } from "../pdf";
import { extractPage } from "../reading/extract";
import { styleFromFontName } from "../reading/model";
import { tablesOnPage, type FoundTable, type Piece } from "./tables";

export interface PageTable extends FoundTable { id: string; page: number; /** Its place among the page's tables, from 1. */ nth: number }

/** The page's words with the page's own turn applied. Words set at an angle (a watermark, a side note) are left out. */
export async function piecesOf(doc: PdfDocument, n: number): Promise<{ pieces: Piece[]; width: number; height: number }> {
  const [{ items }, page] = await Promise.all([extractPage(doc, n, null), doc.getPage(n)]);
  const view = page.getViewport({ scale: 1 });
  const at = (x: number, y: number) => { const [a, b] = view.convertToViewportRectangle([x, y, x, y]); return { x: a, y: b }; };
  const pieces = items.flatMap((it): Piece[] => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = it.transform, along = Math.hypot(a, b) || 1, h = Math.hypot(c, d);
    if (!it.str.trim() || !(h > 0)) return [];
    const w = it.width > 0 ? it.width : it.str.length * h * 0.5, from = at(e, f), to = at(e + (w * a) / along, f + (w * b) / along);
    if (to.x <= from.x || Math.abs(to.y - from.y) > 0.05 * (to.x - from.x)) return [];
    const { bold, mono } = styleFromFontName(it.fontName);
    return [{ x0: from.x, x1: to.x, y: from.y, h, text: it.str, ...(bold ? { bold } : {}), ...(mono ? { mono } : {}), ...(it.dir === "rtl" ? { rtl: true } : {}) }];
  });
  return { pieces, width: view.width, height: view.height };
}

const read = new WeakMap<PdfDocument, Map<number, Promise<PageTable[]>>>();
export function readTables(doc: PdfDocument, n: number): Promise<PageTable[]> {
  const pages = read.get(doc) ?? new Map<number, Promise<PageTable[]>>();
  read.set(doc, pages);
  const known = pages.get(n);
  if (known) return known;
  const now = piecesOf(doc, n).then(({ pieces, width, height }) => tablesOnPage(pieces, { width, height }).map((t, i) => ({ ...t, id: `${n}:${i + 1}`, page: n, nth: i + 1 })));
  pages.set(n, now);
  now.catch(() => { pages.delete(n); }); // a page that could not be read is tried again when it is next asked for
  return now;
}
