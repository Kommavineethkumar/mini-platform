// Settings › Shortcuts and the Hyper key (design hub settings.html#hyper, flow SET-04), the pure half: chords, the default
// keys the shell already handles, the Hyper layer, the person's own keys, and the conflicts between them. No DOM and no
// host here, so all of it is tested on its own; state/shortcuts.ts holds the signals, the saving and the key dispatch.
//
// A chord is written the way the shell's key table writes it (`Mod+Shift+K`, `Mod+\\`): `Mod` is ⌘ on a Mac and Ctrl
// elsewhere, `Ctrl` is the Control key on a Mac only (elsewhere it is `Mod`), `Super` is the Windows or Super key off a
// Mac, and `Hyper` is ⌃⌥⇧⌘ held together, treated as one modifier. The key is read from the physical key
// (`KeyboardEvent.code`), so Shift and the keyboard layout do not change which chord a press is.

import { APP_KEYS, APP_KEY_PREFIX, appKeyCommand, appKeyOf, type AppKey } from "@mini/types/appKeys";
import type { AppKeyMove } from "@mini/types/appKeyMoves";
import { launcherRowOk } from "@mini/types/launcherSettings";
import type { RunChord } from "@mini/types/shellKeys";
import { SPACE_JUMPS } from "./spacesModel";

export type Os = "mac" | "windows" | "linux";
export type Slot = "key" | "hyper";
type Mod = "Hyper" | "Mod" | "Ctrl" | "Alt" | "Shift" | "Super";
const MOD_ORDER: Mod[] = ["Hyper", "Mod", "Ctrl", "Alt", "Shift", "Super"];

export interface Chord { mods: Mod[]; key: string }

/** Keys a chord may end in, by name (single characters are letters, digits and punctuation). */
const NAMED = new Set(["Space", "Enter", "Escape", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`)]);
const PUNCT = new Set(["-", "=", "[", "]", "\\", ";", "'", ",", ".", "/", "`"]);
const CODE_KEYS: Record<string, string> = { Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`", NumpadEnter: "Enter" };
const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "OS", "CapsLock", "Fn", "FnLock", "AltGraph", "Hyper", "Super", "ContextMenu"]);

const modOf = (p: string): Mod | null => {
  const s = p.toLowerCase();
  if (s === "hyper") return "Hyper";
  if (s === "mod" || s === "cmd" || s === "command" || s === "cmdorctrl") return "Mod";
  if (s === "ctrl" || s === "control") return "Ctrl";
  if (s === "alt" || s === "option" || s === "opt") return "Alt";
  if (s === "shift") return "Shift";
  if (s === "super" || s === "meta" || s === "win") return "Super";
  return null;
};

const keyOf = (p: string): string | null => {
  if (p.length === 1) {
    const c = p.toUpperCase();
    return /[A-Z0-9]/.test(c) || PUNCT.has(c) ? c : null;
  }
  const named = [...NAMED].find((n) => n.toLowerCase() === p.toLowerCase());
  if (named) return named;
  const alias: Record<string, string> = { esc: "Escape", return: "Enter", del: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", backslash: "\\", slash: "/", comma: ",", period: ".", plus: "=" };
  return alias[p.toLowerCase()] ?? null;
};

/** A chord from its written form, or null when it is not one (no key, an unknown key, or an unknown modifier). */
export function parseChord(s: unknown): Chord | null {
  if (typeof s !== "string" || !s.trim() || s.length > 40) return null;
  // "Mod++" is Mod and the plus key, as formatShortcut reads it.
  const parts = s.trim().split(/\+(?!$)/).map((x) => x.trim()).filter(Boolean);
  const mods = new Set<Mod>();
  let key: string | null = null;
  for (const [i, p] of parts.entries()) {
    const m = modOf(p);
    if (m && i < parts.length - 1) { mods.add(m); continue; }
    if (i !== parts.length - 1) return null;
    key = keyOf(p);
  }
  if (!key) return null;
  return { mods: MOD_ORDER.filter((m) => mods.has(m)), key };
}

/**
 * The one spelling of `chord` on `os`: off a Mac, Control is the primary modifier, so `Ctrl` is `Mod`; on a Mac, `Super`
 * is ⌘, so it is `Mod`. Hyper holds every modifier, so nothing else is written beside it. Null when it is not a chord.
 */
export function canonical(chord: string, os: Os): string | null {
  const c = parseChord(chord);
  if (!c) return null;
  const mods = new Set(c.mods);
  if (mods.has("Hyper")) return `Hyper+${c.key}`;
  if (os === "mac" && mods.delete("Super")) mods.add("Mod");
  if (os !== "mac" && mods.delete("Ctrl")) mods.add("Mod");
  return [...MOD_ORDER.filter((m) => mods.has(m)), c.key].join("+");
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** Is this press only a modifier (Shift, ⌘, Caps Lock…)? A chord is still being held, not finished. */
export const isModifierKey = (e: Pick<KeyboardEvent, "key" | "code">): boolean => MODIFIER_KEYS.has(e.key) || e.code === "CapsLock";

/** The key of a press, read from the physical key where the browser says which it is. */
export function eventKey(e: Pick<KeyboardEvent, "key" | "code">): string | null {
  if (isModifierKey(e)) return null;
  const code = e.code ?? "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  if (CODE_KEYS[code]) return CODE_KEYS[code];
  if (code && NAMED.has(code)) return code;
  if (e.key === " ") return "Space";
  return keyOf(e.key);
}

/**
 * The chord a key press is on `os`, or null for a lone modifier or a key no chord ends in. `capsHyper`: Caps Lock is
 * held and is Hyper, so the press is Hyper and its key whatever else is held. Holding ⌃⌥⇧⌘ together is Hyper too.
 */
export function chordFromEvent(e: KeyLike, os: Os, capsHyper = false): string | null {
  const key = eventKey(e);
  if (!key) return null;
  if (capsHyper || (e.ctrlKey && e.altKey && e.shiftKey && e.metaKey)) return `Hyper+${key}`;
  const mods: Mod[] = [];
  if (os === "mac" ? e.metaKey : e.ctrlKey) mods.push("Mod");
  if (os === "mac" && e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (os !== "mac" && e.metaKey) mods.push("Super");
  return [...MOD_ORDER.filter((m) => mods.includes(m)), key].join("+");
}

/**
 * A chord the shell may ask an app frame to forward, as what its press looks like (`RunChord` of @mini/types/shellKeys: the
 * physical key and the four modifiers), or null when a frame must not take it. A frame forwards a press while an app has the
 * keyboard, so the chord needs a command key (Ctrl or ⌘; Alt too off a Mac, where Alt+digit is the default jump) and a key
 * that types nothing alone: never a bare, shifted or Mac-Alt key (those type characters), and never Hyper (it has its own path).
 */
export function runChordOf(chord: string, os: Os): RunChord | null {
  const p = pressOf(chord, os);
  return p && (p.ctrl || p.meta || (p.alt && os !== "mac")) ? p : null;
}

/** What a press of `chord` looks like: the physical key and the four modifiers. Null for a Hyper chord, or one that is none. */
export function pressOf(chord: string, os: Os): RunChord | null {
  const key = canonical(chord, os);
  const c = key ? parseChord(key) : null;
  if (!key || !c || c.mods.includes("Hyper")) return null;
  const has = (m: Mod): boolean => c.mods.includes(m);
  const code = codeOfKey(c.key);
  return code ? { key, code, ctrl: os === "mac" ? has("Ctrl") : has("Mod"), alt: has("Alt"), shift: has("Shift"), meta: os === "mac" ? has("Mod") : has("Super") } : null;
}

/** `chord` as the desktop registers it with the system (crates/mini-desktop/src/shortcuts.rs): `Control+Alt+Shift+Super+KeyM`. */
export function nativeAcceleratorOf(chord: string, os: Os): string | null {
  const key = canonical(chord, os);
  const c = key ? parseChord(key) : null;
  const code = c && codeOfKey(c.key);
  if (!c || !code) return null;
  const has = (...m: Mod[]): boolean => m.some((x) => c.mods.includes(x)) || c.mods.includes("Hyper");
  const mac = os === "mac";
  return [has(mac ? "Ctrl" : "Mod") && "Control", has("Alt") && "Alt", has("Shift") && "Shift", has(mac ? "Mod" : "Super") && "Super", code].filter(Boolean).join("+");
}

/** The `KeyboardEvent.code` of the key a chord ends in (`eventKey` read the other way), or null for none we know. */
function codeOfKey(key: string): string | null {
  if (/^[A-Z]$/.test(key)) return `Key${key}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  const punct = Object.entries(CODE_KEYS).find(([code, k]) => k === key && code !== "NumpadEnter")?.[0];
  if (punct) return punct;
  return NAMED.has(key) ? key : null;
}

/** Is every modifier of Hyper held (⌃⌥⇧⌘, or Ctrl Alt Shift and the Windows or Super key)? */
export const hyperHeld = (e: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): boolean => e.ctrlKey && e.altKey && e.shiftKey && e.metaKey;

// ---------------------------------------------------------------- how each platform writes it

const MAC_MOD: Record<Mod, string> = { Hyper: "Hyper", Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };
const MAC_ORDER: Mod[] = ["Ctrl", "Alt", "Shift", "Mod", "Super"];
const KEY_NAME: Record<string, [mac: string, other: string]> = {
  Space: ["Space", "Space"], Enter: ["↵", "Enter"], Escape: ["Esc", "Esc"], Tab: ["⇥", "Tab"], Backspace: ["⌫", "Backspace"], Delete: ["⌦", "Del"],
  ArrowUp: ["↑", "↑"], ArrowDown: ["↓", "↓"], ArrowLeft: ["←", "←"], ArrowRight: ["→", "→"], PageUp: ["Page Up", "Page Up"], PageDown: ["Page Down", "Page Down"],
};
const otherMod = (m: Mod, os: Os): string => (m === "Super" ? (os === "windows" ? "Win" : "Super") : m === "Mod" ? "Ctrl" : m);

/** What Hyper is on `os`, in that platform's own key names. */
export const hyperKeys = (os: Os): string => (os === "mac" ? "⌃⌥⇧⌘" : os === "windows" ? "Ctrl+Alt+Shift+Win" : "Ctrl+Alt+Shift+Super");

/** The keys of `chord` as people on `os` read them, one string per key cap: ["⇧", "⌘", "K"], ["Ctrl", "Shift", "K"], ["Hyper", "3"]. */
export function chordKeys(chord: string, os: Os): string[] {
  const c = parseChord(canonical(chord, os) ?? chord);
  if (!c) return [chord];
  const k = KEY_NAME[c.key]?.[os === "mac" ? 0 : 1] ?? c.key;
  if (c.mods.includes("Hyper")) return ["Hyper", k];
  if (os === "mac") return [...MAC_ORDER.filter((m) => c.mods.includes(m)).map((m) => MAC_MOD[m]), k];
  const order: Mod[] = ["Super", "Mod", "Ctrl", "Alt", "Shift"];
  const names = order.filter((m) => c.mods.includes(m)).map((m) => otherMod(m, os));
  return [...names.filter((n, i) => names.indexOf(n) === i), k];
}

/** The chord written as one string: "⇧⌘K" on a Mac, "Ctrl+Shift+K" elsewhere, "Hyper K" or "Hyper+K". */
export function formatChord(chord: string, os: Os): string {
  const keys = chordKeys(chord, os);
  if (keys[0] === "Hyper") return os === "mac" ? `Hyper ${keys[1]}` : `Hyper+${keys[1]}`;
  return os === "mac" ? keys.join("") : keys.join("+");
}

/** The same, for a screen reader: "Shift Command K", "Control Shift K", "Hyper 3". */
export function spokenChord(chord: string, os: Os): string {
  const say: Record<string, string> = { "⌘": "Command", "⌃": "Control", "⌥": "Option", "⇧": "Shift", "↵": "Return", "⇥": "Tab", "⌫": "Delete", "⌦": "Forward delete", "↑": "Up arrow", "↓": "Down arrow", "←": "Left arrow", "→": "Right arrow", Ctrl: "Control", Win: "Windows", Esc: "Escape", Del: "Delete", "\\": "Backslash", "/": "Slash", ",": "Comma", ".": "Period", "[": "Left bracket", "]": "Right bracket", "-": "Minus", "=": "Equals", ";": "Semicolon", "'": "Quote", "`": "Backquote" };
  return chordKeys(chord, os).map((k) => say[k] ?? k).join(" ");
}

// ---------------------------------------------------------------- the defaults

/**
 * The keys the shell already handles (frame/Frame.tsx and @mini/types/shellKeys), by the command each one runs. These stay
 * handled where they are; this table lets the Shortcuts page show them, move them and tell when one is taken. `Ctrl` is
 * the Control key on every platform (it reads as `Mod` off a Mac).
 */
export const DEFAULT_KEYS: Readonly<Record<string, string>> = {
  togglePalette: "Mod+K",
  openLauncher: "Mod+Shift+A",
  openSettings: "Mod+,",
  openShortcuts: "Mod+/",
  toggleSidebar: "Mod+\\",
  focusMode: "Mod+Shift+\\",
  peekSidebar: "Mod+Alt+\\",
  toggleToolsPanel: "Mod+;",
  toggleSidePanels: "Mod+Shift+;",
  "layoutColumns.1": "Mod+1",
  "layoutColumns.2": "Mod+2",
  "layoutColumns.3": "Mod+3",
  closeView: "Mod+W",
  closeWindow: "Mod+Shift+W",
  "layoutEdit.toggle": "Mod+Shift+E",
  "quickStyle.toggle": "Mod+Shift+L",
  openWindows: "Mod+Shift+M",
  toggleSkin: "Mod+Shift+F",
  workspacePrev: "Ctrl+Shift+[",
  workspaceNext: "Ctrl+Shift+]",
  "lasso.capture": "Mod+Shift+2",
  "zoomout.toggle": "Mod+Shift+D",
  "commons.toggle": "Mod+Shift+H",
  "cuesheet.go": "Mod+Shift+G",
};

/** Opens the menu bar window. On a desktop this key works from every app (state/menubarKey.ts), so it is one few apps use. */
export const MENUBAR_COMMAND = "openMenubar";
/**
 * Keys that differ by platform, and run through the shared dispatch (a "run", not a hand-written handler): "Make a stack", "Back
 * to the last app", "Go to the sidebar", "Go to the notification", the menu bar window and the jump to workspace N. Ctrl+N is the Mac's (Cmd+N is "new"); Windows and Linux have
 * no free Ctrl+digit, so Alt+N.
 */
export const WORKSPACE_JUMPS = 9;
export const workspaceGoCommand = (n: number): string => `workspaceGo.${n}`;
/** The sidebar's spaces (frame/spacesCommands.ts): to the one before or after, and to space N. Keys only while there is a second space (state/shortcuts.ts). */
export const NEXT_SPACE = "spaces.next";
export const PREV_SPACE = "spaces.previous";
export const spaceGoCommand = (n: number): string => `spaces.go.${n}`;
export const isSpaceKey = (cmd: string): boolean => cmd === NEXT_SPACE || cmd === PREV_SPACE || cmd.startsWith("spaces.go.");
/** Moving between the open apps (frame/openAppsCommands.ts). */
export const LAST_APP = "openapps.last";
export const NEXT_APP = "openapps.next";
export const PREV_APP = "openapps.prev";
/** The launcher on the list of every open view (frame/palette/openNow.ts). */
export const GO_TO_OPEN = "openapps.goto";
/** Every open app as a card (frame/switcher/), and back and forward through the places you have been (state/trail.ts). */
/** How the sidebar and the top bar sit (state/bars.ts): the picker, and the view with neither. */
export const BARS_PICKER = "bars.choose";
export const CALM_VIEW = "bars.calm";
export const SWITCH_APPS = "openapps.switch";
export const TRAIL_BACK = "trail.back";
export const TRAIL_FORWARD = "trail.forward";
/** Into the sidebar with the keyboard, and back out (frame/sidebarKey.ts). */
export const SIDEBAR_GO = "sidebar.go";
/** To the newest notification's button (Undo), and back (frame/toastKey.ts). */
export const TOAST_GO = "toasts.go";
/** Every widget as a sheet of cards (labs.widgetglance; frame/widgetGlanceCommands.ts). Bound only while the lab is on (state/shortcuts.ts). No app or system uses its key. */
export const WIDGET_GLANCE = "widgetglance.toggle";
/** The command bar listening for a spoken command (frame/sayItCommands.ts). Bound only while that is on (state/shortcuts.ts). No app or system uses its key. */
export const SAY_COMMAND_KEY = "sayit.open";
/** Back comes the pane closed last. The Browser, the Editor and the Terminal have the same key for a tab, and keep it (frame/runKeys.ts). */
export const REOPEN_PANE = "reopenPane";
export function platformKeys(os: Os): Readonly<Record<string, string>> {
  const mac = os === "mac";
  return {
    makeStack: mac ? "Ctrl+Mod+N" : "Mod+Shift+S",
    // Control on every platform: ⌘` is the Mac's own, for its windows.
    [LAST_APP]: "Ctrl+`",
    // Off a Mac Alt alone, never with Ctrl: Ctrl+Alt is AltGr, which types these characters on many keyboards.
    [BARS_PICKER]: mac ? "Ctrl+Mod+B" : "Alt+B",
    [CALM_VIEW]: mac ? "Ctrl+Mod+Shift+B" : "Alt+Shift+B",
    [SWITCH_APPS]: mac ? "Ctrl+Mod+S" : "Alt+Q",
    [TRAIL_BACK]: mac ? "Ctrl+Mod+[" : "Alt+[",
    [TRAIL_FORWARD]: mac ? "Ctrl+Mod+]" : "Alt+]",
    [MENUBAR_COMMAND]: mac ? "Ctrl+Mod+M" : "Mod+Alt+J",
    [SIDEBAR_GO]: "Ctrl+Shift+`",
    // Not F6, which brings back a hidden top bar (frame/ChromeSeam.tsx). No app, browser or system uses this one.
    [TOAST_GO]: "Mod+Shift+,",
    [REOPEN_PANE]: "Mod+Shift+T",
    [WIDGET_GLANCE]: "Mod+Shift+'",
    [SAY_COMMAND_KEY]: "Mod+Alt+Y",
    // The workspaces' keys with one more held: Alt on a Mac, Shift elsewhere.
    [PREV_SPACE]: mac ? "Ctrl+Alt+," : "Alt+Shift+,",
    [NEXT_SPACE]: mac ? "Ctrl+Alt+." : "Alt+Shift+.",
    ...Object.fromEntries(Array.from({ length: SPACE_JUMPS }, (_, i) => [spaceGoCommand(i + 1), `${mac ? "Ctrl+Alt" : "Alt+Shift"}+${i + 1}`])),
    ...Object.fromEntries(Array.from({ length: WORKSPACE_JUMPS }, (_, i) => [workspaceGoCommand(i + 1), `${mac ? "Ctrl" : "Alt"}+${i + 1}`])),
  };
}

/** How many panes a Hyper digit can reach. */
export const PANE_KEYS = 6;
export const paneFocusCommand = (n: number): string => `pane.focus.${n}`;

/**
 * The Hyper layer (on with the Hyper lab): chords almost nothing else uses. It skips W, X, P, O, T, Y, D, N and L, which
 * Windows gives to Office apps when Hyper is held.
 */
export const HYPER_DEFAULTS: Readonly<Record<string, string>> = {
  togglePalette: "Hyper+Space",
  workspaceSearch: "Hyper+F",
  toggleSidebar: "Hyper+S",
  toggleAgent: "Hyper+A",
  voice: "Hyper+M",
  "quickStyle.toggle": "Hyper+G",
  openInbox: "Hyper+I",
  "rooms.next": "Hyper+R",
  [GO_TO_OPEN]: "Hyper+E",
  openShortcuts: "Hyper+/",
  ...Object.fromEntries(Array.from({ length: PANE_KEYS }, (_, i) => [paneFocusCommand(i + 1), `Hyper+${i + 1}`])),
};

// ---------------------------------------------------------------- the person's keys

/** The person's changes, by command: a chord, or null for "no key". A slot that is absent keeps its default. */
export type Overrides = Record<string, { key?: string | null; hyper?: string | null }>;

export interface ShortcutPrefs { overrides: Overrides; capsHyper: boolean }
export const SHORTCUTS_KEY = "shortcuts";
export const EMPTY_PREFS: ShortcutPrefs = { overrides: {}, capsHyper: false };
const MAX_OVERRIDES = 400;

/** A name a key may be bound to: a command, `open:<appId>`, or `row:<launcher row id>` with an id the launcher itself takes. */
export const bindable = (cmd: string): boolean => (cmd.startsWith("row:") ? launcherRowOk(cmd.slice(4)) : /^[\w.:/-]{1,120}$/.test(cmd));

/** Read the saved value defensively: unknown slots, malformed chords and odd names are dropped. */
export function parsePrefs(v: unknown): ShortcutPrefs {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...EMPTY_PREFS, overrides: {} };
  const o = v as Record<string, unknown>;
  const overrides: Overrides = {};
  const raw = o.bindings && typeof o.bindings === "object" && !Array.isArray(o.bindings) ? (o.bindings as Record<string, unknown>) : {};
  for (const [cmd, val] of Object.entries(raw).slice(0, MAX_OVERRIDES)) {
    if (!bindable(cmd) || !val || typeof val !== "object" || Array.isArray(val)) continue;
    const slots = val as Record<string, unknown>;
    const out: { key?: string | null; hyper?: string | null } = {};
    for (const slot of ["key", "hyper"] as const) {
      if (!(slot in slots)) continue;
      const s = slots[slot];
      if (s === null) out[slot] = null;
      else if (parseChord(s)) out[slot] = s as string;
    }
    if (Object.keys(out).length) overrides[cmd] = out;
  }
  return { overrides, capsHyper: o.capsHyper === true };
}

export const serializePrefs = (p: ShortcutPrefs): Record<string, unknown> => ({ bindings: p.overrides, capsHyper: p.capsHyper });

export interface BindOpts { os: Os; hyper: boolean }

/** Is this a key of an app's own (`app:<appId>/<id>`, @mini/types/appKeys)? It works in that app, never in the shell. */
export const isAppKey = (cmd: string): boolean => cmd.startsWith(APP_KEY_PREFIX);
const appDefault = (row: AppKey | undefined, os: Os): string | undefined => (os === "mac" ? row?.mac : undefined) ?? row?.key;

/** The chord a slot has before the person changes it: the shared default, else the platform's. */
export const defaultKeyOf = (cmd: string, slot: Slot, os: Os): string | undefined =>
  isAppKey(cmd) ? (slot === "key" ? appDefault(appKeyOf(cmd)?.row, os) : undefined) : slot === "key" ? DEFAULT_KEYS[cmd] ?? platformKeys(os)[cmd] : HYPER_DEFAULTS[cmd];

/** The chord a command's slot has now on `os`, or null for none. The Hyper slot is empty while the Hyper lab is off. */
export function bindingOf(overrides: Overrides, cmd: string, slot: Slot, o: BindOpts): string | null {
  if (slot === "hyper" && !o.hyper) return null;
  const own = overrides[cmd]?.[slot];
  const raw = own !== undefined ? own : defaultKeyOf(cmd, slot, o.os);
  return raw ? canonical(raw, o.os) : null;
}

export interface Binding {
  cmd: string; slot: Slot; chord: string;
  /** The person set it (it wins over a default on the same chord). */
  user: boolean;
  /** One of the keys the shell's own handler runs (DEFAULT_KEYS, unchanged): it is left to that handler. */
  builtin: boolean;
}

/** The chord a command is reached by, for a hint beside its name: the keyboard slot first, the Hyper slot when that is all it has. */
export function chordHints(list: readonly Binding[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const b of list) if (b.slot === "key" || !out.has(b.cmd)) out.set(b.cmd, b.chord);
  return out;
}

/** Every chord in use: the defaults left as they are, the Hyper layer when on, and the person's own. */
export function bindings(overrides: Overrides, o: BindOpts): Binding[] {
  const cmds = new Set([...Object.keys(DEFAULT_KEYS), ...Object.keys(platformKeys(o.os)), ...(o.hyper ? Object.keys(HYPER_DEFAULTS) : []), ...Object.keys(overrides)]);
  const out: Binding[] = [];
  for (const cmd of cmds) {
    if (isAppKey(cmd)) continue; // the app hears it, not the shell (appBindings)
    for (const slot of ["key", "hyper"] as const) {
      const chord = bindingOf(overrides, cmd, slot, o);
      if (!chord) continue;
      const user = overrides[cmd]?.[slot] !== undefined;
      out.push({ cmd, slot, chord, user, builtin: slot === "key" && !user && cmd in DEFAULT_KEYS });
    }
  }
  return out;
}

/** The keys of one app as the person has them now. */
export function appBindings(overrides: Overrides, app: string, os: Os): Binding[] {
  return (Object.hasOwn(APP_KEYS, app) ? APP_KEYS[app]! : []).flatMap((row): Binding[] => {
    const cmd = appKeyCommand(app, row.id), user = !row.fixed && overrides[cmd]?.key !== undefined;
    const chord = row.fixed ? canonical(appDefault(row, os)!, os) : bindingOf(overrides, cmd, "key", { os, hyper: false });
    return chord ? [{ cmd, slot: "key", chord, user, builtin: false }] : [];
  });
}

/** The apps whose own keys include `chord`: there a press is theirs, whatever the shell has on it. */
export const appKeysOn = (chord: string, overrides: Overrides, os: Os): Binding[] =>
  Object.keys(APP_KEYS).flatMap((app) => appBindings(overrides, app, os).filter((b) => b.chord === chord));

/** What an app's frame is told: each key of its own the person moved or took away, as presses and as written. */
export function appKeyMoves(overrides: Overrides, app: string, os: Os): AppKeyMove[] {
  return (Object.hasOwn(APP_KEYS, app) ? APP_KEYS[app]! : []).flatMap((row): AppKeyMove[] => {
    const own = overrides[appKeyCommand(app, row.id)]?.key;
    const was = canonical(appDefault(row, os)!, os);
    const now = own ? canonical(own, os) : null;
    if (row.fixed || own === undefined || !was || now === was) return [];
    const from = pressOf(was, os), to = now ? pressOf(now, os) : null;
    return from && (to || !now) ? [{ from, to, was, now }] : [];
  });
}

/** What a press means. `run`: a command the shell's handler does not know about (a moved key, the Hyper layer). `pass`:
 * a default key whose command has moved away, so the shell leaves it to the page. `default`: the shell's handler decides. */
export type Dispatch = { kind: "run"; cmd: string } | { kind: "pass" } | { kind: "default" };

export function dispatchFor(chord: string | null, list: readonly Binding[], os: Os): Dispatch {
  if (!chord) return { kind: "default" };
  const here = list.filter((b) => b.chord === chord);
  const mine = here.find((b) => b.user) ?? here.find((b) => !b.builtin);
  if (mine) return { kind: "run", cmd: mine.cmd };
  if (here.some((b) => b.builtin)) return { kind: "default" };
  const released = Object.values(DEFAULT_KEYS).some((d) => canonical(d, os) === chord);
  return released ? { kind: "pass" } : { kind: "default" };
}

/** Chords held by more than one action, with the one that wins first. */
export function conflicts(list: readonly Binding[]): { chord: string; winner: Binding; others: Binding[] }[] {
  const by = new Map<string, Binding[]>();
  for (const b of list) by.set(b.chord, [...(by.get(b.chord) ?? []), b]);
  const out: { chord: string; winner: Binding; others: Binding[] }[] = [];
  for (const [chord, bs] of by) {
    if (bs.length < 2) continue;
    const sorted = [...bs].sort((a, b) => Number(b.user) - Number(a.user) || Number(a.builtin) - Number(b.builtin));
    out.push({ chord, winner: sorted[0], others: sorted.slice(1) });
  }
  return out;
}

/** Set a slot: a default chord clears the change, another chord or null is kept. `moveFrom` takes the chord off that action first. */
export function assign(overrides: Overrides, cmd: string, slot: Slot, chord: string | null, o: BindOpts, moveFrom?: { cmd: string; slot: Slot }): Overrides {
  const next: Overrides = Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, { ...v }]));
  const set = (c: string, s: Slot, v: string | null) => {
    const def = defaultKeyOf(c, s, o.os);
    const same = v === null ? !def : !!def && canonical(def, o.os) === canonical(v, o.os);
    const cur = { ...(next[c] ?? {}) };
    if (same) delete cur[s];
    else cur[s] = v === null ? null : canonical(v, o.os);
    if (Object.keys(cur).length) next[c] = cur;
    else delete next[c];
  };
  if (moveFrom) set(moveFrom.cmd, moveFrom.slot, null);
  set(cmd, slot, chord);
  return next;
}

/** Back to the defaults, for one action or (no `cmd`) every one. */
export function resetTo(overrides: Overrides, cmd?: string): Overrides {
  if (!cmd) return {};
  const next = { ...overrides };
  delete next[cmd];
  return next;
}

// ---------------------------------------------------------------- recording: what a pressed chord would hit

export interface Reserved { chord: string; owner: string; note: string }

const TEXT = "Copy, paste and undo";
const BROWSER = "the Browser, when a Browser pane has focus";
const AGENT = "the Agent, when an Agent pane has focus";
const ARRANGE = "pane arrangement";
/**
 * The Ctrl+Alt keys (Frame.tsx `arrangeKey`), with what each does. They act on the focused pane, except Ctrl+Alt+M (switch the
 * runtime), which works with no pane focused. They are Ctrl+Alt on every platform and
 * deliberately not remappable (AltGr types characters on Windows; collaborative-sdk-and-accessibility.md § 6.2). This one list
 * feeds the ⌘/ sheet's Arrange rows and the reserved chords, so a key cannot be on one and missing from the other.
 */
export const ARRANGE_CHORDS: readonly { chord: string; does: string }[] = [
  { chord: "Ctrl+Alt+ArrowLeft", does: "Focus the pane to the left" },
  { chord: "Ctrl+Alt+ArrowRight", does: "Focus the pane to the right" },
  { chord: "Ctrl+Alt+Shift+ArrowLeft", does: "Move the pane left" },
  { chord: "Ctrl+Alt+Shift+ArrowRight", does: "Move the pane right" },
  { chord: "Ctrl+Alt+Shift+ArrowUp", does: "Move the pane up" },
  { chord: "Ctrl+Alt+Shift+ArrowDown", does: "Move the pane down" },
  { chord: "Ctrl+Alt+[", does: "Attach the pane beside the one on its left" },
  { chord: "Ctrl+Alt+]", does: "Attach the pane beside the one on its right" },
  { chord: "Ctrl+Alt+\\", does: "Split the pane" },
  { chord: "Ctrl+Alt+D", does: "Detach the pane to its own window" },
  { chord: "Ctrl+Alt+A", does: "Open the pane's view options" },
  { chord: "Ctrl+Alt+M", does: "Switch the runtime" },
];
/** Ctrl+Alt with Up or Down does nothing in Mini yet, but the chord stays reserved with the rest of the group. */
const ARRANGE_SPARE: readonly string[] = ["Ctrl+Alt+ArrowUp", "Ctrl+Alt+ArrowDown"];
/** Keys Mini cannot take: the system's, every app's text editing, and Mini's own keys that are not in the action list. */
export function reservedChords(os: Os): Reserved[] {
  const r = (chord: string, owner: string, note: string): Reserved => ({ chord: canonical(chord, os) ?? chord, owner, note });
  const text = ["Mod+C", "Mod+V", "Mod+X", "Mod+A", "Mod+Z", "Mod+Shift+Z", ...(os === "mac" ? [] : ["Mod+Y"])].map((c) => r(c, TEXT, "Every text field uses it."));
  const browser = ["Mod+T", "Mod+Shift+T", "Mod+Shift+N", "Mod+Shift+P", "Mod+L", "Mod+F", "Mod+R", "Mod+D", "Mod+[", "Mod+]", "Mod+=", "Mod+-", "Mod+0", "Mod+Alt+R", "Mod+Shift+R", "Mod+Shift+C", "Mod+Shift+[", "Mod+Shift+]", "F12", os === "mac" ? "Mod+Alt+I" : "Mod+Shift+I", "Mod+Alt+K", "Mod+Alt+Shift+T", "Mod+Alt+Shift+C", "Mod+Alt+Shift+S", "Mod+Shift+B", "Mod+Enter", ...(os === "mac" ? ["Mod+Alt+T"] : [])]
    .map((c) => r(c, BROWSER, "Mini does not change another app's keys."));
  // Dictation (`DICTATE_CHORD`, apps/agent/src/ui/shadesModel.ts). The Agent's other Shift keys are Mini's own defaults too, so they are not listed.
  const agent = [r("Mod+Shift+J", AGENT, "Mini does not change another app's keys.")];
  const arrange = [...ARRANGE_CHORDS.map((c) => c.chord), ...ARRANGE_SPARE].map((c) => r(c, ARRANGE, "Ctrl and Alt with a key moves panes."));
  const workspace = ["Alt+Shift+ArrowLeft", "Alt+Shift+ArrowRight"].map((c) => r(c, "workspace switching", "It switches workspaces outside text fields."));
  const sys = os === "mac"
    ? [["Mod+Q", "Quit"], ["Mod+H", "Hide"], ["Mod+Alt+H", "Hide others"], ["Mod+M", "Minimize"], ["Mod+Tab", "Switch apps"], ["Mod+Space", "Spotlight"], ["Mod+`", "Switch windows"], ["Mod+Shift+3", "Screenshot"], ["Mod+Shift+4", "Screenshot"], ["Mod+Shift+5", "Screenshot"], ["Ctrl+Mod+Q", "Lock screen"], ["Ctrl+Space", "Input source"], ["Ctrl+Mod+Space", "Emoji and symbols"], ["Mod+Alt+Escape", "Force quit"], ["Ctrl+ArrowLeft", "Mission Control"], ["Ctrl+ArrowRight", "Mission Control"], ["Ctrl+ArrowUp", "Mission Control"], ["Ctrl+ArrowDown", "App windows"]]
    : os === "windows"
      ? [["Alt+F4", "Close window"], ["Alt+Tab", "Switch windows"], ["Mod+Escape", "Start menu"], ["Mod+Shift+Escape", "Task Manager"], ["Mod+Alt+Delete", "Security options"], ...["W", "X", "P", "O", "T", "Y", "D", "N", "L"].map((k) => [`Hyper+${k}`, "Office apps"])]
      : [["Alt+F4", "Close window"], ["Alt+Tab", "Switch windows"], ["Alt+Shift+Tab", "Switch windows"], ["Alt+`", "Switch windows of one app"], ["Alt+F1", "App menu"], ["Alt+F2", "Run a command"], ["Alt+F3", "Window menu"], ["Alt+F7", "Move window"], ["Alt+F8", "Resize window"], ["Alt+Space", "Window menu or search"], ["Mod+Alt+T", "Terminal"], ["Mod+Alt+Delete", "Log out"], ["Mod+Alt+L", "Lock screen"], ["Mod+Shift+U", "Unicode entry (GTK and IBus)"]];
  const sysName = os === "mac" ? "macOS" : os === "windows" ? "Windows" : "your desktop";
  return [...sys.map(([c, what]) => r(c, sysName, `${what}. The system gets it before Mini does.`)), ...text, ...browser, ...agent, ...arrange, ...workspace];
}

export type Check =
  | { kind: "ok"; chord: string }
  | { kind: "same"; chord: string }
  | { kind: "invalid"; reason: string }
  | { kind: "reserved"; chord: string; owner: string; note: string }
  /** `kept`: that one stays where it is (a key every app shares, or one of Mini's own that works inside apps), so it can only be left alone. */
  | { kind: "taken"; chord: string; by: { cmd: string; slot: Slot }; kept?: true };

const superKept = (c: string, os: Os): Reserved => ({ chord: c, owner: os === "windows" ? "Windows" : "your desktop", note: os === "windows" ? "The system keeps the Windows and Super key chords." : "The desktop keeps the Super key for its own shortcuts." });
/** Keys that move, confirm or delete: alone they are never a shortcut. */
const MOVES = new Set(["Space", "Enter", "Tab", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/** `checkChord` for a key of an app's own: it works in that app only, so another app's key is no clash, and a key that was a plain letter may be one again. */
function checkAppChord(c: string, parsed: Chord, cmd: string, overrides: Overrides, o: BindOpts): Check {
  const at = appKeyOf(cmd);
  const def = canonical(defaultKeyOf(cmd, "key", o.os) ?? "", o.os);
  const was = def ? parseChord(def) : null;
  if (!at || !was || at.row.fixed) return { kind: "invalid", reason: "This key cannot be changed." };
  if (c === bindingOf(overrides, cmd, "key", o)) return { kind: "same", chord: c };
  const main = o.os === "mac" ? "⌘ or ⌃" : "Ctrl";
  const held = parsed.mods.some((m) => m !== "Shift"), wasHeld = was.mods.some((m) => m !== "Shift");
  if (parsed.mods.includes("Hyper")) return { kind: "invalid", reason: "The Hyper key is for Mini's own actions. Pick another key." };
  if (parsed.key === "Escape") return { kind: "invalid", reason: "Esc closes dialogs and menus everywhere. Pick another key." };
  if (c !== def && !/^F\d+$/.test(parsed.key)) {
    if (!held && wasHeld) return { kind: "invalid", reason: `Add ${main}, so typing never sets it off.` };
    if (!held && MOVES.has(parsed.key)) return { kind: "invalid", reason: "That key moves around or confirms. Pick a letter, or add " + main + "." };
    if (parsed.mods.includes("Alt") && !parsed.mods.some((m) => m === "Mod" || m === "Ctrl" || m === "Super") && !was.mods.includes("Alt")) return { kind: "invalid", reason: `${o.os === "mac" ? "⌥ on its own types characters" : "Alt with a key opens menus"}. Add ${main}.` };
  }
  if (c !== def) {
    const res = reservedChords(o.os).find((x) => x.chord === c && x.owner !== BROWSER && x.owner !== AGENT) ?? (o.os !== "mac" && parsed.mods.includes("Super") ? superKept(c, o.os) : undefined);
    if (res) return { kind: "reserved", ...res };
  }
  const other = appBindings(overrides, at.app, o.os).find((b) => b.chord === c && b.cmd !== cmd);
  if (other) return { kind: "taken", chord: c, by: { cmd: other.cmd, slot: "key" }, ...(appKeyOf(other.cmd)?.row.fixed ? { kept: true } : {}) };
  // Mini's own keys work inside an app too: the app would take this one from the whole window.
  const shell = c === def ? undefined : bindings(overrides, o).find((b) => b.chord === c);
  return shell ? { kind: "taken", chord: c, by: { cmd: shell.cmd, slot: shell.slot }, kept: true } : { kind: "ok", chord: c };
}

/**
 * What recording `chord` for `cmd`'s `slot` would do: fine, already its key, not a chord Mini takes, the system's or
 * another app's (explained, never taken), or held by another action (offer to move it here or pick another).
 */
export function checkChord(chord: string, cmd: string, slot: Slot, overrides: Overrides, o: BindOpts): Check {
  const c = canonical(chord, o.os);
  const parsed = c ? parseChord(c) : null;
  if (!c || !parsed) return { kind: "invalid", reason: "That key cannot start an action." };
  if (isAppKey(cmd)) return checkAppChord(c, parsed, cmd, overrides, o);
  const mods = new Set(parsed.mods);
  const fkey = /^F\d+$/.test(parsed.key);
  const main = o.os === "mac" ? "⌘ or ⌃" : "Ctrl";
  if (slot === "hyper" && !mods.has("Hyper")) return { kind: "invalid", reason: "A Hyper shortcut needs Hyper." };
  if (!fkey && (mods.size === 0 || (mods.size === 1 && mods.has("Shift")))) return { kind: "invalid", reason: `Add ${main} or Hyper, so typing never sets it off.` };
  if (!fkey && !mods.has("Hyper") && !mods.has("Mod") && !mods.has("Ctrl") && !mods.has("Super") && mods.has("Alt")) return { kind: "invalid", reason: o.os === "linux" ? "Alt on its own opens menus and moves windows. Add Ctrl or Hyper." : `${o.os === "mac" ? "⌥ on its own types characters, and holding it shows the command behind an action" : "Alt with a key opens menus"}. Add ${main} or Hyper.` };
  if (parsed.key === "Escape" && !mods.has("Hyper")) return { kind: "invalid", reason: "Esc closes dialogs and menus everywhere. Pick another key." };
  if (bindingOf(overrides, cmd, slot, o) === c) return { kind: "same", chord: c };
  const res = reservedChords(o.os).find((x) => x.chord === c) ?? (o.os !== "mac" && mods.has("Super") && !mods.has("Hyper") ? superKept(c, o.os) : undefined);
  // The key an action comes with can always be given back to it (Reopen closed pane shares the Browser's own).
  if (res && c !== canonical(defaultKeyOf(cmd, slot, o.os) ?? "", o.os)) return { kind: "reserved", ...res };
  const other = bindings(overrides, o).find((b) => b.chord === c && !(b.cmd === cmd && b.slot === slot));
  if (other) return { kind: "taken", chord: c, by: { cmd: other.cmd, slot: other.slot } };
  return { kind: "ok", chord: c };
}

// ---------------------------------------------------------------- the action catalog, by app

export interface CatalogEntry {
  /** The command it runs (`runCommand` name), `open:<appId>` to open an app, or `row:<id>` to press a row of the launcher. */
  cmd: string;
  title: string;
  sub?: string;
  keywords: string[];
  /** The heading it is listed under: Mini's own areas first, then one heading per app. */
  group: string;
  /** Where its Hyper chord appears on the map of the window. */
  target: MapTarget;
  /** The app whose own key it is. */
  app?: string;
  /** Listed, and not changeable. */
  fixed?: true;
}

export type MapTarget = { kind: "window" } | { kind: "sidebar" } | { kind: "band" } | { kind: "pane"; index: number };

export interface CommandLike { name: string; title: string; sub?: string; keywords?: string[] }

/** Commands the shell has keys for that the bar does not list (they would crowd it), and a stable title for the few it lists twice. */
export const EXTRA_COMMANDS: CommandLike[] = [
  { name: "togglePalette", title: "Open the bar", sub: "Search every action, app and setting", keywords: ["palette", "command", "bar", "search"] },
  { name: "openLauncher", title: "All apps", sub: "Every installed app", keywords: ["apps", "launcher"] },
  { name: "openSettings", title: "Open Settings", sub: "Every setting, with search", keywords: ["settings", "preferences"] },
  { name: "openShortcuts", title: "Keyboard shortcuts", sub: "The map of every key that works where you are", keywords: ["keys", "shortcuts", "help", "map", "cheat sheet"] },
  { name: "toggleSidebar", title: "Show or hide the sidebar", keywords: ["sidebar", "hide", "show"] },
  { name: SIDEBAR_GO, title: "Go to the sidebar", sub: "Then the arrow keys and Enter; the same key goes back", keywords: ["sidebar", "side bar", "focus", "keyboard", "tabs", "list"] },
  { name: TOAST_GO, title: "Go to the notification", sub: "To its Undo or other button; the same key goes back", keywords: ["notification", "toast", "undo", "focus", "keyboard"] },
  { name: "toggleAgent", title: "Show or hide the Agent", keywords: ["agent", "assistant", "chat"] },
  { name: LAST_APP, title: "Back to the last app", sub: "The app you were in before this one", keywords: ["switch app", "open apps", "last app", "previous", "recent"] },
  { name: BARS_PICKER, title: "Sidebar and top bar…", sub: "Full, slim or hidden, and the ones you keep", keywords: ["bars", "slim", "hide top bar", "hide sidebar", "icons only"] },
  { name: CALM_VIEW, title: "Calm view", sub: "Only your apps, with no bars", keywords: ["zen", "calm", "focus", "full screen", "distraction free"] },
  { name: SWITCH_APPS, title: "Switch apps", sub: "Every open app with a picture, your pairs, and where you've been", keywords: ["switch app", "app switcher", "overview", "alt tab", "previews", "pairs"] },
  { name: TRAIL_BACK, title: "Back to where you were", sub: "The place before this one, in any app", keywords: ["back", "previous", "history", "where was I"] },
  { name: TRAIL_FORWARD, title: "Forward again", sub: "After going back", keywords: ["forward", "next", "history"] },
  { name: GO_TO_OPEN, title: "Go to something open", sub: "Every open view, the one used last first", keywords: ["switch app", "open apps", "open views", "switcher", "go to"] },
  { name: NEXT_APP, title: "Next open app", sub: "In the sidebar's order", keywords: ["switch app", "open apps"] },
  { name: PREV_APP, title: "Previous open app", sub: "In the sidebar's order", keywords: ["switch app", "open apps"] },
  { name: "focusMode", title: "Focus mode", sub: "Hide the sidebar to give panes the room", keywords: ["focus", "zen"] },
  { name: "peekSidebar", title: "Peek at sidebar", keywords: ["peek", "sidebar"] },
  { name: "toggleToolsPanel", title: "Show or hide side panel", sub: "The panel on the right of the window", keywords: ["side panel", "inspector", "tools", "right sidebar"] },
  { name: "toggleSidePanels", title: "Hide side panels (full view)", sub: "Give the view the whole window", keywords: ["fullscreen", "zen", "focus", "hide ui"] },
  { name: "layoutColumns.1", title: "One pane", keywords: ["pane", "layout", "columns"] },
  { name: "layoutColumns.2", title: "Two panes", keywords: ["pane", "layout", "columns", "split"] },
  { name: "layoutColumns.3", title: "Three panes", keywords: ["pane", "layout", "columns", "split"] },
  { name: "closeView", title: "Close view", keywords: ["close", "tab", "view"] },
  { name: "pane.focusNext", title: "Focus the next pane", keywords: ["pane", "focus", "next", "switch"] },
  { name: "pane.focusPrevious", title: "Focus the previous pane", keywords: ["pane", "focus", "previous", "back", "switch"] },
  { name: "layoutEdit.toggle", title: "Edit layout", keywords: ["layout", "edit"] },
  { name: "toggleSkin", title: "Fill window (Full skin)", keywords: ["full", "skin", "fill"] },
  { name: "commons.toggle", title: "Show panes standing around you, or go back", sub: "Panes standing around you (Labs)", keywords: ["commons", "stand", "around me", "turn", "labs"] },
  ...Array.from({ length: WORKSPACE_JUMPS }, (_, i) => ({ name: workspaceGoCommand(i + 1), title: `Workspace ${i + 1}`, sub: `Switch to workspace ${i + 1} in the switcher`, keywords: ["workspace", "switch", "jump", "number", String(i + 1)] })),
  ...Array.from({ length: PANE_KEYS }, (_, i) => ({ name: paneFocusCommand(i + 1), title: `Focus pane ${i + 1}`, sub: `Move the keyboard to pane ${i + 1}`, keywords: ["pane", "focus", "go to", String(i + 1)] })),
];

const GROUP_ORDER = ["The bar and Mini", "Panes", "Layout", "Workspaces", "Windows", "Voice and page selection", "More"];
export function groupOf(name: string): string {
  if (/^(pane\.|closeView$|detachPane$|openAsApp$|reloadView$)/.test(name)) return "Panes";
  if (/^(layout|arrange\.|zoomout\.|commons\.|stage|toggleSkin$|saveLayout$|saveRecipe$|focusMode$|bars\.|spaces\.|peekSidebar$|toggleToolsPanel$|toggleSidePanels$|moveToolsPanel$|toggleSidebar$|sidebar\.go$|toggleAgent$|quickStyle\.)/.test(name)) return "Layout";
  if (/^(workspace|newFromKit$|publishKit$|reviewKitUpdate$|rooms\.)/.test(name)) return "Workspaces";
  if (/^(openWindows$|closeWindow$|layoutLab$)/.test(name)) return "Windows";
  if (/^(voice$|lasso\.)/.test(name)) return "Voice and page selection";
  if (/^(togglePalette$|openPalette$|openApps$|openapps\.|trail\.|openLauncher$|openSettings$|openShortcuts$|openInbox$|openBuilder$|openMenubar$|widgetglance\.|toggleTheme$|lockMini$|toasts\.go$)/.test(name)) return "The bar and Mini";
  return "More";
}

function targetOf(name: string): MapTarget {
  const pane = /^pane\.focus\.(\d+)$/.exec(name);
  if (pane) return { kind: "pane", index: Number(pane[1]) };
  if (/^(toggleSidebar$|sidebar\.go$|focusMode$|peekSidebar$|bars\.|spaces\.|rooms\.|openapps\.|workspace)/.test(name)) return { kind: "sidebar" };
  if (/^(togglePalette$|openPalette$|voice$|quickStyle\.|openInbox$|toggleAgent$|openShortcuts$|openSettings$)/.test(name)) return { kind: "band" };
  return { kind: "window" };
}

/**
 * The page's list: every command the bar lists that the shell can run by name (`runnable`), the shell's keyed commands
 * the bar leaves out, then "Open" for each app under the app's name. One row per command, in a stable order.
 */
export function buildCatalog(palette: readonly CommandLike[], runnable: (name: string) => boolean, apps: readonly { id: string; name: string }[]): CatalogEntry[] {
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  const extraByName = new Map(EXTRA_COMMANDS.map((c) => [c.name, c]));
  for (const c of [...EXTRA_COMMANDS, ...palette]) {
    if (seen.has(c.name) || !runnable(c.name)) continue;
    seen.add(c.name);
    const own = extraByName.get(c.name) ?? c;
    out.push({ cmd: c.name, title: own.title, sub: own.sub, keywords: own.keywords ?? [], group: groupOf(c.name), target: targetOf(c.name) });
  }
  out.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  for (const a of [...apps].sort((x, y) => x.name.localeCompare(y.name))) {
    out.push({ cmd: `open:${a.id}`, title: `Open ${a.name}`, sub: "In a pane", keywords: [a.name, a.id, "app", "open"], group: a.name, target: { kind: "window" } });
  }
  return out;
}

/** The keys of the apps' own, for the apps that are here: each app's rows go under its name, after "Open <app>". */
export function appEntries(apps: readonly { id: string; name: string }[]): CatalogEntry[] {
  return [...apps].sort((x, y) => x.name.localeCompare(y.name)).flatMap((a) => (Object.hasOwn(APP_KEYS, a.id) ? APP_KEYS[a.id]! : []).map((r): CatalogEntry => ({
    cmd: appKeyCommand(a.id, r.id), title: r.title, ...(r.note ? { sub: r.note } : {}), keywords: [a.name, ...(r.words ? [r.words] : [])], group: a.name, target: { kind: "window" }, app: a.id, ...(r.fixed ? { fixed: true as const } : {}),
  })));
}

/**
 * Keys nothing uses yet for `cmd`, near the one that was wanted: the same key with other modifiers first, then letters of its name
 * with the modifiers its own key has. At most `n`.
 */
export function freeChords(cmd: string, title: string, wanted: string, overrides: Overrides, o: BindOpts, n = 3): string[] {
  const w = parseChord(wanted), def = parseChord(defaultKeyOf(cmd, "key", o.os) ?? "Mod+K");
  if (!w) return [];
  const bare = isAppKey(cmd) && !def?.mods.some((m) => m !== "Shift");
  const holds: Mod[][] = [...(bare ? [[], ["Shift"]] as Mod[][] : []), ["Mod"], ["Mod", "Shift"], ...(o.os === "mac" ? [["Ctrl", "Mod"], ["Ctrl", "Shift"]] as Mod[][] : []), ["Mod", "Alt"], ["Mod", "Alt", "Shift"]];
  const letters = [...new Set(title.toUpperCase().replace(/[^A-Z]/g, ""))];
  const tries = [...holds.map((m) => [...m, w.key]), ...letters.flatMap((l) => holds.slice(0, bare ? 2 : 3).map((m) => [...m, l]))];
  const out: string[] = [];
  for (const t of tries) {
    const c = checkChord(t.join("+"), cmd, "key", overrides, o);
    if (c.kind !== "ok" || out.includes(c.chord)) continue;
    // One of Mini's own keys is no use where an app takes it first.
    if (!isAppKey(cmd) && appKeysOn(c.chord, overrides, o.os).length) continue;
    out.push(c.chord);
    if (out.length === n) break;
  }
  return out;
}

/** "Find an action": rows whose title, words, group or current chord match every word typed. */
export function findActions(list: readonly CatalogEntry[], query: string, chordText: (cmd: string) => string = () => ""): CatalogEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((e) => {
    const hay = [e.title, e.sub ?? "", e.group, ...e.keywords, chordText(e.cmd)].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Group rows under their headings, keeping the list's order. */
export function groupCatalog(list: readonly CatalogEntry[]): [string, CatalogEntry[]][] {
  const out = new Map<string, CatalogEntry[]>();
  for (const e of list) out.set(e.group, [...(out.get(e.group) ?? []), e]);
  return [...out];
}

// ---------------------------------------------------------------- the map of this window

export interface MapLabel { cmd: string; title: string; chord: string; target: MapTarget }

/**
 * The labels the Hyper map draws: every Hyper chord in use, on the part of the window it acts on. A pane chord appears
 * only for a pane the window has (`panes`: how many there are now), so in a three-pane room Hyper+3 appears and Hyper+4 does not.
 */
export function mapLabels(list: readonly Binding[], catalog: readonly CatalogEntry[], panes: number): MapLabel[] {
  const byCmd = new Map(catalog.map((e) => [e.cmd, e]));
  const out: MapLabel[] = [];
  const seen = new Set<string>();
  for (const b of list) {
    if (!b.chord.startsWith("Hyper+") || seen.has(b.chord)) continue;
    const e = byCmd.get(b.cmd);
    const target = e?.target ?? targetOf(b.cmd);
    if (target.kind === "pane" && target.index > panes) continue;
    seen.add(b.chord);
    out.push({ cmd: b.cmd, title: e?.title ?? EXTRA_COMMANDS.find((c) => c.name === b.cmd)?.title ?? b.cmd, chord: b.chord, target });
  }
  return out;
}

/** The OS from the kit's platform name. */
export const osOf = (p: string): Os => (p === "mac" || p === "ios" ? "mac" : p === "windows" ? "windows" : "linux");
