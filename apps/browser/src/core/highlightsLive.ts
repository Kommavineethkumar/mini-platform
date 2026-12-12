// Gathered highlights on the live page (Labs, `labsGathered`): the pure part. The passages a person marked in Reader are also
// drawn on the page itself by the engine's page layer (CONTRACT § 3.1.1 `marks`), in a closed layer of its own, so the page
// can neither see nor read what was marked. src/highlightsLive.ts sends them; this works out what to send.
import type { HighlightColor, PageHighlights } from "./highlights";

/** Most passages sent to one page (the engine takes 60). */
export const LIVE_MARKS_MAX = 60;
/** Longest passage sent (the engine cuts at 4000 and finds a long one by its first and last words). */
export const LIVE_MARK_CHARS = 4000;

export interface LiveMark { key: string; text: string; color: HighlightColor }

/** One mark per part of each highlight (a part stays inside one block of the article), newest highlight last. */
export function liveMarks(page: PageHighlights | undefined, max = LIVE_MARKS_MAX): LiveMark[] {
  if (!page) return [];
  const out: LiveMark[] = [];
  for (const h of page.items) {
    for (let i = 0; i < h.parts.length && out.length < max; i++) {
      const text = h.parts[i].text.replace(/\s+/g, " ").trim();
      if (text.length >= 2) out.push({ key: `${h.id}:${i}`, text: text.slice(0, LIVE_MARK_CHARS), color: h.color });
    }
  }
  return out;
}

/** The highlight a mark's key belongs to (`<id>:<part>`), or null for anything else. */
export function highlightOfMark(key: string | null | undefined): string | null {
  if (typeof key !== "string") return null;
  const at = key.lastIndexOf(":");
  return at > 0 && /^\d+$/.test(key.slice(at + 1)) ? key.slice(0, at) : null;
}

/** The key of a highlight's first mark, for `focus`. */
export const firstMarkKey = (id: string) => `${id}:0`;
