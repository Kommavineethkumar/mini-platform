// Read aloud (Labs): where the person's selection starts, so reading can start there. Read once, on the press.
import { squashedText } from "../labs/passage";

/** The first words of a selection, and how many times they stand on its page before it. */
export interface Spot { page: number; words: string; before: number }
/** How many letters of a selection are looked for. */
export const PROBE = 40;

const PAGE = ".page[data-page], .rpage[data-page]";

/** Where the person's selection starts: its page, its first words, and how often they stand on the page before it. Null with no selection there. */
export function selectionSpot(stage: HTMLElement | null, selection: Selection | null | undefined = stage?.ownerDocument.getSelection()): Spot | null {
  if (!stage || !selection?.rangeCount || selection.isCollapsed) return null;
  const r = selection.getRangeAt(0), start = r.startContainer;
  const page = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(PAGE), n = Number(page?.dataset.page);
  if (!page || !stage.contains(page) || !(n >= 1)) return null;
  // Only as much of it as is looked for, and only on the page it starts on.
  const own = r.cloneRange();
  if (!page.contains(r.endContainer)) own.setEnd(page, page.childNodes.length);
  const words = own.toString(), probe = squashedText(words).slice(0, PROBE);
  if (probe.length < 2) return null;
  const ahead = r.cloneRange();
  ahead.setStart(page, 0);
  ahead.setEnd(r.startContainer, r.startOffset);
  const all = squashedText(ahead.toString());
  let before = 0;
  for (let k = all.indexOf(probe); k >= 0; k = all.indexOf(probe, k + 1)) before++;
  return { page: n, words: words.slice(0, 400), before };
}
