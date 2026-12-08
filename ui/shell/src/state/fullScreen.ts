// Whether the window is in full screen, as the desktop reports it: mini-desktop calls `window.__MINI_SHELL__.fullScreen(on)`
// when the window enters or leaves full screen, and once more when the shell asks for its window list at start-up (a shell
// loaded or reloaded in full screen). macOS hides its window buttons in full screen (they slide in with the menu bar), so the
// room the shell keeps for them at the window's top-left (`.shell.traffic`, `data-traffic`) is released there. False in a
// browser and until the desktop says otherwise.
import { signal } from "@preact/signals";

export const fullScreen = signal(false);

/** `__MINI_SHELL__.fullScreen(on)`. False (and nothing changes) for anything but a boolean. */
export function receiveFullScreen(on: unknown): boolean {
  if (typeof on !== "boolean") return false;
  fullScreen.value = on;
  // For the CSS that keys on <html> rather than on the shell's classes (a pop-out's title bar, frame/pop.css).
  document.documentElement.classList.toggle("mini-fullscreen", on);
  return true;
}
