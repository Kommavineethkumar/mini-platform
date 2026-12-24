// "Cut out a figure" (Labs, `labsCutOut`): the figures of one drawn page. Its words are read once for each document, and the page's
// own picture on screen says where the ink is, so nothing is drawn for it.
import { piecesOf, readTables } from "../labs/tableReader";
import type { PdfDocument } from "../pdf";
import { drawn, undrawn, type Box, type Size } from "./box";
import { guessFigures, inkBox, settle, type Figure, type Guess, type Ink } from "./figures";

interface Read { guesses: Guess[]; size: Size }
const reads = new WeakMap<PdfDocument, Map<number, Promise<Read>>>();
export function readGuesses(doc: PdfDocument, n: number): Promise<Read> {
  const pages = reads.get(doc) ?? new Map<number, Promise<Read>>();
  reads.set(doc, pages);
  const known = pages.get(n);
  if (known) return known;
  const now = Promise.all([piecesOf(doc, n), readTables(doc, n).catch(() => [])]).then(([{ pieces, width: w, height: h }, tables]) => ({ guesses: guessFigures(pieces, { w, h }, tables), size: { w, h } }));
  pages.set(n, now);
  now.catch(() => { pages.delete(n); }); // tried again when it is next asked for
  return now;
}

/** The longest side, in px, of the small copy that is looked at. */
const LOOK = 320;

/** Where the ink is on the page as it is on screen. `turn`: how far the person has turned it. */
export const inkOn = (page: HTMLElement | null, turn: number): Ink => (box) => {
  const from = page?.querySelector("canvas");
  if (!from || !(from.width > 1) || !(from.height > 1)) return undefined;
  const at = drawn(box, turn), w = at.w * from.width, h = at.h * from.height, k = Math.min(1, LOOK / Math.max(w, h));
  try {
    // One px more at the top holds the page's corner, which is the colour of its paper.
    const small = from.ownerDocument.createElement("canvas"), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    small.width = W; small.height = H + 1;
    const ctx = small.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(from, 0, 0, 1, 1, 0, 0, 1, 1);
    ctx.drawImage(from, at.x * from.width, at.y * from.height, w, h, 0, 1, W, H);
    const { data } = ctx.getImageData(0, 0, W, H + 1), found = inkBox(data.subarray(W * 4), W, H, [data[0] ?? 255, data[1] ?? 255, data[2] ?? 255]);
    return found && undrawn({ x: at.x + found.x * at.w, y: at.y + found.y * at.h, w: found.w * at.w, h: found.h * at.h }, turn);
  } catch { return undefined; }
};

export const figuresOn = async (doc: PdfDocument, n: number, page: HTMLElement | null, turn: number): Promise<Figure[]> => {
  const { guesses, size } = await readGuesses(doc, n);
  const ink: (b: Box) => Box | null | undefined = inkOn(page, turn);
  return settle(guesses, n, size, ink);
};
