// What an app marks as only the person's own (`facts.private`: an Only me event, a bookmark made in a private tab), kept out of what
// the launcher found while somebody else may see the screen (othersLook.ts says when that is). Pure.
import type { CrossHit } from "../../state/crossSearch";

const mayBeSeen = (h: CrossHit): boolean => !h.facts?.private;
/** What a search found, without what only the person may see. */
export const withoutPrivate = <T extends { hits: CrossHit[]; led?: CrossHit[] }>(r: T): T =>
  [...r.hits, ...(r.led ?? [])].every(mayBeSeen) ? r : { ...r, hits: r.hits.filter(mayBeSeen), ...(r.led ? { led: r.led.filter(mayBeSeen) } : {}) };

/** "2 private events stay hidden while you present or share your screen". */
export const hiddenWords = (n: number, one: string): string => `${n} private ${n === 1 ? `${one} stays` : `${one}s stay`} hidden while you present or share your screen`;
