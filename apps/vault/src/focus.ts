import { useLayoutEffect, useRef } from "preact/hooks";

/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}

/**
 * A control that turns itself off while its work runs loses the keyboard. Once `busy` is over focus goes back to it, or to
 * `to` when it is gone or still off. Focus that has moved on meanwhile is left alone.
 */
export function useFocusBack(busy: boolean, to?: () => HTMLElement | null | undefined): void {
  const was = useRef(false);
  const from = useRef<Element | null>(null);
  // Read before this render turns the control off.
  if (busy && !was.current) from.current = document.activeElement;
  useLayoutEffect(() => {
    const over = was.current && !busy;
    was.current = busy;
    if (!over) return;
    const back = from.current;
    from.current = null;
    if (!back || back === document.body || !(focusFell() || document.activeElement?.matches(":disabled"))) return;
    const can = back instanceof HTMLElement && back.isConnected && !back.matches(":disabled");
    (can ? back : to?.())?.focus({ preventScroll: true });
  }, [busy]);
}

let pressed = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => { pressed = true; }, true);
  for (const over of ["pointerup", "pointercancel"]) window.addEventListener(over, () => { pressed = false; }, true);
}
/**
 * Runs `then` now, or when the press that is under way has done its work. A press on a button first takes focus from the field
 * before it: a line that appears then moves the button from under the pointer, and the press is lost.
 */
export function afterPress(then: () => void): void {
  if (!pressed) { then(); return; }
  const done = () => { for (const over of ["pointerup", "pointercancel"]) window.removeEventListener(over, done, true); setTimeout(then, 0); };
  for (const over of ["pointerup", "pointercancel"]) window.addEventListener(over, done, true);
}
