// What moves in Vault besides its list (docs/design/design-system/motion.md), on the kit's blocks. Everything here only comes in or
// makes room. What goes is gone at once and leaves no fading picture, since a form or an item can hold a password or a code: motion
// never keeps one on screen longer. Locking, revealing and copying are not touched. All of it answers a press.
import { personActed, SETTLE_SM, settle, useMakesRoom } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** A place on the page that holds something now and then (a form, a question, a line). `shows` names what it holds, "" is nothing. */
export function useRoom(shows: string): RefObject<HTMLDivElement> {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, shows);
  return box;
}

/** The element in `ref` settles when a press put it there, or had it show something else. */
export function useShown(ref: RefObject<HTMLElement | null>, shows: string | undefined): void {
  const last = useRef(shows);
  useLayoutEffect(() => {
    if (last.current === shows) return;
    last.current = shows;
    if (shows && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [shows]);
}
