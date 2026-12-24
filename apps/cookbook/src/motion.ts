// What moves in Cookbook, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press: what the Agent or
// another window changed is simply there, and nothing moves while someone types.
import { personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The element in `ref` settles when `key` changes: it shows something else now. */
export function useSettled(ref: RefObject<HTMLElement | null>, key: unknown): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [key]);
}

/** Whether only more rows of the same list were drawn, because the person scrolled: those were not added, so nothing moves for them. */
export function useScrolledOn(total: number, shown: number): boolean {
  const last = useRef({ total, shown }), now = last.current.total === total && last.current.shown !== shown;
  useLayoutEffect(() => { last.current = { total, shown }; });
  return now;
}
