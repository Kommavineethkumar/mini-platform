// What Trips adds to the kit's motion (docs/design/design-system/motion.md): the trips and one trip take each other's place, and the
// line that Add opens under a day, a group or the list. It drops in, and what stands under it slides the distance it was pushed, as with every other fold (the kit's unfold.ts).
import { afterUnfold, beforeUnfold, personActed, SETTLE_SM, settle, type Unfold } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** `box` holds the line last, and stays when the line goes. Where things stood is read before the change is drawn, as `useListMotion` does. */
export function useLineOpens(box: RefObject<HTMLElement | null>, open: boolean): void {
  const last = useRef(open), before = useRef<Unfold | null>(null);
  if (open !== last.current && !before.current && box.current) before.current = beforeUnfold(box.current, last.current);
  useLayoutEffect(() => {
    last.current = open;
    const was = before.current, line = box.current?.querySelector<HTMLElement>(":scope > .tr-add");
    before.current = null;
    if (was) afterUnfold({ ...was, open }, line ? [line] : []);
  }, [open]);
}

/**
 * Another screen in `column` settles into place, as the answer to a press. Its parts do so and not the column: a dialog that is still
 * fading out of the screen before stands in there too, and would go with it.
 */
export function useScreenSettles(column: RefObject<HTMLElement | null>, screen: string): void {
  const last = useRef(screen);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = screen;
    if (!was || was === screen || !personActed()) return;
    for (const el of Array.from(column.current?.children ?? [])) if (!el.hasAttribute("data-exit")) settle(el as HTMLElement, SETTLE_SM);
  }, [screen]);
}
