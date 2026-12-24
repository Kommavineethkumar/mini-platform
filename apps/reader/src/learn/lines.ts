// Where the words being learned stand on a drawn page: the first use of each in the page's own text, as the reading view marks
// it. Pure: the boxes are measured by who draws them (PageLines.tsx).
import type { TermIndex } from "../labs/terms";
import type { PageItems } from "../pdf";
import type { ItemRange } from "../view/find";

export interface WordAt { key: string; ranges: ItemRange[] }
/** As the reading view: past this a page would be all lines. */
const LINES_MAX = 40;

/** The first use on page `page` of each term `wanted` takes, but not the one that defines it, which stands in quotes or brackets there. */
export function wordsOn(items: PageItems, index: TermIndex, page: number, wanted: (key: string) => boolean): WordAt[] {
  const starts: number[] = [];
  let text = "";
  items.strs.forEach((s, i) => { starts.push(text.length); text += s; if (items.eol[i]) text += " "; });
  const out: WordAt[] = [], seen = new Set<string>();
  for (const u of index.uses(text)) {
    const { key, reference, definitions } = u.term;
    if (out.length >= LINES_MAX) break;
    if (reference || seen.has(key) || !wanted(key)) continue;
    if (/[\p{Pi}\p{Ps}"'„]\s?$/u.test(text.slice(Math.max(0, u.start - 2), u.start)) && definitions.some((d) => d.page === page)) continue;
    const ranges: ItemRange[] = [];
    items.strs.forEach((s, i) => {
      const at = starts[i] ?? 0, start = Math.max(u.start, at) - at, end = Math.min(u.end, at + s.length) - at;
      if (end > start) ranges.push({ item: i, start, end });
    });
    seen.add(key);
    if (ranges.length) out.push({ key, ranges });
  }
  return out;
}
