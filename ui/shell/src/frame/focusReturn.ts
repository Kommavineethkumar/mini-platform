// Where keyboard focus goes when an overlay closes or a command lands somewhere: back to what had it when the overlay
// was cancelled, or into the view in front when a command opened or switched to something.
import { focused } from "../state/store";

/** What has focus now, if it is somewhere worth coming back to (not the page itself). Read it before taking focus. */
export function focusOrigin(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body && a.isConnected ? a : null;
}

/** Put focus back on `el` if it is still on screen. False when it is gone or hidden. */
export function returnFocus(el: HTMLElement | null): boolean {
  if (!el || !el.isConnected || el.closest("[hidden],[inert],[aria-hidden='true']")) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/**
 * Move focus into the view in front (its frame) once it is drawn, after a palette result opened it or a workspace
 * switch or recipe launch brought a new layout. Waits while a modal overlay is still on screen (the palette or dialog
 * that ran the command is closing, and puts focus back as it goes; any other modal keeps it). Tries each frame for up
 * to `ms`, then leaves focus alone. A caller can stop waiting by revoking `mayFocus`.
 */
export function focusFrontView(ms = 1000, mayFocus = () => true): void {
  const until = Date.now() + ms;
  const step = () => {
    if (!mayFocus()) return;
    const id = focused.peek()?.id;
    const modal = document.querySelector('[aria-modal="true"]');
    const el = id && !modal ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(id)}"]`) : null;
    if (el) el.focus({ preventScroll: true });
    else if (Date.now() < until) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
