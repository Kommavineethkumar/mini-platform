// The keyboard never falls off the page. When the element that had it leaves (the card on screen goes off screen and
// takes Full view with it, a notice is put away, a row is removed) and nothing else has taken the keyboard, it goes to
// a sensible place nearby that the screen names. Focus that is somewhere, such as a field being typed in, is left alone.
import { useEffect, useRef, type MutableRef } from "preact/hooks";

/** Whether nothing on the page has the keyboard. */
export const focusLost = (): boolean => {
  const at = document.activeElement;
  return !at || at === document.body || at === document.documentElement;
};

/**
 * Watches what has the keyboard inside `scope`. After a render in which that element left the page and the keyboard
 * went nowhere, calls `recover` with the element that left (detached, so `closest` still finds what it was in).
 */
export function useKeepFocus(scope: MutableRef<HTMLElement | null>, recover: (lost: Element) => void): void {
  const last = useRef<Element | null>(null);
  const run = useRef(recover);
  run.current = recover;
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof Element && scope.current?.contains(t)) last.current = t;
    };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [scope]);
  useEffect(() => {
    const lost = last.current;
    if (!lost || lost.isConnected || !focusLost()) return;
    last.current = null;
    run.current(lost);
  });
}
