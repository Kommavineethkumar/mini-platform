// The keys that act on the file the list is on, as in the computer's own file manager: F2 renames it, Delete moves it to Trash. Pure.
import type { PlatformKind } from "@mini/kit/src/platform";

type Press = Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey" | "repeat">;

/** What a key asks for, or nothing. A Mac moves to Trash with ⌘⌫, and its ⌦ does too. A key held down asks once. */
export function rowAct(e: Press, platform: PlatformKind): "rename" | "trash" | undefined {
  if (e.altKey || e.ctrlKey || e.shiftKey || e.repeat) return undefined;
  if (e.metaKey) return platform === "mac" && e.key === "Backspace" ? "trash" : undefined;
  return e.key === "F2" ? "rename" : e.key === "Delete" ? "trash" : undefined;
}
export const RENAME_KEY = "F2";
export const trashKey = (platform: PlatformKind): string => platform === "mac" ? "Mod+Backspace" : "Delete";

/** The row the keys go on with once `gone` has left: the one after it, else the one before. */
export function rowAfter(paths: readonly string[], gone: string): string | undefined {
  const at = paths.indexOf(gone);
  return at < 0 ? undefined : paths[at + 1] ?? paths[at - 1];
}
