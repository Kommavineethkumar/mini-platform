// The keyboard after a press on an app's own toolbar or menu, which the shell draws for it (the band's items and its More menu,
// the action strip and its More actions, the sidebar's tab buttons). The press lands in the shell, so the keyboard is on the
// shell's button, and when the app answers by opening a panel or a dialog in its frame, Tab, the arrows and Escape went nowhere:
// a frame may not take focus for itself (docs/CONTRACT.md § 5). The shell gives it instead, and only then: once per press, to the
// frame that was pressed for, within a moment, and only while the keyboard is still where the press left it. When the panel
// closes, the keyboard comes back to the button. At any other time an app that says it opened something moves nothing.
// A key of the app pressed in its native page (`noteKeyInPage`) is such a press too, and there the page gets the keyboard back.
import { postDesktop } from "../state/occlusion";
import { focusOrigin, returnFocus } from "./focusReturn";

/** How long after the press the app's answer still counts as one: a panel that reads the page first can take a second or two. */
export const PRESS_FOCUS_MS = 3000;
/** A panel that closes to open another (a menu row that opens a dialog) lets go and holds again within this: not a close. */
export const PRESS_RETURN_MS = 160;

/** `inside`: the frame had the keyboard already when the person pressed (a click takes no focus on a Mac). */
interface Press { itemId: string; opener: HTMLElement | null; until: number; inside: boolean; page?: boolean }
let pressed: Press | null = null;
/** The frame that was given the keyboard for a panel, and the button it comes back to. */
let lent: { itemId: string; opener: HTMLElement | null; page?: boolean; back?: ReturnType<typeof setTimeout> } | null = null;

const frameOf = (itemId: string) => document.querySelector<HTMLIFrameElement>(`iframe[data-item="${CSS.escape(itemId)}"]`);

function dropLoan() {
  clearTimeout(lent?.back);
  lent = null;
}

/** Whether the keyboard is still where the press left it: on the button, in the menu that is closing, or on nothing. */
function stillThere(p: Press): boolean {
  const a = document.activeElement;
  return !a || a === document.body || a === p.opener || !!a.closest(".mini-menu");
}

/** The person pressed one of this frame's items in the shell. `opener`: the button the item hangs from (else what has focus). */
export function notePress(itemId: string, opener?: Element | null): void {
  dropLoan();
  const origin = opener instanceof HTMLElement ? opener : focusOrigin();
  pressed = { itemId, opener: origin?.closest(".mini-menu") ? null : origin, until: Date.now() + PRESS_FOCUS_MS, inside: document.activeElement === frameOf(itemId) };
}

/** The person pressed one of the app's keys while its native page had the keyboard: whatever the shell's own document says, it was there. */
export function noteKeyInPage(itemId: string): void {
  dropLoan();
  pressed = { itemId, opener: null, until: Date.now() + PRESS_FOCUS_MS, inside: false, page: true };
}

/** Give the frame the keyboard if it was just pressed for. False (and nothing moves) at any other time. */
function give(itemId: string): Press | null {
  const p = pressed;
  if (!p || p.itemId !== itemId) return null;
  pressed = null; // one press, one answer
  const frame = frameOf(itemId);
  if (!frame || p.inside || Date.now() > p.until) return null;
  // A frame the person has been in before may focus what it opens by itself, just ahead of saying so: the same answer.
  if (document.activeElement === frame) return p;
  if (!(p.page || stillThere(p)) || document.querySelector('[aria-modal="true"]') || frame.closest("[inert],[hidden]")) return null;
  frame.focus({ preventScroll: true });
  return document.activeElement === frame ? p : null;
}

/** The app says a panel of its own is open over its frame, or that none is any more (`occlude`). */
export function frameOverlay(itemId: string, on: boolean): void {
  if (on) {
    if (lent?.itemId === itemId) { clearTimeout(lent.back); lent.back = undefined; return; }
    const p = give(itemId);
    if (p) lent = { itemId, opener: p.opener, page: p.page };
    return;
  }
  const l = lent;
  if (!l || l.itemId !== itemId || l.back) return;
  l.back = setTimeout(() => {
    if (lent !== l) return;
    lent = null;
    // Only from the frame that had it, and only while the shell has the window's keyboard: a panel that sent the person to a web
    // page, another view or a field of the shell leaves the keyboard there.
    if (!document.hasFocus() || document.activeElement !== frameOf(itemId)) return;
    if (l.page) postDesktop({ type: "window", op: "pageKeyboard", instance: itemId });
    else returnFocus(l.opener);
  }, PRESS_RETURN_MS);
}

/**
 * The app asks for the keyboard (`mini.ui.focus()`) for something that is no panel: its find bar, a page of its own. Asked while a
 * panel of its has the keyboard, it means that the keyboard stays there when the panel closes (a found tab opens on its find bar).
 */
export function frameAsksFocus(itemId: string): void {
  if (lent?.itemId === itemId) dropLoan();
  else give(itemId);
}

/** For tests. */
export function resetPressFocus(): void { pressed = null; dropLoan(); }
