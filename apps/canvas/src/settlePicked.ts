// What a panel shows when the person goes on to something else in it (another shape in Inspect, the next stage of a
// workshop, the next slide) settles the small step, and only as the answer to their own press: a teammate moving the
// workshop on, or a selection that a teammate's change retired, is simply the new content (docs/design/design-system/motion.md).
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed, SETTLE_SM, settle } from "@mini/kit";

/**
 * The element in `ref` settles when `key` changes just after the person pressed something. Never on first render, nor when
 * there was no key before (a panel that was closed arrives with a motion of its own). While one settle is under way another
 * key only changes the content: a box drawn round shapes picks them one after another, and must not make the panel blink.
 */
export function useSettlePicked(ref: RefObject<HTMLElement | null>, key: string | null | undefined): void {
  const last = useRef(key), under = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (last.current === key) return;
    const before = last.current;
    last.current = key;
    if (before != null && ref.current && personActed() && under.current?.playState !== "running") under.current = settle(ref.current, SETTLE_SM);
  }, [key]);
}

/**
 * Another board opened in place of the one on screen: it settles as it is first drawn. The first board of a visit is simply
 * there, and so is a board that reconnects: `board` is the same one then.
 */
export function useSettleBoard(ref: RefObject<HTMLElement | null>, board: string, ready: boolean): void {
  const last = useRef("");
  useLayoutEffect(() => {
    if (!ready || !board || last.current === board) return;
    const before = last.current;
    last.current = board;
    if (before && ref.current) settle(ref.current, SETTLE_SM);
  }, [board, ready]);
}
