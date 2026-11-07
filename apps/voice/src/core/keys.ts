import type { PttKey } from "./types";

type KeyLike = Pick<KeyboardEvent, "code" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** Does this key event belong to the push-to-talk shortcut? Modifier-only releases count (letting go of Alt ends an Alt+Space hold). */
export function isPttDown(e: KeyLike, key: PttKey): boolean {
  switch (key) {
    case "Alt+Space": return e.code === "Space" && e.altKey && !e.ctrlKey && !e.metaKey;
    case "Ctrl+Space": return e.code === "Space" && e.ctrlKey && !e.altKey && !e.metaKey;
    case "Space": return e.code === "Space" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    case "F9": return e.code === "F9";
  }
}

/** Is this the release of the shortcut? `Alt+Space` also ends when Alt itself is released first. */
export function isPttUp(e: KeyLike, key: PttKey): boolean {
  if (e.code === "Space" && (key === "Alt+Space" || key === "Ctrl+Space" || key === "Space")) return true;
  if (key === "Alt+Space" && (e.key === "Alt" || e.code.startsWith("Alt"))) return true;
  if (key === "Ctrl+Space" && (e.key === "Control" || e.code.startsWith("Control"))) return true;
  return key === "F9" && e.code === "F9";
}

/** How the shortcut is printed in hints, with Mac symbols where they exist. */
export function pttLabel(key: PttKey, mac: boolean): string[] {
  switch (key) {
    case "Alt+Space": return [mac ? "⌥" : "Alt", "Space"];
    case "Ctrl+Space": return [mac ? "⌃" : "Ctrl", "Space"];
    case "Space": return ["Space"];
    case "F9": return ["F9"];
  }
}

/** Keys typed into a form control are never shortcuts. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  const tag = el?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el?.isContentEditable;
}
