// Whether the window is in full screen, as the desktop reports it: mini-desktop calls `window.__MINI_SHELL__.fullScreen(on)`
// when the window enters or leaves full screen, and once more when the shell asks for its window list at start-up (a shell
// loaded or reloaded in full screen). macOS hides its window buttons in full screen (they slide in with the menu bar), so the
// room the shell keeps for them at the window's top-left (`.shell.traffic`, `data-traffic`) is released there. False in a
// browser and until the desktop says otherwise; a Fledge standalone window on macOS guesses from its size until its satellite
// says (guessFullScreenFromSize).
import { signal } from "@preact/signals";

export const fullScreen = signal(false);
/** Whether the desktop (or a satellite) has reported full screen at least once: from then on its word alone counts. */
let reported = false;

function apply(on: boolean): void {
  fullScreen.value = on;
  // For the CSS that keys on <html> rather than on the shell's classes (a pop-out's title bar, frame/pop.css).
  document.documentElement.classList.toggle("mini-fullscreen", on);
}

/** `__MINI_SHELL__.fullScreen(on)`. False (and nothing changes) for anything but a boolean. */
export function receiveFullScreen(on: unknown): boolean {
  if (typeof on !== "boolean") return false;
  reported = true;
  apply(on);
  return true;
}

/**
 * Whether the window covers the whole screen. A macOS window that is merely zoomed stops at the menu bar (`availHeight`),
 * so only a window in full screen (or one on a screen whose menu bar always hides) is as tall as the screen itself.
 */
export function sizeSaysFullScreen(w: Pick<Window, "innerWidth" | "innerHeight" | "screen"> = window): boolean {
  const s = w.screen;
  return !!s && s.width > 0 && s.height > 0 && w.innerWidth >= s.width && w.innerHeight >= s.height;
}

/**
 * A Fledge standalone window on macOS (frame/Standalone.tsx): its satellite may not report full screen, so the window's
 * size stands in until it does (the first report ends the guessing). Returns the function that stops watching.
 */
export function guessFullScreenFromSize(w: Window = window): () => void {
  const check = () => { if (!reported) { const on = sizeSaysFullScreen(w); if (on !== fullScreen.peek()) apply(on); } };
  check();
  w.addEventListener("resize", check);
  return () => w.removeEventListener("resize", check);
}

/** For tests. */
export function resetFullScreenForTest(): void { reported = false; apply(false); }
