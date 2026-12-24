// The voice shortcut as an accelerator string (docs/research/hyper-key.md); shared by the shell and the Voice app (`@mini/sdk/shortcut`): modifiers and one physical key, e.g.
// `Mod+Shift+Space`, `Ctrl+Alt+Shift+Super+KeyM`. `Mod` is ⌘ on macOS and Ctrl elsewhere, so one saved value works on both.
// The key is a physical code (`KeyM`, not `m`), so it does not move with the keyboard layout. A shortcut needs a modifier (a bare
// letter would swallow typing in every other view); only the function keys may stand alone. Nothing here touches the DOM.
export type Shortcut = string;
export const DEFAULT_SHORTCUT: Shortcut = "Mod+Shift+Space";

export interface Parsed { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; code: string }
export type Platform = "mac" | "windows" | "linux";

export function detectPlatform(): Platform {
  const n = typeof navigator === "undefined" ? undefined : navigator;
  const s = `${(n as unknown as { userAgentData?: { platform?: string } } | undefined)?.userAgentData?.platform ?? n?.platform ?? ""} ${n?.userAgent ?? ""}`.toLowerCase();
  return /mac|iphone|ipad/.test(s) ? "mac" : /win/.test(s) ? "windows" : "linux";
}

const CODE = /^(Key[A-Z]|Digit\d|F([1-9]|1\d|2[0-4])|Space|Enter|Tab|Backspace|Escape|Arrow(Up|Down|Left|Right)|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote|Numpad[A-Za-z0-9]+|Home|End|PageUp|PageDown|Insert|Delete)$/;
const FKEY = /^F([1-9]|1\d|2[0-4])$/;
const MODS: Record<string, "ctrl" | "alt" | "shift" | "meta" | "mod"> = {
  ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt", shift: "shift",
  super: "meta", meta: "meta", cmd: "meta", command: "meta", win: "meta", windows: "meta", mod: "mod", cmdorctrl: "mod", commandorcontrol: "mod",
};
/** Characters people type in an accelerator → physical codes (`M` → `KeyM`, `1` → `Digit1`). */
function toCode(k: string): string | null {
  if (CODE.test(k)) return k;
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^\d$/.test(k)) return `Digit${k}`;
  if (/^f\d{1,2}$/i.test(k)) { const c = k.toUpperCase(); return FKEY.test(c) ? c : null; }
  const alias: Record<string, string> = { space: "Space", enter: "Enter", return: "Enter", esc: "Escape", escape: "Escape", tab: "Tab", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
  const name = k.toLowerCase();
  return Object.hasOwn(alias, name) ? (alias[name] ?? null) : null; // own names only: "constructor" is not a key
}

/** Parse an accelerator; null when it is not one. `mac` decides what `Mod` means. */
export function parseAccelerator(s: unknown, mac = detectPlatform() === "mac"): Parsed | null {
  if (typeof s !== "string" || !s || s.length > 64) return null;
  const parts = s.split("+").map((p) => p.trim());
  if (parts.some((p) => !p)) return null;
  const key = parts[parts.length - 1]!;
  const out: Parsed = { ctrl: false, alt: false, shift: false, meta: false, code: "" };
  for (const m of parts.slice(0, -1)) {
    const name = m.toLowerCase();
    const k = Object.hasOwn(MODS, name) ? MODS[name] : undefined;
    if (!k) return null;
    if (k === "mod") { if (mac) out.meta = true; else out.ctrl = true; } else out[k] = true;
  }
  const code = toCode(key);
  if (!code) return null;
  out.code = code;
  return out;
}

export type Verdict = { ok: true; warn?: string } | { ok: false; reason: string };
const OFFICE = new Set(["KeyW", "KeyT", "KeyY", "KeyO", "KeyP", "KeyD", "KeyL", "KeyX", "KeyN", "Space"]);
const NOT_TYPING = (code: string) => !/^(Key|Digit|Numpad|Minus|Equal|Bracket|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)/.test(code);

/** Is this a shortcut we accept and register on this platform? Rejections explain themselves in a sentence for the person. */
export function judge(p: Parsed | null, platform: Platform = detectPlatform()): Verdict {
  if (!p) return { ok: false, reason: "That is not a shortcut." };
  const mods = [p.ctrl, p.alt, p.shift, p.meta].filter(Boolean).length;
  if (!mods && !FKEY.test(p.code)) return { ok: false, reason: `Add a modifier key (Ctrl, Alt, Shift or the ${platform === "windows" ? "Windows key" : "system key"}). A shortcut without one would swallow typing.` };
  if (platform === "windows" && p.code === "F12") return { ok: false, reason: "Windows keeps F12 for debuggers. Choose another key." };
  if (platform === "windows" && p.ctrl && p.alt && p.shift && p.meta && OFFICE.has(p.code)) return { ok: false, reason: "Windows uses that combination to open Microsoft 365. Choose another key." };
  if (platform === "windows" && p.meta) return { ok: true, warn: "Windows reserves many shortcuts with the Windows key; if this one does nothing, choose another." };
  if (!p.ctrl && !p.meta && !FKEY.test(p.code) && !NOT_TYPING(p.code) && (platform === "mac" ? true : !p.alt)) {
    return { ok: true, warn: `With only Shift${platform === "mac" ? " or Option" : ""} held this key can type a character. Add ${platform === "mac" ? "Ctrl or the system key" : "Ctrl or Alt"}.` };
  }
  return { ok: true };
}

/** The canonical string for a parsed shortcut (`Ctrl+Alt+Shift+Super+KeyM`). `Mod` is not kept: a saved value names the keys. */
export function serialize(p: Parsed): Shortcut {
  return [p.ctrl && "Ctrl", p.alt && "Alt", p.shift && "Shift", p.meta && "Super", p.code].filter(Boolean).join("+");
}

/** The saved value if it is a valid shortcut here, else the default. */
export function readShortcut(v: unknown, platform: Platform = detectPlatform()): Shortcut {
  const p = parseAccelerator(v, platform === "mac");
  return p && judge(p, platform).ok ? (v as string) : DEFAULT_SHORTCUT;
}

type KeyLike = Pick<KeyboardEvent, "code" | "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/** The key went down with exactly the shortcut's modifiers (extra ones mean a different shortcut). */
export function isDown(e: KeyLike, s: Shortcut, mac = detectPlatform() === "mac"): boolean {
  const p = parseAccelerator(s, mac);
  return !!p && e.code === p.code && e.ctrlKey === p.ctrl && e.altKey === p.alt && e.shiftKey === p.shift && e.metaKey === p.meta;
}

/** The release: the main key, or one of the shortcut's modifiers going up first. */
export function isUp(e: KeyLike, s: Shortcut, mac = detectPlatform() === "mac"): boolean {
  const p = parseAccelerator(s, mac);
  if (!p) return false;
  if (e.code === p.code) return true;
  if (p.alt && (e.key === "Alt" || e.code.startsWith("Alt"))) return true;
  if (p.ctrl && (e.key === "Control" || e.code.startsWith("Control"))) return true;
  if (p.shift && (e.key === "Shift" || e.code.startsWith("Shift"))) return true;
  if (p.meta && (e.key === "Meta" || e.code.startsWith("Meta") || e.code.startsWith("OS"))) return true;
  return false;
}

/** What the recorder stores for a key press: null while only modifiers are held (it waits for a real key). */
export function recordKey(e: KeyLike): Parsed | null {
  if (/^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(e.code) || ["Control", "Alt", "Shift", "Meta", "AltGraph", "OS", "Hyper", "Super"].includes(e.key)) return null;
  if (!CODE.test(e.code)) return null;
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, code: e.code };
}

const KEYNAME: Record<string, string> = { Space: "Space", Enter: "Enter", Escape: "Esc", Backspace: "Delete", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", Backquote: "`", BracketLeft: "[", BracketRight: "]" };
// macOS prints "delete" on the Backspace key, so there the forward Delete key is ⌦; elsewhere Backspace keeps its own name.
// Either way the two keys never read the same.
const keyName = (code: string, mac = false) => (code === "Backspace" && !mac ? "Backspace" : code === "Enter" && mac ? "Return" : code === "Delete" && mac ? "⌦" : KEYNAME[code] ?? code.replace(/^Key/, "").replace(/^Digit/, ""));

/** How to show it: `⇧⌘Space` on macOS, `Ctrl+Shift+Space` elsewhere, and `✦M` when all four modifiers are held. */
export function shortcutLabel(s: Shortcut, platform: Platform | boolean = detectPlatform()): string {
  const plat: Platform = platform === true ? "mac" : platform === false ? "linux" : platform;
  const p = parseAccelerator(s, plat === "mac");
  if (!p) return String(s);
  const k = keyName(p.code, plat === "mac");
  if (p.ctrl && p.alt && p.shift && p.meta) return `✦${plat === "mac" ? "" : " "}${k}`;
  if (plat === "mac") return `${p.ctrl ? "⌃" : ""}${p.alt ? "⌥" : ""}${p.shift ? "⇧" : ""}${p.meta ? "⌘" : ""}${k}`;
  return [p.ctrl && "Ctrl", p.alt && "Alt", p.shift && "Shift", p.meta && (plat === "windows" ? "Win" : "Super"), k].filter(Boolean).join("+");
}

/** For the native registration: the string `global-hotkey` / the desktop parses (`Control+Alt+Shift+Super+KeyM`). */
export function nativeAccelerator(s: Shortcut, mac = detectPlatform() === "mac"): string | null {
  const p = parseAccelerator(s, mac);
  return p ? [p.ctrl && "Control", p.alt && "Alt", p.shift && "Shift", p.meta && "Super", p.code].filter(Boolean).join("+") : null;
}

/** The three desktop platforms in the order the recorder lists them (flow VOI-08's "How each platform says it"). */
export const PLATFORM_NAMES: ReadonlyArray<{ platform: Platform; name: string }> = [
  { platform: "mac", name: "macOS" }, { platform: "windows", name: "Windows" }, { platform: "linux", name: "Linux" },
];

/**
 * How one saved shortcut reads on each platform (flow VOI-08): `⇧⌘Space` on macOS, `Shift+Win+Space` on Windows. The saved
 * value names the keys, so this is what the same setting means on another computer you sign in to. Null when it is not a shortcut.
 */
export function platformLabels(s: Shortcut): { platform: Platform; name: string; label: string }[] | null {
  if (!parseAccelerator(s, false)) return null;
  return PLATFORM_NAMES.map((p) => ({ ...p, label: shortcutLabel(s, p.platform) }));
}

/** The line after a new talk shortcut is saved (flow VOI-08): "Saved. Hold ⇧⌘Space and speak to try it." */
export const savedShortcutLine = (s: Shortcut, platform: Platform = detectPlatform()): string => `Saved. Hold ${shortcutLabel(s, platform)} and speak to try it.`;
