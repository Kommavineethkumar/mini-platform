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
type Desktop = Window & { __MINI__?: { desktop?: boolean; platform?: string }; ipc?: { postMessage(s: string): void } };
const desktopPlatform = (): string | undefined => {
  const mini = typeof window === "undefined" ? undefined : (window as Desktop).__MINI__;
  return mini?.desktop ? mini.platform : undefined;
};

/** Can this window go full screen from here? Only in the desktop app, and not as the launcher strip (native full screen is refused there). */
export function fullScreenAvailable(inStrip: boolean): boolean {
  const p = desktopPlatform();
  return !inStrip && (p === "macos" || p === "windows" || p === "linux");
}

/** F11 means full screen on Windows and Linux. A Mac keeps it for the system, and its View menu has Enter Full Screen. */
export const f11IsFullScreen = (): boolean => { const p = desktopPlatform(); return p === "windows" || p === "linux"; };

/** A bare F11 press that means "toggle full screen" (held keys, other modifiers, text composition and handled keys do not). */
export function isFullScreenKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "repeat" | "isComposing" | "defaultPrevented">): boolean {
  return e.key === "F11" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !e.repeat && !e.isComposing && !e.defaultPrevented && f11IsFullScreen();
}

/**
 * Ask the desktop to put this window into full screen (`on`) or back: `{type:"window", op:"fullscreen", value}`. The request
 * carries the wanted state rather than a toggle, so a stale view of the window cannot flip it the wrong way. Nothing changes
 * here: `fullScreen` follows only the desktop's report (`receiveFullScreen`), so a refused request leaves it true to the window.
 * False when there is no desktop to ask.
 */
export function requestFullScreen(on: boolean): boolean {
  const ipc = typeof window === "undefined" ? undefined : (window as Desktop).ipc;
  if (!desktopPlatform() || !ipc) return false;
  try { ipc.postMessage(JSON.stringify({ type: "window", op: "fullscreen", value: on })); return true; } catch { return false; } // the window is closing
}

