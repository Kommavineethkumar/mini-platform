// The Voice Island shortcut, as the shell reads it from the app's settings. Only a few forms are accepted: a global shortcut that an
// app could set to a bare key would swallow typing in every other view, so anything else falls back to the default.
export type Shortcut = "Alt+Space" | "Ctrl+Space" | "Ctrl+Alt+Space" | "F9";
export const SHORTCUTS: readonly Shortcut[] = ["Alt+Space", "Ctrl+Space", "Ctrl+Alt+Space", "F9"];
export const DEFAULT_SHORTCUT: Shortcut = "Alt+Space";

export const readShortcut = (v: unknown): Shortcut => (SHORTCUTS as readonly unknown[]).includes(v) ? (v as Shortcut) : DEFAULT_SHORTCUT;

type KeyLike = Pick<KeyboardEvent, "code" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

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
