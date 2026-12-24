// An excerpt made in the reading view (Labs, `labsStudy`). The reading view sets the words anew, so where they stand on the PDF's
// own page is found from the words: the page they are on names itself (`.rpage[data-page]`), passageSeek.ts finds them among
// that page's text pieces, and each piece knows where it was drawn. So the card is lit on the drawn page as any other. Words that
// can't be found there (a table's cells, letters set as pictures) are kept without boxes: going to the card looks for them.
import { locatePassage } from "../labs/passage";
import { placeOn } from "../passageSeek";
import { pageItemsOf, type PdfDocument, type PdfTextContent, type PdfViewport } from "../pdf";
import { selectedPages, selectWholeWords } from "../selectionPages";
import { lineBoxes, type Box } from "./model";
import type { ItemRange } from "../view/find";

/** The boxes of `ranges` on the page, as fractions of it, from where the PDF draws each piece of text. A part of a piece is measured by its share of the letters. */
export function rangeBoxes(content: PdfTextContent, view: PdfViewport, ranges: readonly ItemRange[]): Box[] {
  // The same items `pageItemsOf` keeps, in the same order.
  const items = content.items.filter((it) => typeof it === "object" && it !== null && it.str !== undefined);
  const rects = ranges.flatMap(({ item, start, end }) => {
    const it = items[item], n = it?.str?.length ?? 0;
    if (!it?.transform || !n) return [];
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = it.transform, along = Math.hypot(a, b) || 1, high = Math.hypot(c, d) || 1;
    const w = it.width && it.width > 0 ? it.width : n * high * 0.5;
    const rtl = it.dir === "rtl", from = (rtl ? 1 - end / n : start / n) * w, to = (rtl ? 1 - start / n : end / n) * w;
    // From a little under the line the letters stand on to their top, whichever way the text runs.
    const at = (s: number, up: number): [number, number] => [e + (s * a) / along + (up * c) / high, f + (s * b) / along + (up * d) / high];
    const p = [at(from, -0.22 * high), at(to, -0.22 * high), at(from, 0.82 * high), at(to, 0.82 * high)].map(([x, y]) => view.convertToViewportRectangle([x, y, x, y]));
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), left = Math.min(...xs), top = Math.min(...ys);
    return [{ left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }];
  });
  return lineBoxes(rects, { left: 0, top: 0, width: view.width, height: view.height });
}

/** The words selected in the reading view as an excerpt: their page, and their lines on it as the PDF draws it (not turned). */
export async function readingExcerpt(doc: PdfDocument | null, stage: HTMLElement | null): Promise<{ page: number; quote: string; rects: Box[] } | null> {
  selectWholeWords(stage);
  const sel = selectedPages(stage);
  if (!doc || !sel) return null;
  const kept = { page: sel.from, quote: sel.text, rects: [] as Box[] };
  try {
    const page = await doc.getPage(sel.from), content = await page.getTextContent(), items = pageItemsOf(content);
    // A selection over two pages is lit where it starts, as one made on the drawn pages is.
    const part = placeOn(sel.text, sel.from, (n) => (n === sel.from ? items : undefined))?.text ?? (sel.to > sel.from ? startOn(sel.text, items) : sel.text);
    return { ...kept, rects: part ? rangeBoxes(content, page.getViewport({ scale: 1 }), locatePassage(items, { text: part }).text) : [] };
  } catch { return kept; }
}

/** The part of the words, cut at a line, that stands on the first of their pages. */
function startOn(text: string, items: ReturnType<typeof pageItemsOf>): string | null {
  const lines = text.split("\n");
  for (let n = lines.length - 1; n > 0; n--) {
    const part = lines.slice(0, n).join("\n");
    if (placeOn(part, 1, (p) => (p === 1 ? items : undefined))) return part;
  }
  return null;
}
