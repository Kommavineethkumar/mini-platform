// What the shell itself can tell about its window on Windows, where it draws the window buttons (frame/WindowCaption.tsx):
// whether the window is maximized, and where the window menu (Restore, Minimize, Maximize, Close) is open.
//
// The desktop says so (`window.__MINI_SHELL__.maximized(on)`). Until it has, as with an older desktop, the page works it out: a maximized window is the size of its screen's work area
// (`screen.availWidth` by `screen.availHeight`, the screen without the taskbar), a restored one is smaller. Full screen is not
// maximized: it is the desktop's own report (state/fullScreen.ts) and wins.
import { computed, signal } from "@preact/signals";
import { fullScreen } from "./fullScreen";

/** How far (px) the page may be from the work area and still count: rounding at 125 and 150 % scale costs up to a pixel a side. */
const SLACK = 2;
const fills = signal(false);
/** What the desktop said last; null until it has said anything. */
const told = signal<boolean | null>(null);

/** `__MINI_SHELL__.maximized(on)`. False (and nothing changes) for anything but a boolean. */
export function receiveMaximized(on: unknown): boolean {
  if (typeof on !== "boolean") return false;
  told.value = on;
  return true;
}

export function resetMaximizedForTest(): void {
  told.value = null;
}

/** Whether the page is as big as the screen's work area. */
export function sizeSaysMaximized(w: Pick<Window, "innerWidth" | "innerHeight" | "screen"> = window): boolean {
  const s = w.screen;
  return !!s && s.availWidth > 0 && s.availHeight > 0 && w.innerWidth >= s.availWidth - SLACK && w.innerHeight >= s.availHeight - SLACK;
}

/** Maximized, and not in full screen: the window button that says Restore. */
export const windowMaximized = computed(() => (told.value ?? fills.value) && !fullScreen.value);

/** Follow the window's size (a maximize, a restore, a snap, a move to another screen all resize it). Returns the stop. */
export function watchMaximized(w: Window = window): () => void {
  const check = () => { fills.value = sizeSaysMaximized(w); };
  check();
  w.addEventListener("resize", check);
  return () => w.removeEventListener("resize", check);
}

/** The width of the three window buttons, 46px each (frame/windowCaption.css). */
export const CAPTION_W = 138;

/** Where the window menu is open (frame/WindowMenu.tsx), in window px, or null. */
export const windowMenuAt = signal<{ x: number; y: number } | null>(null);
