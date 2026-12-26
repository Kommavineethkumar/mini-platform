// What becomes of one thing that was said, for every place it may go to. Made once, when it was heard: the box it lands in shows it in
// the style of the place that is picked, and can always go back to the exact words. In memory only, never kept.
import { dictate, PLACES, type Change, type Dictated, type Lexicon, type Place, type Styles } from "@mini/sdk/dictation";
import { DEFAULT_STYLES, NO_WORDS } from "@mini/sdk/dictation";

export interface Made {
  /** The exact words, as the speech model gave them. */
  heard: string;
  /** Names, terms and saved texts, with no style: what a text of many lines gets. */
  plain: Dictated;
  as: Record<Place, Dictated>;
}
export interface HeardWords extends Lexicon { styles: Styles }
export const UNTAUGHT: HeardWords = { ...NO_WORDS, styles: DEFAULT_STYLES };

export function make(heard: string, w: HeardWords, lang: string, now = new Date()): Made {
  const one = (style: Styles[Place]) => dictate(heard, w, { style, lang, now });
  return { heard, plain: one("said"), as: Object.fromEntries(PLACES.map((p) => [p, one(w.styles[p])])) as Record<Place, Dictated> };
}

const isChange = (c: unknown): c is Change => { const x = c as Change | null; return !!x && typeof x.from === "string" && typeof x.to === "string" && (x.kind === "word" || x.kind === "snippet" || x.kind === "style"); };
const dictated = (v: unknown, heard: string): Dictated | null => { const x = v as Dictated | null; return x && typeof x.text === "string" ? { text: x.text, heard, changes: Array.isArray(x.changes) ? x.changes.filter(isChange) : [] } : null; };
/** What came over Voice's own link, checked; null when there is nothing to show or undo. */
export function readMade(v: unknown): Made | null {
  const r = v as { heard?: unknown; plain?: unknown; as?: Record<string, unknown> } | null | undefined;
  if (!r || typeof r.heard !== "string" || !r.heard) return null;
  const plain = dictated(r.plain, r.heard);
  if (!plain) return null;
  return { heard: r.heard, plain, as: Object.fromEntries(PLACES.map((p) => [p, dictated(r.as?.[p], r.heard as string) ?? plain])) as Record<Place, Dictated> };
}
