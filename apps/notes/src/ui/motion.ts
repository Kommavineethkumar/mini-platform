// What a press in Notes makes room for (docs/design/design-system/motion.md): History opened above the text, the rest of the tags
// opened above the list. What opened drops in and what stands under it slides the distance it was pushed, as with every other fold
// (the kit's unfold.ts). It answers a press and nothing else: the text never moves while someone types in it.
import { SETTLE_SM, afterUnfold, arrive, beforeUnfold, personActed, settle, type Unfold } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Mode, Ref } from "./types";

/**
 * `state` names what `ref` holds now ("" is nothing), and `ref` stays on the page when it is empty. The places are read while the old
 * content is still there, as `useListMotion` reads its rows. `opened` finds what is new in it.
 */
export function useMakesRoom(ref: RefObject<HTMLElement | null>, state: string, opened: (box: HTMLElement) => HTMLElement[]): void {
  const last = useRef(state);
  const before = useRef<Unfold | null>(null);
  if (state !== last.current && !before.current && ref.current) {
    before.current = beforeUnfold(ref.current, !state);
    // What stands in `ref` itself has not moved, or is about to go.
    for (const el of before.current?.stood.keys() ?? []) if (ref.current.contains(el)) before.current?.stood.delete(el);
  }
  useLayoutEffect(() => {
    last.current = state;
    const was = before.current, box = ref.current;
    before.current = null;
    if (was && box) afterUnfold({ ...was, open: !!state }, state ? opened(box) : []);
  }, [state]);
}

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
