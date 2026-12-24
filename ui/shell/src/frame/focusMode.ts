// Focus mode = the hidden sidebar, reachable from the keyboard. "Focus mode" turns it on or off (the sidebar's default
// stays visible); "Peek at sidebar" shows it temporarily, moves focus into it, and Escape (or closing it) puts focus back
// where it was. The sidebar sheet itself (Sidebar.tsx) already takes focus on open and closes on Escape.
import { effect } from "@preact/signals";
import { isApplePlatform } from "@mini/kit";
import { announce } from "../state/announce";
import { isRuntimeWindow, sidebarHidden, sidebarSheet } from "../state/store";
import { layoutMode } from "../state/layoutMode";
import { shortcutOs } from "../state/shortcuts";
import { spokenChord } from "../state/shortcutsModel";
import { focusOrigin, returnFocus } from "./focusReturn";

export const FOCUS_MODE_SHORTCUT = "Mod+Shift+\\";
export const PEEK_SIDEBAR_SHORTCUT = "Mod+Alt+\\";

export const focusModeAvailable = () => !isRuntimeWindow && layoutMode.value === "shell";

export function toggleFocusMode(): void {
  if (!focusModeAvailable()) return;
  const on = !sidebarHidden.value;
  sidebarHidden.value = on;
  sidebarSheet.value = false;
  announce(on ? `Focus mode on. Sidebar hidden. Press ${isApplePlatform() ? "Command Option" : "Control Alt"} Backslash to peek at it.` : "Focus mode off. Sidebar shown.");
}

let origin: HTMLElement | null = null;

/** Reveal the hidden sidebar temporarily and move focus into it. Does nothing when the sidebar is already showing. */
export function peekSidebar(): void {
  if (!focusModeAvailable() || !sidebarHidden.value) return;
  if (sidebarSheet.value) { sidebarSheet.value = false; return; }
  origin = focusOrigin();
  sidebarSheet.value = true;
}

// However the sheet closes (Escape, scrim, picking something), focus goes back to where it was if that is still there.
effect(() => {
  if (sidebarSheet.value || !origin) return;
  const el = origin;
  origin = null;
  queueMicrotask(() => { returnFocus(el); });
});
