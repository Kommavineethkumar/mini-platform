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
export const SHELL_KEYS = ["Mod+K", "Mod+Shift+K", "Mod+Shift+A", "Mod+,", "Mod+/", "Mod+\\"] as const;
export type ShellKey = (typeof SHELL_KEYS)[number];

type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** Which reserved shortcut `e` is, or null. `mac`: ⌘ is the modifier (Ctrl elsewhere). The shell's handler and the SDK both call this. */
export function shellKeyOf(e: KeyLike, mac: boolean): ShellKey | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (!mod || e.altKey) return null;
  const k = e.key;
  // ⇧⌘K inside the window: the bar for the whole window with labs.bar, ⌘K otherwise (the shell decides).
  if (k === "k" || k === "K") return e.shiftKey ? "Mod+Shift+K" : "Mod+K";
  if ((k === "a" || k === "A") && e.shiftKey) return "Mod+Shift+A";
  if (k === ",") return "Mod+,";
  if (k === "/") return "Mod+/";
  if (k === "\\") return "Mod+\\";
  return null;
}

/**
 * Hyper (⌃⌥⇧⌘, or Ctrl Alt Shift and the Windows or Super key, held together) is the shell's own layer: every chord on it
 * acts on the window, so a frame forwards it as `shell.hyper` with the physical key's `code` only (KeyS, Digit1, Space).
 * The shell reads the chord from that code exactly as it reads its own presses. Null when this is not a Hyper chord.
 */
export function hyperCodeOf(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): string | null {
  if (!(e.ctrlKey && e.altKey && e.shiftKey && e.metaKey)) return null;
  const code = e.code ?? "";
  if (!isHyperCode(code) || /^(Control|Alt|Shift|Meta|OS|CapsLock|Fn)/.test(code)) return null;
  return code;
}

/** A physical key code as `shell.hyper` carries it: a short run of letters and digits. */
export const isHyperCode = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z][A-Za-z0-9]{0,23}$/.test(v);

export const isShellKey = (v: unknown): v is ShellKey => typeof v === "string" && (SHELL_KEYS as readonly string[]).includes(v);

// Glide (the shell's lab `labs.glide`): hold Control and tap Tab to glide between the open views. Unlike the combos
// above it is a held chord, and it belongs to the shell only while the lab is on: the shell says so with `shell.chords`,
// and only then does a frame's runtime listen for it (sdk/js/src/shellKeys.ts `installGlideKeys`) and forward what
// happened as `shell.glide`. With the lab off a frame has no such listener and Ctrl+Tab is the app's own key.

/** Control+Tab on a Mac (the Control key itself), Ctrl+Tab elsewhere; never with ⌘ or Alt, so no system switcher is shadowed. The shell's handler and the SDK both call this. */
export function isGlideChord(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">): boolean {
  return e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey;
}

/** What a frame forwards of the chord as `shell.glide`: a Tab (`next`), a Shift+Tab (`back`), or Control let go (`release`). */
export const GLIDE_ACTS = ["next", "back", "release"] as const;
export type GlideAct = (typeof GLIDE_ACTS)[number];
export const isGlideAct = (v: unknown): v is GlideAct => typeof v === "string" && (GLIDE_ACTS as readonly string[]).includes(v);
