// What moves in Car and bike, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press: what the Agent or
// another window wrote down is simply there. The rows follow the kit's useListMotion, and the figures at the top roll.
import { personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** True in the render where `value` is not what the last one drew. */
export function useChanged(value: unknown): boolean {
  const last = useRef(value);
  useLayoutEffect(() => { last.current = value; });
  return last.current !== value;
}

/** `ref` settles when a press put something else in it. `shows` is empty while that is being read: nothing has changed yet then. */
export function useShown(ref: RefObject<HTMLElement | null>, shows: string): void {
  const last = useRef("");
  useLayoutEffect(() => {
    const was = last.current;
    if (!shows || shows === was) return;
    last.current = shows;
    if (was && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [shows]);
}
