// One key to the newest notification and back (Mod+Shift+,; Settings › Shortcuts can move it), so its Undo can be pressed before it
// goes: the keyboard lands on that button (kit `focusToast`), the notification waits while it is there (Overlays.tsx `toastsHeld`),
// and pressing the button, Escape or the same key again puts the keyboard back where the person was, in an app's frame or a native
// web page too. It is told to every app frame and native page as the sidebar's key is (runKeys.ts).
import { focusToast } from "@mini/kit";
import { announce } from "../state/announce";
import { postDesktop } from "../state/popWindows";
import { keyFor } from "../state/shortcuts";
import { TOAST_GO } from "../state/shortcutsModel";
import { focused, paletteOpen } from "../state/store";
import { focusFront } from "./focusKeeper";
import { focusOrigin, returnFocus } from "./focusReturn";
import { tookFromPage } from "./runKeys";

/** How long a command bar or menu that ran this may take to close: it covers the notifications and gives focus back as it goes. */
const WAIT_MS = 1000;
let waiting = 0;
/** The way back from the notification the keyboard is on. */
let back: (() => void) | null = null;

const inToasts = (el: Element | null): boolean => !!el?.closest(".toasts .mini-toasts");
/** A dialog is open over the page (a sidebar over it is no dialog). */
const covered = (): boolean => [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.matches(".sidebar"));

function wayBack(el: HTMLElement | null, page: boolean): () => void {
  return () => {
    back = null;
    if (!returnFocus(el)) focusFront();
    // A native page is not in this document: the desktop hands the keyboard to the one this view shows.
    const view = focused.peek()?.id;
    if (page && view) postDesktop({ type: "window", op: "pageKeyboard", instance: view });
  };
}

function enter(turn: number, until: number, page: boolean): void {
  if (turn !== waiting) return;
  if (!document.querySelector(".toasts .mini-toast")) { announce("There is no notification to go to."); return; }
  if (!covered()) {
    const el = focusOrigin();
    const way = wayBack(el, page);
    if (focusToast(way)) { back = way; return; }
  }
  if (Date.now() < until) requestAnimationFrame(() => enter(turn, until, page));
  else announce("Close what is open first, then go to the notification.");
}

/** To the newest notification's button, or back from it when the keyboard is there already. */
export function goToToast(): void {
  const page = tookFromPage();
  waiting++;
  if (!page && inToasts(document.activeElement)) { (back ?? focusFront)(); return; }
  paletteOpen.value = false;
  enter(waiting, Date.now() + WAIT_MS, page);
}

export const TOAST_KEY_COMMANDS: Record<string, () => void> = { [TOAST_GO]: goToToast };
export const TOAST_KEY_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: TOAST_GO, title: "Go to the notification", sub: "To its Undo or other button; the same key goes back", keywords: ["notification", "toast", "undo", "focus", "keyboard"], icon: "bell", available: () => true, get shortcut() { return keyFor(TOAST_GO) ?? undefined; } },
];
