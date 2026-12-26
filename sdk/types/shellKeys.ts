// The shell's reserved global shortcuts: the keys that act on the whole window wherever keyboard focus is. One table for
// both ends: the shell's own keydown handler (ui/shell/src/frame/Frame.tsx) matches with `shellKeyOf` and runs the action,
// and an app frame's SDK runtime (sdk/js/src/shellKeys.ts) matches with the same function and forwards the combo as
// `shell.key`, so a press inside an app does what it does in the shell. A native page (a Browser page on the desktop) has
// no SDK: in the macOS window the native menu's key equivalents (crates/mini-desktop/src/macos.rs) catch these when the page
// leaves the key alone, and on Windows and Linux the desktop's page script (assets/automation/page-peek.js) matches the
// same table, with the lab keys below, and hands the combo to the shell (`window.__MINI_SHELL__.shellKey`, ui/shell/src/main.tsx).
// Keep that script's copy of the table in step with this one.
//
// Only chords with ⌘ (Ctrl elsewhere) and no Alt, so ordinary typing never matches; nothing that closes or destroys
// (⌘W, ⇧⌘W stay with the native menu); nothing an app's own keys commonly need (⌘1–3 select tabs in many apps).

/** The combos an app frame may forward. Names are the shell's shortcut-table spelling (`formatShortcut` input). */
export const SHELL_KEYS = ["Mod+K", "Mod+Shift+K", "Mod+Shift+A", "Mod+,", "Mod+/", "Mod+\\", "Mod+;", "Mod+Shift+;"] as const;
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
  // The side panel on the right (⌘;) and hiding both side panels for a full view (⇧⌘; which types ":" on many layouts).
  if (k === ";" || k === ":") return e.shiftKey ? "Mod+Shift+;" : "Mod+;";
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

// Lab keys: a few of the shell's own keys belong to a lab and act on the window only while that lab is on: ⌘⇧G (Ctrl+Shift+G
// elsewhere) for the cue sheet (`labs.cuesheet`), ⌘⇧H (Ctrl+Shift+H) for the Commons (`labs.commons`) and ⌘⇧D (Ctrl+Shift+D) for
// Zoom out to the desk (`labs.zoomout`). Like Glide's chord they are not reserved: the shell says which of them it keeps right now with `shell.keys {keys}`, per frame, and only then
// does a frame's runtime (sdk/js/src/shellKeys.ts `installLabKeys`) forward a press of one as `shell.labkey {combo}`. With the
// lab off, or in an app that keeps the key for itself, the frame is not told about it and the key is the app's own.

/** The lab keys a frame may forward, in the shell's shortcut-table spelling. */
export const LAB_KEYS = ["Mod+Shift+G", "Mod+Shift+H", "Mod+Shift+D"] as const;
export type LabKey = (typeof LAB_KEYS)[number];
export const isLabKey = (v: unknown): v is LabKey => typeof v === "string" && (LAB_KEYS as readonly string[]).includes(v);

/**
 * Which lab key `e` is, or null. By the physical key (`code`), so the keyboard layout and Shift do not change it, as the shell's
 * own handler reads these keys (frame/Frame.tsx). `mac`: ⌘ is the modifier, with no Control; Ctrl with no ⌘ elsewhere.
 */
export function labKeyOf(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean): LabKey | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || !e.shiftKey || e.altKey) return null;
  if (e.code === "KeyG") return "Mod+Shift+G";
  if (e.code === "KeyH") return "Mod+Shift+H";
  if (e.code === "KeyD") return "Mod+Shift+D";
  return null;
}

// Run keys: the shell's own keys that run a command (a workspace jump, the last app, Make a stack, full screen) and mean nothing while an
// app frame has the keyboard. Like the lab keys above, the shell says which of them it keeps in a frame right now
// (`shell.runkeys {keys}`) and the runtime forwards only those, by name: `shell.run {key}`. They are the platform's default
// keys; a key the person moved travels as a `RunChord` (below).

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
/** Everywhere: Ctrl+` (the last app) and Ctrl+Shift+` (into the sidebar and back). Mac: Ctrl+1..9 (jump) and Ctrl+⌘N (stack). Windows and Linux: Alt+1..9, Ctrl+Shift+S and F11. Names are the registry's chord text. */
export const RUN_KEYS = [
  ...DIGITS.map((n) => `Ctrl+${n}` as const), "Ctrl+Mod+N",
  ...DIGITS.map((n) => `Alt+${n}` as const), "Mod+Shift+S", "F11", "Ctrl+`", "Ctrl+Shift+`",
] as const;
export type RunKey = (typeof RUN_KEYS)[number];
export const isRunKey = (v: unknown): v is RunKey => typeof v === "string" && (RUN_KEYS as readonly string[]).includes(v);

/**
 * A run key the person moved to a chord of their own (Settings › Shortcuts). The shell sends each one beside the default
 * names in `shell.runkeys {chords}` as what a key press looks like (`code`, the physical key, and the four modifiers), so a
 * frame needs no key table of its own, and the frame answers with `key` alone: `shell.run {key}`. `key` is the chord as
 * the shell writes it ("Mod+Shift+Y"), a name only the shell reads; the shell runs it only if it told that frame.
 */
export interface RunChord {
  key: string; code: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean;
  /** The key to a notification: a frame that shows one of its own takes it there first (`TOAST_EVENT`), and says nothing to the shell. */
  toast?: true;
}
/** What the runtime fires on the app's window for that key. The kit's `ToastStack` answers with `preventDefault` when it had a toast to go to. */
export const TOAST_EVENT = "mini:toast";
export const isRunChord = (v: unknown): v is RunChord => {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return typeof c.key === "string" && c.key.length > 0 && c.key.length <= 40 && typeof c.code === "string" && c.code.length > 0 && c.code.length <= 24
    && typeof c.ctrl === "boolean" && typeof c.alt === "boolean" && typeof c.shift === "boolean" && typeof c.meta === "boolean";
};
/** Is this press exactly the chord: the same physical key and the same four modifiers? */
export const runChordMatches = (e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, c: RunChord): boolean =>
  e.code === c.code && e.ctrlKey === c.ctrl && e.altKey === c.alt && e.shiftKey === c.shift && e.metaKey === c.meta;
/** What `shell.run {key}` may carry: a default name or the name of a moved chord. Whether it is one the shell told is for the shell to check. */
export const isRunName = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 40;

/**
 * Which run key `e` is on this platform, or null. By the physical key (`code`) so the layout and Shift do not change it.
 * Ctrl+Alt is AltGr on Windows, so a digit with Ctrl and Alt together is never a jump.
 */
export function runKeyOf(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac: boolean): RunKey | null {
  if (e.code === "Backquote") return !e.ctrlKey || e.altKey || e.metaKey ? null : e.shiftKey ? "Ctrl+Shift+`" : "Ctrl+`";
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (mac) {
    if (e.altKey || e.shiftKey || !e.ctrlKey) return null;
    if (digit && !e.metaKey) return `Ctrl+${digit}` as RunKey;
    return e.metaKey && e.code === "KeyN" ? "Ctrl+Mod+N" : null;
  }
  if (e.metaKey) return null;
  if (digit && e.altKey && !e.ctrlKey && !e.shiftKey) return `Alt+${digit}` as RunKey;
  if (e.code === "KeyS" && e.ctrlKey && e.shiftKey && !e.altKey) return "Mod+Shift+S";
  return e.code === "F11" && !e.ctrlKey && !e.altKey && !e.shiftKey ? "F11" : null;
}

// The Browser's own keys pressed on a native page (Windows and Linux, which have no native menu to catch them): the page script
// (assets/automation/page-peek.js) names what the press means, the desktop accepts only these names, and the shell runs
// `browser.<name>` in the Browser view that has the page (`window.__MINI_SHELL__.browserKey`, ui/shell/src/frame/pageBrowserKeys.ts).

/** What a native page may ask of the Browser. `tab1` to `tab8` are the tabs in order, `tab9` the last one. */
export const BROWSER_KEYS = [
  "newTab", "closeTab", "reopenClosedTab", "newPrivateTab", "prevTab", "nextTab", "tab1", "tab2", "tab3", "tab4", "tab5", "tab6", "tab7", "tab8", "tab9",
  "focusAddress", "find", "findInTabs", "reload", "back", "forward", "zoomIn", "zoomOut", "zoomReset", "bookmark", "history", "downloads", "savePdf",
  "reader", "readLater", "pinTab", "inspect", "inspectPick", "reopenWindow", "copyMarkdownLink", "sendPage", "agentStorage",
] as const;
export type BrowserKey = (typeof BROWSER_KEYS)[number];
export const isBrowserKey = (v: unknown): v is BrowserKey => typeof v === "string" && (BROWSER_KEYS as readonly string[]).includes(v);

// Recent tabs (the Browser's Ctrl+Tab list): the Browser's own window reads Ctrl+Tab, Control let go and Escape. When the
// keyboard is in the shell or on a native page the shell says what happened instead: `shell.recents {act}`, and the runtime
// replays it as those same key events in that frame.

/** `next` (Ctrl+Tab), `back` (Ctrl+Shift+Tab), `release` (Control let go: land on the highlighted tab), `cancel` (close the list). */
export const RECENT_ACTS = ["next", "back", "release", "cancel"] as const;
export type RecentAct = (typeof RECENT_ACTS)[number];
export const isRecentAct = (v: unknown): v is RecentAct => typeof v === "string" && (RECENT_ACTS as readonly string[]).includes(v);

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

// Chrome on demand (the shell's lab `labs.chromeond`): after sustained typing or reading in a pane the shell's top band
// settles into a thin seam. Keyboard focus and the wheel in an app frame never reach the shell's window, so while the lab
// is on the shell says `shell.chrome {watch: true}` and only then does a frame's runtime (sdk/js/src/shellKeys.ts
// `installChromeWatch`) tell it, at most once a second per kind, that the person is typing or reading there, and when they
// pressed one of the band's ways back (F6, a tap of Alt): `shell.busy {act}`. The kind only, never a key, a character, a
// position or anything on the page. With the lab off a frame has no such listener and nothing is sent.

// A note the shell shows for a few seconds and takes away "on Escape or any press elsewhere" (Copy as call's ring on a
// control, ui/shell frame/PastedHand.tsx). With the keyboard or the pointer in an app's frame neither reaches the shell's
// window, so while such a note is up the shell adds `dismiss: true` to `shell.chords`, and only then does a frame's runtime
// listen (sdk/js/src/shellKeys.ts `installDismissWatch`) and say `shell.dismiss {by}`: that Escape was pressed there, or that
// the page was pressed. The kind only, never a position, a target or any other key, and the frame keeps the event: nothing
// is prevented or stopped. With no such note up a frame has no such listener and nothing is sent.

/** What a frame says as `shell.dismiss`: Escape pressed there, or a pointer press on its page. */
export const DISMISS_BYS = ["escape", "press"] as const;
export type DismissBy = (typeof DISMISS_BYS)[number];
export const isDismissBy = (v: unknown): v is DismissBy => typeof v === "string" && (DISMISS_BYS as readonly string[]).includes(v);

/** What a frame says as `shell.busy`: typing, reading (the wheel, a finger, paging keys), or one of the band's ways back pressed there. */
export const CHROME_ACTS = ["type", "read", "f6", "alt"] as const;
export type ChromeAct = (typeof CHROME_ACTS)[number];
export const isChromeAct = (v: unknown): v is ChromeAct => typeof v === "string" && (CHROME_ACTS as readonly string[]).includes(v);
/** A frame says `type` or `read` at most this often (each kind on its own): one message is one second of activity. */
export const CHROME_TICK_MS = 1000;
/** A tap of Alt is Alt down and up within this long with no other key between (held Alt is the app's, and Copy as call's). */
export const ALT_TAP_MS = 500;

/** Keys that page or scroll rather than type: outside a text field they count as reading. */
const READ_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);
/** Keys that type nothing on their own. */
const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift", "CapsLock", "Fn", "OS", "Hyper", "Super", "Escape", "Tab", "Dead", "Unidentified"]);

/**
 * What a key press says about the person: `type` in a text field (or any printing key elsewhere, as a terminal or a canvas
 * types with no field), `read` for a paging key outside a field, or null for a shortcut, a lone modifier, Escape or Tab.
 * The shell's own listener and the SDK both call this.
 */
export function chromeActOfKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">, inField: boolean): "type" | "read" | null {
  if (e.ctrlKey || e.metaKey || MODIFIER_KEYS.has(e.key) || /^F\d{1,2}$/.test(e.key)) return null;
  if (!inField && READ_KEYS.has(e.key)) return "read";
  if (inField) return "type";
  return e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter" ? "type" : null;
}
