// The Terminal's own motion, on the kit's blocks (docs/design/design-system/motion.md): its tabs, its panes and its Sessions list. It
// answers a press and nothing else, so a command that is typed, a title a shell sets and output as it comes move nothing, and no
// pane waits for it: the shell is fitted and takes keys as before, and only the finished picture of it is moved.
import { SETTLE_SM, arrive, motionLevel, personActed, settle, useListMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Rect } from "./layout";

/** A little longer than a tab is on its way (`--dur-settle`). */
const UNDERWAY_MS = 400;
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

/**
 * Tabs that open, close or change place, and the buttons after them. The strip is only as wide as its tabs and cuts off what is outside
 * it, so after a tab closed the ones coming in from the right would be cut on their way: for that moment it reaches further under what follows it.
 * `still`: these are other tabs now, those of another project, and none of them opened or closed.
 */
export function useTabMotion(bar: RefObject<HTMLElement | null>, strip: RefObject<HTMLElement | null>, keys: readonly string[], buttons: number, still = false): void {
  const count = useRef(keys.length);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const closed = count.current - keys.length, el = strip.current;
    count.current = keys.length;
    if (closed <= 0 || still || !el || motionLevel() !== "full" || !personActed()) return;
    // A strip with more tabs than fit keeps its width: its tabs come from under its own edge.
    if (el.scrollWidth <= el.clientWidth + 1) {
      const room = Math.min(closed, 6) * TAB_ROOM;
      el.style.paddingInlineEnd = `${room}px`;
      el.style.marginInlineEnd = `-${room}px`;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      el.style.paddingInlineEnd = el.style.marginInlineEnd = "";
      el.dispatchEvent(new Event("scroll")); // it looks at its edges again
    }, UNDERWAY_MS);
  }, [keys.length]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  useListMotion(bar, [...keys, ...Array.from({ length: buttons }, (_, i) => `after:${i}`)], { selector: "[data-tab-key], .tab-strip ~ .ib", still });
}
