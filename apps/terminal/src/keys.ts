// Keyboard shortcuts of the Terminal: which key chord means what. Pure, so the mapping is tested without a DOM.
import type { OsKind } from "./settings";

export type Shortcut = "copy" | "paste" | "find" | "clear" | "zoomIn" | "zoomOut" | "zoomReset" | "askAgent" | "findNext" | "findPrev" | "history";

export interface KeyLike { type?: string; key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * macOS uses Command for app shortcuts (Control stays with the shell). Elsewhere Ctrl+Shift is used, because plain Ctrl+letter
 * belongs to the shell (Ctrl+F forward-char, Ctrl+K kill-line, Ctrl+C interrupt).
 * `hasSelection` makes Copy a shortcut only when there is something to copy; without it Ctrl+Shift+C does nothing special.
 */
export function shortcutFor(e: KeyLike, os: OsKind, hasSelection: boolean): Shortcut | null {
  if (e.type && e.type !== "keydown") return null;
  const k = e.key.toLowerCase();
  // Command history is Ctrl+Alt+R on every OS: plain Ctrl+R must stay the shell's own reverse search, and ⌘R reloads the view.
  // (`code` is not in KeyLike, so a layout where Alt changes the letter falls back to the toolbar button.)
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && k === "r") return "history";
  if (e.altKey) return null;
  const mod = os === "mac" ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.metaKey;
  if (!mod) return null;
  // On macOS Shift is a separate modifier; on the others Shift is already part of the chord.
  const shift = os === "mac" ? e.shiftKey : false;
  if (os === "mac" && shift) {
    if (k === "a") return "askAgent";
    if (k === "g") return "findPrev";
    if (k === "+") return "zoomIn"; // Cmd+Shift+= is how a US keyboard types Cmd+plus
    return null;
  }
  switch (k) {
    case "c": return hasSelection ? "copy" : null;
    case "v": return os === "mac" ? null : "paste"; // on a Mac the browser's own paste event handles Cmd+V
    case "f": return "find";
    case "g": return "findNext";
    case "k": return "clear";
    case "=": case "+": return "zoomIn";
    case "-": case "_": return "zoomOut";
    case "0": return "zoomReset";
    case "a": return os === "mac" ? null : "askAgent";
    default: return null;
  }
}
