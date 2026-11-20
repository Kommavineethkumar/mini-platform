// The Look panel's open state (docs/design/quick-style/DESIGN.md). ⌘⇧L (Ctrl+Shift+L elsewhere) anywhere in Mini, the palette's
// "Appearance & layout…" and the desktop's View › Appearance & Layout… (shell command `quickStyle.toggle`) toggle it. It is
// shell chrome, never a layout-editor region: it does not open while the layout editor is on or Mini is locked, and it
// closes by itself when either starts. The panel itself (frame/QuickStyle.tsx) is loaded on first open.
import { effect, signal } from "@preact/signals";
import { phase as layoutEditPhase } from "./layoutEdit";
import { protection, showsLock } from "./lock";

export const quickStyleOpen = signal(false);

/** The panel must not open now: the layout editor has the window, or the lock screen is up. */
export const quickStyleBlocked = (): boolean => layoutEditPhase.peek() !== "off" || showsLock(protection.peek());

/** Open the panel. False when it cannot open now. */
export function openQuickStyle(): boolean {
  if (quickStyleBlocked()) return false;
  quickStyleOpen.value = true;
  return true;
}
export function closeQuickStyle(): void { quickStyleOpen.value = false; }
/** The shortcut, the palette and the menu: open, or close when open. False when nothing happened. */
export function toggleQuickStyle(): boolean {
  if (quickStyleOpen.peek()) { closeQuickStyle(); return true; }
  return openQuickStyle();
}

/** ⌘⇧L on a Mac, Ctrl+Shift+L elsewhere (by key or by physical key, so another keyboard layout still has it). */
export function isQuickStyleKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, mac: boolean): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && e.shiftKey && !e.altKey && (e.key.toLowerCase() === "l" || e.code === "KeyL");
}

// Edit mode or the lock screen starting closes it.
effect(() => { if (layoutEditPhase.value !== "off" || showsLock(protection.value)) quickStyleOpen.value = false; });
