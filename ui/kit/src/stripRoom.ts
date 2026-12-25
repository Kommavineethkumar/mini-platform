// A row of tabs that is only as wide as its tabs and cuts off what is outside it (the Browser's, the Terminal's). After a tab closed,
// the ones that come in from the right would be cut in half on their way. For that moment the strip reaches further under what
// follows it; nothing else moves. Then it looks at its edges again (a scroll event), which were measured with tabs under way.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { motionLevel } from "./motion";

/** A little longer than a tab is on its way (`--dur-settle`). */
const UNDERWAY_MS = 400;
/** Closing more than this many at once is a new row of tabs and not a gap that closes. */
const MOST = 6;

/** `count`: the tabs in `strip`. `tabRoom`: the widest a tab gets, in px, with the gap beside it. Call it before the tabs' own `useListMotion`. `still`: it is another row of tabs now, and none of them closed. */
export function useStripRoom(strip: RefObject<HTMLElement | null>, count: number, tabRoom: number, still = false): void {
  const last = useRef(count);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const closed = last.current - count, el = strip.current;
    last.current = count;
    if (closed <= 0 || still || !el || motionLevel() !== "full" || !personActed()) return;
    // Another tab closed while the last one's gap was closing: the strip's own size is measured, not the one it was lent.
    el.style.paddingInlineEnd = el.style.marginInlineEnd = "";
    // A strip with more tabs than fit keeps its width: its tabs come from under its own edge.
    if (el.scrollWidth <= el.clientWidth + 1) {
      const room = Math.min(closed, MOST) * tabRoom;
      el.style.paddingInlineEnd = `calc(${getComputedStyle(el).paddingInlineEnd || "0px"} + ${room}px)`;
      el.style.marginInlineEnd = `-${room}px`;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      el.style.paddingInlineEnd = el.style.marginInlineEnd = "";
      el.dispatchEvent(new Event("scroll"));
    }, UNDERWAY_MS);
  }, [count]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
}
