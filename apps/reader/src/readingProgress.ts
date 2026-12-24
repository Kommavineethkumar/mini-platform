// How far through the document the person is, for the thin bar along the top of the reader.

/** The share read, from 0 to 1, with the page now counted as read: page 1 of 1 is 1, page 1 of 4 is 0.25. */
export function readFraction(page: number, pages: number): number {
  if (!Number.isFinite(page) || !Number.isFinite(pages) || pages < 1) return 0;
  return Math.min(1, Math.max(0, page / pages));
}

/** The same share as a whole percent, for words: "40%". */
export const readPercent = (page: number, pages: number) => `${Math.round(readFraction(page, pages) * 100)}%`;

/** The corner line: "40% read · 12 min left". Nothing has been read yet on the first page, and on
 *  the last there is still that page to read, so there only the time is said. */
export function progressLine(page: number, pages: number, left: string): string {
  return [page > 1 && (page < pages || !left) ? `${readPercent(page, pages)} read` : "", left].filter(Boolean).join(" · ");
}

/** Words a minute for the time-left estimate: an everyday reading pace for prose. */
export const WORDS_PER_MINUTE = 230;

/** Words on each page and every page after it: `left[i]` counts pages i + 1 to the end, so `left[page - 1]` is what is
 *  still to read from the page now, that page included. */
export function wordsLeftByPage(pages: { pageNumber: number; text: string }[], total: number): number[] {
  const per = new Array<number>(Math.max(0, total)).fill(0);
  for (const p of pages) if (p.pageNumber >= 1 && p.pageNumber <= total) per[p.pageNumber - 1] = (p.text.match(/\S+/g) ?? []).length;
  for (let i = per.length - 2; i >= 0; i--) per[i] += per[i + 1]!;
  return per;
}

/** "12 min", "Under 1 min", or "" when there are no words to time (a scanned PDF). */
export function readingTime(words: number): string {
  if (!(words > 0)) return "";
  const min = Math.round(words / WORDS_PER_MINUTE);
  if (min < 1) return "Under 1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

/** The same as what is still to read: "12 min left". */
export function timeLeft(words: number): string {
  const time = readingTime(words);
  return time && `${time} left`;
}
