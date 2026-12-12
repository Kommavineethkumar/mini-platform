// Look again (Labs) in the address bar (browse.html#look-again, BRW-01): a suggestion for a page whose kept reading holds changes the
// person has not looked at yet wears "2 changes since Tue", and Enter or a click on it opens the page at the change (the diff
// panel and the changed passages marked in the page, as Look again in place of Reload does). The pure part: the words, and which
// rows may wear a chip. The runtime (the lookup, opening at the change) is src/lookAgainBar.ts; the row is ui/Omnibox.tsx.
//
// The count comes only from what Look again already keeps on this device: one local read per row shown, never a request to the
// site. So it speaks of changes Mini has read but the person has not looked at (a page that loaded with a change chip they left
// unopened, a reload in a background tab), not of changes on the site since the last visit, which nothing here can know.
import { changeLabel, sinceWord } from "./lookAgain";

/** The unseen changes of one page, as a suggestion row shows them. */
export interface BarChange {
  /** When the person last saw the text the changes start from. */
  since: number;
  added: number;
  removed: number;
  /** Paragraphs that changed only in a real figure (a price, a fare). */
  changed: number;
  /** How many of them the person has not seen yet (core/lookAgainSeen.ts); absent = all. */
  unseen?: number;
}

/** Most rows looked up per list: the bar shows six, the band up to eight. */
export const BAR_LOOKUPS = 8;

/** How many changes are not seen yet: paragraphs added, removed and changed together, less those already seen. */
export const barCount = (c: BarChange): number => c.unseen ?? c.added + c.removed + c.changed;

/** The row's chip: "2 changes since Tue", "1 change since 09:41", "3 changes since yesterday". */
export function barChipText(c: BarChange, now: number, locale?: string): string {
  const n = barCount(c);
  return `${n} ${n === 1 ? "change" : "changes"} since ${sinceWord(c.since, now, locale)}`;
}

/** The chip's tooltip: the page chip's whole sentence and what Enter does. */
export function barChipTitle(c: BarChange, now: number, locale?: string): string {
  return `${changeLabel(c, now, locale)}. Enter opens the page at the change.`;
}

/** Where a looked-up row is filed: the profile and the normalised address. */
export const barKey = (url: string, profile?: string): string => `${profile ?? ""}\n${url}`;

/** Rows that stand for a page (not "Search the web") may wear a chip; an open tab's comes from its own change note. */
export const rowMayCarry = (kind: string): boolean => kind === "history" || kind === "bookmark" || kind === "url" || kind === "tab";

/** What the field does with a picked row: open it at the change only on a plain Enter or click on a row with a chip. */
export function opensAtChange(change: BarChange | undefined, mods: { alt?: boolean; meta?: boolean }): boolean {
  return !!change && barCount(change) > 0 && !mods.alt && !mods.meta;
}
