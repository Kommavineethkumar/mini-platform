// What moves in Capital besides its lists (docs/design/design-system/motion.md), on the kit's blocks. All of it answers a press: what
// the Agent, a widget or another window changed is simply there, and nothing moves while someone types.
import { personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Words that took the place of others in a field or a row: they come up from faint where they stand, so the eye finds them. */
const FAINT = { scale: 1, opacity: 0.15 };

/** Fields that a press filled in for the person ("Plan here" sets the start time) light up once. Call what this returns with the
 *  field, as a selector, in the handler that fills it. */
export function useFilledIn(): (field: string) => void {
  const [filled, setFilled] = useState({ field: "", times: 0 });
  useLayoutEffect(() => {
    const el = filled.times ? document.querySelector<HTMLElement>(filled.field) : null;
    if (el && personActed()) settle(el, FAINT);
  }, [filled]);
  return useCallback((field) => setFilled(({ times }) => ({ field, times: times + 1 })), []);
}

/** The words of a row under `ref` settle once when `state` changes: an hour that was planned is closed. Only its words, since the row
 *  itself may be sliding to its place. */
export function useRowTurned(ref: RefObject<HTMLElement | null>, state: unknown, words = ":scope > .row-main"): void {
  const last = useRef(state);
  useLayoutEffect(() => {
    if (last.current === state) return;
    last.current = state;
    const el = ref.current?.querySelector<HTMLElement>(words);
    if (el && personActed()) settle(el, { ...SETTLE_SM, opacity: 0.15 });
  }, [state]);
}
