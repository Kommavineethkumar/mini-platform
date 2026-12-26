// The first step of an app that holds nothing yet: what Mini asks for with `openView` params `{ startWith: "first" }`, and the
// keyboard in the first field, so that a new person can type at once. The app decides what its first step is and shows it only
// while it is empty.
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import { focusOwed } from "./focusBack";

/** Whether view params ask for the app's first step. */
export const asksFirstStep = (params: unknown): boolean => !!params && typeof params === "object" && (params as { startWith?: unknown }).startWith === "first";

/**
 * Puts the keyboard in the first field inside `box` once it is drawn, and again whenever `asked` goes up. Unasked it never takes the
 * keyboard from the rest of Mini: an app that opens in the background waits until the person comes to it, and then only takes a
 * keyboard that is nowhere. WebKit gives a frame nobody has touched yet no focus, so there the first letter typed brings it: the
 * letter lands in the field like the ones after it.
 */
export function useFirstField(box: RefObject<HTMLElement>, asked = 0): void {
  useEffect(() => {
    const free = () => !focusOwed() && (!document.activeElement || document.activeElement === document.body) && !document.querySelector("[aria-modal=true]");
    const take = () => box.current?.querySelector<HTMLElement>("input:not([type=hidden]):not(:disabled),textarea:not(:disabled)")?.focus({ preventScroll: true });
    if (asked > 0 || (document.hasFocus() && free())) take();
    const come = () => { if (free()) take(); };
    const type = (e: KeyboardEvent) => { if (e.key.length === 1 && !e.altKey && (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() === "v")) come(); };
    window.addEventListener("focus", come, { once: true });
    window.addEventListener("keydown", type);
    return () => { window.removeEventListener("focus", come); window.removeEventListener("keydown", type); };
  }, [asked]);
}
