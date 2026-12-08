// The shell's reserved global shortcuts: the keys that act on the whole window wherever keyboard focus is. One table for
// both ends: the shell's own keydown handler (ui/shell/src/frame/Frame.tsx) matches with `shellKeyOf` and runs the action,
// and an app frame's SDK runtime (sdk/js/src/shellKeys.ts) matches with the same function and forwards the combo as
// `shell.key`, so a press inside an app does what it does in the shell. In the macOS window the native menu's key
// equivalents (crates/mini-desktop/src/macos.rs) already catch most of these when a page leaves the key alone; this path
// is the one that works everywhere else (Windows, Linux, the browser shell, headless runs).
//
// Only chords with ⌘ (Ctrl elsewhere) and no Alt, so ordinary typing never matches; nothing that closes or destroys
// (⌘W, ⇧⌘W stay with the native menu); nothing an app's own keys commonly need (⌘1–3 select tabs in many apps).

/** The combos an app frame may forward. Names are the shell's shortcut-table spelling (`formatShortcut` input). */
export const SHELL_KEYS = ["Mod+K", "Mod+Shift+A", "Mod+,", "Mod+/", "Mod+\\"] as const;
export type ShellKey = (typeof SHELL_KEYS)[number];

type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** Which reserved shortcut `e` is, or null. `mac`: ⌘ is the modifier (Ctrl elsewhere). The shell's handler and the SDK both call this. */
export function shellKeyOf(e: KeyLike, mac: boolean): ShellKey | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (!mod || e.altKey) return null;
  const k = e.key;
  if (k === "k" || k === "K") return "Mod+K";
  if ((k === "a" || k === "A") && e.shiftKey) return "Mod+Shift+A";
  if (k === ",") return "Mod+,";
  if (k === "/") return "Mod+/";
  if (k === "\\") return "Mod+\\";
  return null;
}

export const isShellKey = (v: unknown): v is ShellKey => typeof v === "string" && (SHELL_KEYS as readonly string[]).includes(v);
