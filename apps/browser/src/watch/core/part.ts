// A watch on one part of a page (docs/design/page-parts.md): what is left of a page when only the picked part counts, and what is a
// change in it. Everything else on the page is as if it were not there: not a change, not searched for words, not sent to a model. Pure.
import { findPart, type PartRef } from "../../core/pagePart";
import { linesOf, type PageTree } from "../../core/pagePartTree";
import type { Diff } from "./rule";
import { cut } from "./page";
import type { Reading } from "./types";

export const samePart = (a: PartRef | undefined, b: PartRef | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The page as only its part, or null when the part is not to be found on it. A part that says nothing now is still the part. */
export function onlyPart(page: Reading, tree: PageTree, ref: PartRef): Reading | null {
  const found = findPart(tree, ref);
  const { shop: _s, ...rest } = page;
  return found.el ? { ...rest, lines: linesOf(tree, found.el), extra: [], data: [], part: true } : null;
}
/** The part says what it said when the person picked it. A page's text may hold a dash or a zero where its script puts the real value. */
export const saysAsPicked = (r: Reading, ref: PartRef): boolean => { const now = plain(r.lines.join(" ")), was = plain(ref.says.replace(/…$/, "")); return !!was && now.startsWith(was); };
const plain = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

const AGO = /\b(?:(?:last\s+)?(?:updated|refreshed|checked|synced)\s*:?\s*)?(?:just now|(?:a few|an?|\d+)\s*(?:s|sec(?:ond)?s?|m|min(?:ute)?s?|h|hrs?|hours?|d|days?)\s+ago)\b/gi;
const STAMP = /\b(?:last\s+)?(?:updated|refreshed|checked|synced|as of)\b\s*(?:at|on|:)?\s*[\d\p{L}\s.,:/+-]{0,40}$/giu;
/** A line without the clock in it: "Updated 3 minutes ago", "as of 14:05". Every other figure counts, for the person pointed at it. */
const quiet = (l: string): string => plain(l.replace(AGO, " ").replace(STAMP, " "));

/**
 * What is different in the part. On a whole page dates, counters and single words are noise; in a part that a person pointed at they are
 * the news: 84.91 that is now 85.02, "Packed" that is now "Sent". Only the page's own clock does not count, and a line that moved.
 */
export function partDiff(before: readonly string[], now: readonly string[]): Diff {
  const left = new Map<string, number>(), count = (lines: readonly string[], n: number) => { for (const l of lines) { const k = quiet(l); left.set(k, (left.get(k) ?? 0) + n); } };
  // Cells of a row drawn below each other are the same row.
  if (quiet(before.join(" ")) === quiet(now.join(" "))) return { added: [], gone: [], worth: false };
  count(before, 1); count(now, -1);
  const some = (lines: readonly string[], sign: 1 | -1) => lines.filter((l) => { const k = quiet(l), n = (left.get(k) ?? 0) * sign; if (!k || n <= 0) return false; left.set(k, (n - 1) * sign); return true; });
  const gone = some(before, 1), added = some(now, -1), line = added[0] ?? gone[0];
  return { added, gone, worth: added.length + gone.length > 0, ...(line ? { quote: cut(line, 200) } : {}) };
}
