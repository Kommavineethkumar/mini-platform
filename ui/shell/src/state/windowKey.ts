// Whether the window is key, as the desktop reports it (macOS only): mini-desktop calls
// `window.__MINI_SHELL__.windowKey(on)` when the window becomes or resigns key, and once more when the shell asks for its
// window list at start-up (a shell that loaded in a window shown without focus). Native apps dim their chrome while
// the window is not key (frame/native.css, sidebar.css); content never dims. `mini-inactive` is on <html> only after the
// desktop said the window is not key, so a browser, Windows and Linux (never told) keep their chrome as it is.
import { signal } from "@preact/signals";

export const windowKey = signal(true);

/** `__MINI_SHELL__.windowKey(on)`. False (and nothing changes) for anything but a boolean. */
export function receiveWindowKey(on: unknown): boolean {
  if (typeof on !== "boolean") return false;
  windowKey.value = on;
  document.documentElement.classList.toggle("mini-inactive", !on);
  return true;
}
