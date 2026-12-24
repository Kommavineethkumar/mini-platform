// Notes' own motion, on the kit's (docs/design/design-system/motion.md). History opened above the text and the rest of the tags opened
// above the list use the kit's `useMakesRoom` where they are drawn. Everything answers a press: the text never moves while someone
// types in it.
import { SETTLE_SM, arrive, personActed, settle } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Mode, Ref } from "./types";

/** Write, Split and Preview: the page settles in when it was not on screen, and the text to write in fades in where it stands. What was there stays as it is. */
export function useModeSettle(mode: Mode, text: Ref<HTMLElement | null>, page: Ref<HTMLElement | null>): void {
  const last = useRef(mode);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = mode;
    if (was === mode || !personActed()) return;
    if (was === "write" && page.current) settle(page.current, SETTLE_SM);
    else if (was === "preview" && text.current) arrive(text.current);
  }, [mode]);
}
