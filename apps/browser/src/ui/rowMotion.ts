// Motion for the Browser's own folds and its tab strip, on the kit's blocks (docs/design/design-system/motion.md); its lists use `useListMotion`. Nothing here touches a
// web page, delays one, or runs while the person types: every form answers a press and nothing else.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { SETTLE_SM, afterUnfold, beforeUnfold, motionLevel, personActed, settle, type Unfold } from "@mini/kit";

/**
 * For a panel that opens under something and is not on the page while closed. `above` is what stands before it, and `panel` finds
 * the open panel. Call what this returns on the press, before the state changes: the panel then drops in and what stands under
 * it slides, as with every other fold (`unfold.ts`).
 */
export function useOpens(above: RefObject<HTMLElement | null>, open: boolean, panel: () => HTMLElement | null | undefined): () => void {
  const was = useRef<Unfold | null>(null);
  const last = useRef(open);
  useLayoutEffect(() => {
    if (last.current === open) return;
    last.current = open;
    const from = was.current;
    was.current = null;
    const shown = open ? panel() : null;
    if (from && from.open !== open) afterUnfold({ ...from, open }, shown ? [shown] : []);
  }, [open]);
  return () => { was.current = above.current ? beforeUnfold(above.current, last.current) : null; };
}

/** What stands in one small place was replaced by a press (a question's next step): the new content settles there. `find` names it. */
export function useStepSettle(step: string, find: () => Iterable<Element> | null | undefined): void {
  const last = useRef(step);
  useLayoutEffect(() => {
    if (last.current === step) return;
    last.current = step;
    if (!personActed()) return;
    for (const el of find() ?? []) if (el instanceof HTMLElement) settle(el, SETTLE_SM);
  }, [step]);
}

/** A little longer than anything here is on its way (`--dur-settle`). */
const UNDERWAY_MS = 400;

/** The widest a tab gets in the strip, with the gap beside it (styles.css, .br-chip). */
const TAB_ROOM = 192;

/**
 * The tab strip is only as wide as its tabs and cuts off what is outside it, so after a tab closed, the ones coming in from the right
 * would be cut in half on their way. For that moment the strip reaches further under what follows it; nothing else moves. Then
 * it looks at its edges again, which were measured with tabs still under way. Call it before the tabs' own `useListMotion`.
 */
export function useStripRoom(strip: RefObject<HTMLElement | null>, count: number): void {
  const last = useRef(count);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const closed = last.current - count, el = strip.current;
    last.current = count;
    if (closed <= 0 || !el || motionLevel() !== "full" || !personActed()) return;
    // A strip with more tabs than fit keeps its width: its tabs come from under its own edge.
    if (el.scrollWidth <= el.clientWidth + 1) {
      const room = Math.min(closed, 6) * TAB_ROOM;
      el.style.paddingInlineEnd = `calc(var(--sp-15) + ${room}px)`;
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
