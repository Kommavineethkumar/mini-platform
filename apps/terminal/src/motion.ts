// The Terminal's own motion, on the kit's blocks (docs/design/design-system/motion.md): its tabs, its panes and its Sessions list. It
// answers a press and nothing else, so a command that is typed, a title a shell sets and output as it comes move nothing, and no
// pane waits for it: the shell is fitted and takes keys as before, and only the finished picture of it is moved.
import { SETTLE_SM, arrive, personActed, settle, useExit, useListMotion, useStripRoom } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import type { Rect } from "./layout";

/** The widest a tab gets, with the gap beside it (styles.css, `.term .tab`). */
const TAB_ROOM = 244;

/** What the panes of the tab in front were the last time they were laid out. */
export interface Laid { tab: string | null; where: ReadonlyMap<string, Rect> }

/** Pure: what a new arrangement does with the panes on screen. `swap`: another tab, whose panes take the place of the ones before. `came`: panes that a split added. */
export function paneChange(was: Laid, now: Laid): { swap: boolean; came: string[] } {
  if (was.tab !== now.tab) return { swap: was.tab !== null && now.tab !== null, came: [] };
  return { swap: false, came: was.where.size ? [...now.where.keys()].filter((id) => !was.where.has(id)) : [] };
}

/**
 * Play it: another tab's panes fade in where they stand, and a new pane settles in. A pane that only took another size stays still: its
 * shell draws itself anew for it.
 */
export function movePanes(was: Laid, now: Laid, pane: (id: string) => HTMLElement | undefined): void {
  if (!personActed()) return;
  const { swap, came } = paneChange(was, now);
  if (swap) for (const id of now.where.keys()) { const el = pane(id); if (el) arrive(el); }
  for (const id of came) { const el = pane(id); if (el) settle(el, SETTLE_SM); }
}

/** Tabs that open, close or change place, and the buttons after them. `still`: these are other tabs now, those of another project, and none of them opened or closed. */
export function useTabMotion(bar: RefObject<HTMLElement | null>, strip: RefObject<HTMLElement | null>, keys: readonly string[], buttons: number, still = false): void {
  useStripRoom(strip, keys.length, TAB_ROOM, still);
  useListMotion(bar, [...keys, ...Array.from({ length: buttons }, (_, i) => `after:${i}`)], { selector: ".tab-cell, .tab-strip ~ .ib", still });
}

/** A session shown as a chat after a press fades in over its terminal, and leaves a fading picture when the terminal is back: the same session, seen another way. */
export function useChatShown(root: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => { if (root.current && personActed()) arrive(root.current); }, []);
  useExit(root);
}
