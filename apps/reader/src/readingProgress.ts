// How far through the document the person is, for the thin bar along the top of the reader.

/** The share read, from 0 to 1, with the page now counted as read: page 1 of 1 is 1, page 1 of 4 is 0.25. */
export function readFraction(page: number, pages: number): number {
  if (!Number.isFinite(page) || !Number.isFinite(pages) || pages < 1) return 0;
  return Math.min(1, Math.max(0, page / pages));
}

/** The same share as a whole percent, for words: "40%". */
export const readPercent = (page: number, pages: number) => `${Math.round(readFraction(page, pages) * 100)}%`;
