// Motion for the Browser, on the kit's blocks (docs/design/design-system/motion.md): its lists use `useListMotion`, its panels `useMakesRoom`, its tab strip
// `useStripRoom`. Nothing touches a web page, delays one, or runs while the person types: every form answers a press and nothing else.
import { useLayoutEffect, useRef } from "preact/hooks";
import { SETTLE_SM, personActed, settle } from "@mini/kit";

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
