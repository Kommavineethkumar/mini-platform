// What Keep in touch adds to the kit's motion (docs/design/design-system/motion.md): the first few of a list, and the rest one press away.
// The rest drops in, and what stands under the list slides the distance it was pushed, as with every other fold (the kit's unfold.ts).
// And a person's page, whose first lines are known before the rest is read.
import { afterUnfold, arrive, beforeUnfold, type Unfold } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** `list` shows `few` rows until `open`. Where things stood is read before the change is drawn, as `useListMotion` does. */
export function useOpensRest(list: RefObject<HTMLElement | null>, open: boolean, few: number): void {
  const last = useRef(open), before = useRef<Unfold | null>(null);
  if (open !== last.current && !before.current && list.current) before.current = beforeUnfold(list.current, last.current);
  useLayoutEffect(() => {
    last.current = open;
    const was = before.current;
    before.current = null;
    if (was) afterUnfold({ ...was, open }, Array.from(list.current?.children ?? []).slice(few) as HTMLElement[]);
  }, [open]);
}

/** What `box` holds once it was `read` fades in where it stands, under what was there from the start. */
export function useReadIn(box: RefObject<HTMLElement | null>, read: boolean): void {
  const were = useRef<ReadonlySet<Element>>(new Set());
  useLayoutEffect(() => {
    const now = Array.from(box.current?.children ?? []) as HTMLElement[];
    if (read) for (const el of now) if (!were.current.has(el)) arrive(el);
    were.current = new Set(now);
  }, [read]);
}
