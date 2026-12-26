// A yes or a no the way its column writes it: "Yes" and "No", "TRUE" and "FALSE", "x" and nothing. Whoever draws a tick for a cell reads
// it here and writes it here, so a tick never brings a second spelling into the file. Pure, and looked up once for a sheet.
import type { Sheet } from "@mini/tables";
import { once, wordsOf } from "@mini/tables/ask";

const PAIRS: readonly (readonly [yes: string, no: string])[] = [["yes", "no"], ["true", "false"], ["y", "n"], ["1", "0"], ["on", "off"], ["x", ""], ["✓", ""], ["✔", ""]];
const YES = new Set(PAIRS.map(([y]) => y)), NO = new Set(PAIRS.flatMap(([, n]) => (n ? [n] : [])));
export interface Ticks { yes: string; no: string }

/** What a cell says: ticked, not ticked, or null for an empty one. Undefined: words that are neither. */
export const tickOf = (text: string): boolean | null | undefined => { const f = text.trim().toLowerCase(); return !f ? null : YES.has(f) ? true : NO.has(f) ? false : undefined; };
const like = (word: string, as: string): string => (as === as.toLowerCase() ? word : as.length > 1 && as === as.toUpperCase() ? word.toUpperCase() : as.length === 1 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1));

/** The two words a column uses, each as it is most often written there. */
export const ticksOf = (sheet: Sheet, col: number): Ticks => once(sheet, `ticks:${col}`, () => {
  const { folds, labels, counts } = wordsOf(sheet, col), most = (set: ReadonlySet<string>): string => { let best = -1; folds.forEach((f, i) => { if (set.has(f) && counts[i] && (best < 0 || counts[i] > counts[best])) best = i; }); return best < 0 ? "" : labels[best]; };
  const yes = most(YES), no = most(NO);
  if (yes) return { yes, no: no || like(PAIRS.find(([y]) => y === yes.toLowerCase())?.[1] ?? "", yes) };
  return no ? { yes: like(PAIRS.find(([, n]) => n === no.toLowerCase())?.[0] ?? "yes", no), no } : { yes: "Yes", no: "No" };
});
/** What pressing the tick puts into a cell that says `text`. */
export const turned = (sheet: Sheet, col: number, text: string): string => { const t = ticksOf(sheet, col); return tickOf(text) ? t.no : t.yes; };
