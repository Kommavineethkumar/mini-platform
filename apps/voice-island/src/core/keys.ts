import type { Shortcut } from "./types";

type KeyLike = Pick<KeyboardEvent, "code" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** Does this key event belong to the session shortcut? The shell uses the same rules (ui/shell/src/frame/voice/shortcut.ts). */
export function isDown(e: KeyLike, s: Shortcut): boolean {
  switch (s) {
    case "Alt+Space": return e.code === "Space" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    case "Ctrl+Space": return e.code === "Space" && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    case "Ctrl+Alt+Space": return e.code === "Space" && e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;
    case "F9": return e.code === "F9" && !e.altKey && !e.ctrlKey && !e.metaKey;
  }
}

/** The release of the shortcut: the main key, or one of its modifiers going up first. */
export function isUp(e: KeyLike, s: Shortcut): boolean {
  if (s === "F9") return e.code === "F9";
  if (e.code === "Space") return true;
  if (e.key === "Alt" || e.code.startsWith("Alt")) return s === "Alt+Space" || s === "Ctrl+Alt+Space";
  if (e.key === "Control" || e.code.startsWith("Control")) return s === "Ctrl+Space" || s === "Ctrl+Alt+Space";
  return false;
}

export function shortcutLabel(s: Shortcut, mac: boolean): string {
  switch (s) {
    case "Alt+Space": return mac ? "⌥Space" : "Alt+Space";
    case "Ctrl+Space": return mac ? "⌃Space" : "Ctrl+Space";
    case "Ctrl+Alt+Space": return mac ? "⌃⌥Space" : "Ctrl+Alt+Space";
    case "F9": return "F9";
  }
}

/** ⇧⌘M (⇧Ctrl+M elsewhere): mute. Never a bare letter: the island must not eat typing. */
export const isMuteKey = (e: KeyLike) => e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "m";
/** ⌘. (Ctrl+.): end the session. */
export const isEndKey = (e: KeyLike) => (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === ".";
