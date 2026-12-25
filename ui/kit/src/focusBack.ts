// The keyboard comes back to where it was. When one of Mini's own dialogs, menus or the command bar opens over an app, the browser
// takes focus off the control the person was on inside the app, for good: closing it hands the keyboard back to the app's frame, but
// inside the frame nothing has it, and Tab starts from the top. So the control is noted as the keyboard leaves the frame and has it
// again when it comes back, unless a press, Tab or the app itself has put the keyboard somewhere by then.
//
// Imported for what it does (index.ts). In Mini's own window there is nothing to come back from.
import { canFocus, focusFree } from "./focusPlace";

let left: HTMLElement | null = null;

/** Whether the keyboard is about to go back to a control: a first field does not take it from there. */
export const focusOwed = (): boolean => !!left?.isConnected && canFocus(left);

/** Watch this window. Returns the function that stops. */
export function keepFocusOver(win: Window = window): () => void {
  const doc = win.document;
  let going: HTMLElement | null = null;
  const stop = new AbortController();
  const on = (target: Document | Window, type: string, f: (e: Event) => void) => target.addEventListener(type, f, { capture: true, signal: stop.signal });
  on(doc, "focusout", (e) => {
    const to = (e as FocusEvent).relatedTarget;
    const el = e.target as HTMLElement;
    going = to || typeof el?.focus !== "function" ? null : el;
    // The window's own blur comes at once when the keyboard leaves it. Without one, the control was left inside this window.
    if (going) setTimeout(() => { if (going === el) going = null; });
  });
  on(win, "blur", (e) => { if (e.target instanceof Node) return; if (going) left = going; going = null; });
  on(doc, "focusin", () => { left = null; });
  on(doc, "pointerdown", () => { left = null; });
  on(win, "focus", (e) => {
    if (e.target instanceof Node || !left) return;
    // The app's own way back, or the control Tab lands on, comes first.
    setTimeout(() => {
      const el = left;
      left = null;
      if (el?.isConnected && canFocus(el) && doc.hasFocus() && focusFree()) el.focus({ preventScroll: true });
    });
  });
  return () => { stop.abort(); left = null; };
}

// Only a page inside another one has a way back to keep. A test may stand in for the window with no page and no parent in it.
if (typeof window !== "undefined" && window.document && window.parent && window.parent !== window) keepFocusOver();
