// Whether the window is key, as the desktop reports it (macOS only): mini-desktop calls
// `window.__MINI_SHELL__.windowKey(on)` when the window becomes or resigns key, and once more when the shell asks for its
// window list at start-up (a shell that loaded in a window shown without focus). Native apps dim their chrome while
// the window is not key (frame/native.css, sidebar.css); content never dims. `mini-inactive` is on <html> only after the
// desktop said the window is not key, so a browser, Windows and Linux (never told) keep their chrome as it is.
//
// Mini's own menu bar window takes the key status too, and the person has not left Mini: as a native app's main window beside
// its own panel, this one stays as it was while that window is open.
import { signal } from "@preact/signals";
import { menubarHasPerson } from "./desktopBridge";

export const windowKey = signal(true);
/** After the menu bar window closed, how long the desktop has to say that this window is key again before it dims. */
export const KEY_BACK_MS = 150;

/** What the desktop said last. */
let said = true;
let wait: ReturnType<typeof setTimeout> | undefined;

function settle(): void {
  clearTimeout(wait);
  if (!said && menubarHasPerson.peek()) return;
  windowKey.value = said;
  document.documentElement.classList.toggle("mini-inactive", !said);
}

/** `__MINI_SHELL__.windowKey(on)`. False (and nothing changes) for anything but a boolean. */
export function receiveWindowKey(on: unknown): boolean {
  if (typeof on !== "boolean") return false;
  said = on;
  settle();
  return true;
}

let was = false;
menubarHasPerson.subscribe((open) => {
  if (was && !open && windowKey.peek() !== said) { clearTimeout(wait); wait = setTimeout(settle, KEY_BACK_MS); }
  was = open;
});
