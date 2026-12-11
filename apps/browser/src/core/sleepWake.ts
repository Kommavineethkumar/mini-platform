// Flow BRW-29, tabs sleep and wake: what the tab strip says about a sleeping tab and what the Browser says when one wakes.
// Pure: pages.ts keeps where the page was scrolled when it went to sleep and calls `wakeNote` once the woken page has loaded.

export interface ScrollAt { x: number; y: number }

/** The strip's words for a sleeping tab (the mark's label and tooltip). */
export const SLEEP_MARK = "Asleep";
export const SLEEP_TITLE = "Asleep: its memory was freed. Click to wake it.";

/** A scroll position worth restoring (the top of the page is where a reload lands anyway). */
export const worthRestoring = (at: ScrollAt | null | undefined): at is ScrollAt =>
  !!at && Number.isFinite(at.x) && Number.isFinite(at.y) && (at.x !== 0 || at.y !== 0);

/**
 * The quiet note when a sleeping tab woke and its page loaded again. With a scroll position kept from before it slept, it says the
 * page is back where it was; without one, only that it woke. Nothing is said for a tab that is not in front any more.
 */
export function wakeNote(o: { scrolled: boolean; inFront: boolean }): string | null {
  if (!o.inFront) return null;
  return o.scrolled ? "Woke up · back where you left it" : "Woke up · the page loaded again";
}
