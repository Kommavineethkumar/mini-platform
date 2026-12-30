// Platform helpers: which OS the page runs on, how its shortcuts are written (⌘K on Apple devices, Ctrl+K elsewhere),
// and whether the main pointer is a mouse or a finger. Applied as <html data-platform="mac|ios|windows|linux|android|other">
// and <html data-pointer="fine|coarse"> so CSS can follow the platform without script.
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).

export type PlatformKind = "mac" | "ios" | "windows" | "linux" | "android" | "other";

interface NavigatorLike {
  platform?: string;
  userAgent?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string };
}

function nav(): NavigatorLike | undefined {
  try { return typeof navigator === "undefined" ? undefined : (navigator as unknown as NavigatorLike); } catch { return undefined; }
}

/** The platform the page runs on. Reads User-Agent Client Hints first, then `navigator.platform`, then the UA string. */
export function platformKind(n: NavigatorLike | undefined = nav()): PlatformKind {
  if (!n) return "other";
  const hint = String(n.userAgentData?.platform ?? "").toLowerCase();
  const plat = String(n.platform ?? "").toLowerCase();
  const ua = String(n.userAgent ?? "").toLowerCase();
  if (hint.includes("android") || ua.includes("android")) return "android";
  if (/iphone|ipad|ipod/.test(plat) || /iphone|ipad|ipod/.test(ua)) return "ios";
  // iPadOS reports itself as a Mac; only a real Mac has no touch screen.
  if (hint.includes("mac") || plat.startsWith("mac") || plat === "darwin" || (!plat && ua.includes("mac os"))) return (n.maxTouchPoints ?? 0) > 1 ? "ios" : "mac";
  if (hint.includes("win") || plat.startsWith("win") || ua.includes("windows")) return "windows";
  if (hint.includes("linux") || hint.includes("chrome os") || plat.includes("linux") || plat.includes("x11") || ua.includes("linux") || ua.includes("cros")) return "linux";
  return "other";
}

/** Apple platforms write shortcuts with ⌘ ⌥ ⇧ ⌃ and no separators. */
export const isApplePlatform = (p: PlatformKind = platformKind()): boolean => p === "mac" || p === "ios";

/** The primary modifier as people read it: "⌘" on Apple devices, "Ctrl" elsewhere. */
export const modKey = (p: PlatformKind = platformKind()): string => (isApplePlatform(p) ? "⌘" : "Ctrl");

/** The Enter key as a sentence names it: "Return" on Apple devices, "Enter" elsewhere ("Press Enter to copy it"). */
export const enterWord = (p: PlatformKind = platformKind()): string => (isApplePlatform(p) ? "Return" : "Enter");

type Mod = "ctrl" | "alt" | "shift" | "mod" | "super";
const APPLE_MODS: Record<Mod, string> = { ctrl: "⌃", alt: "⌥", shift: "⇧", mod: "⌘", super: "⌘" };
const otherMods = (p: PlatformKind): Record<Mod, string> => ({ ctrl: "Ctrl", alt: "Alt", shift: "Shift", mod: "Ctrl", super: p === "windows" ? "Win" : "Super" });
// Apple's order is ⌃⌥⇧⌘; Windows and Linux write Win+Ctrl+Alt+Shift.
const APPLE_ORDER: Mod[] = ["ctrl", "alt", "shift", "mod", "super"];
const OTHER_ORDER: Mod[] = ["super", "mod", "ctrl", "alt", "shift"];

const KEY_NAMES: Record<string, [apple: string, other: string]> = {
  enter: ["↵", "Enter"], return: ["↵", "Enter"], escape: ["Esc", "Esc"], esc: ["Esc", "Esc"], tab: ["⇥", "Tab"],
  backspace: ["⌫", "Backspace"], delete: ["⌦", "Del"], del: ["⌦", "Del"], space: ["Space", "Space"],
  arrowup: ["↑", "↑"], up: ["↑", "↑"], arrowdown: ["↓", "↓"], down: ["↓", "↓"], arrowleft: ["←", "←"], left: ["←", "←"], arrowright: ["→", "→"], right: ["→", "→"],
  backslash: ["\\", "\\"], slash: ["/", "/"], comma: [",", ","], period: [".", "."], plus: ["+", "+"],
};

function modOf(part: string): Mod | null {
  const p = part.toLowerCase();
  if (p === "mod" || p === "cmdorctrl" || p === "commandorcontrol" || p === "cmd" || p === "command" || p === "⌘") return "mod";
  if (p === "meta" || p === "super" || p === "win") return "super";
  if (p === "ctrl" || p === "control" || p === "⌃") return "ctrl";
  if (p === "alt" || p === "option" || p === "opt" || p === "⌥") return "alt";
  if (p === "shift" || p === "⇧") return "shift";
  return null;
}

/**
 * A shortcut as people read it on this platform: `formatShortcut("Mod+K")` is "⌘K" on a Mac or iPad and "Ctrl+K" on
 * Windows, Linux and Android; `formatShortcut("Mod+Shift+A")` is "⇧⌘A" or "Ctrl+Shift+A". `Mod` (and `Cmd`) is ⌘ or
 * Ctrl; `Meta`, `Super` and `Win` are ⌘ on Apple devices, Win on Windows and Super on Linux. Keys: letters, digits,
 * Enter, Esc, Tab, Backspace, Delete, Space, arrows, Backslash, Slash, Comma, Period, or the character (`Mod+\\`).
 */
export function formatShortcut(shortcut: string, p: PlatformKind = platformKind()): string {
  const now = p === platformKind() ? movedTo(shortcut, p) : undefined;
  return now === null ? "no key" : writeShortcut(now ?? shortcut, p);
}

/** One spelling of a shortcut on `p`, so "Mod+Alt+Up" and "Alt+Mod+ArrowUp" are the same key. */
function sameKey(shortcut: string, p: PlatformKind): string {
  const written = writeShortcut(shortcut, p);
  return isApplePlatform(p) ? written : written.toLowerCase();
}

/**
 * The key a person moved `shortcut` to in Settings, null when they took it away, undefined when it is where it was. The SDK's
 * runtime leaves this app's moved keys on the window (sdk/js/src/appKeys.ts); Mini's own window has none, its keys follow another way.
 */
function movedTo(shortcut: string, p: PlatformKind): string | null | undefined {
  const moves = (globalThis as { __miniMovedKeys?: readonly (readonly [was: string, now: string | null])[] }).__miniMovedKeys;
  if (!moves?.length) return undefined;
  const key = sameKey(shortcut, p);
  return moves.find(([was]) => sameKey(was, p) === key)?.[1];
}

/** A key this app draws by itself ("C", "Shift+M", "⌘⇧D"), as the person has it now. Unchanged, it comes back as it was given. */
export function keyNow(shown: string, p: PlatformKind = platformKind()): string {
  const now = movedTo(shown.replace("↩", "Enter").replace(/^([⌃⌥⇧⌘]+)(.+)$/u, (_, mods: string, key: string) => [...mods, key].join("+")), p);
  return now === undefined ? shown : now === null ? "no key" : writeShortcut(now, p);
}

function writeShortcut(shortcut: string, p: PlatformKind): string {
  const apple = isApplePlatform(p);
  const names = apple ? APPLE_MODS : otherMods(p);
  // "Mod++" is Mod and the plus key; split on "+" that is not the last character.
  const parts = shortcut.trim().split(/\+(?!$)/).map((x) => x.trim()).filter(Boolean);
  const mods = new Set<Mod>();
  let key = "";
  for (const part of parts) {
    const m = modOf(part);
    if (m) mods.add(m);
    else key = part;
  }
  const named = KEY_NAMES[key.toLowerCase()];
  const k = named ? named[apple ? 0 : 1] : key.length === 1 ? key.toUpperCase() : key;
  const order = apple ? APPLE_ORDER : OTHER_ORDER;
  const labels = order.filter((m) => mods.has(m)).map((m) => names[m]);
  // "Mod" and "Ctrl" are the same key off Apple platforms: write it once.
  const unique = labels.filter((l, i) => labels.indexOf(l) === i);
  if (apple) return unique.join("") + k;
  return [...unique, k].filter(Boolean).join("+");
}

const SPOKEN: Record<string, [apple: string, other: string]> = {
  "⌘": ["Command", "Command"], "⌃": ["Control", "Control"], "⌥": ["Option", "Alt"], "⇧": ["Shift", "Shift"],
  "↵": ["Return", "Enter"], "⏎": ["Return", "Enter"], "⇥": ["Tab", "Tab"], "⌫": ["Delete", "Backspace"], "⌦": ["Forward delete", "Delete"],
  "⎋": ["Escape", "Escape"], "␣": ["Space", "Space"], "⇞": ["Page up", "Page up"], "⇟": ["Page down", "Page down"],
  "↑": ["Up arrow", "Up arrow"], "↓": ["Down arrow", "Down arrow"], "←": ["Left arrow", "Left arrow"], "→": ["Right arrow", "Right arrow"],
};
const SPOKEN_MARKS: Record<string, string> = { ",": "Comma", ".": "Period", "/": "Slash", "\\": "Backslash", ";": "Semicolon", "'": "Quote", "`": "Backquote", "[": "Left bracket", "]": "Right bracket", "-": "Minus", "=": "Equals", "+": "Plus" };

/** A shortcut that holds key glyphs, in words for a screen reader: "⇧⌘K" is "Shift Command K", "↵" is "Return" (or "Enter" off Apple devices). Undefined when there is no glyph to say. */
export function spokenKeys(keys: string | undefined, p: PlatformKind = platformKind()): string | undefined {
  if (!keys) return undefined;
  const at = isApplePlatform(p) ? 0 : 1;
  const words: string[] = [];
  let rest = "";
  let found = false;
  // What stands between glyphs is kept as it is, less the "+" that joined it to the next key; a mark on its own gets its name.
  const flush = (last: boolean) => {
    const t = rest.trim();
    rest = "";
    if (!t || (t === "+" && !last)) return;
    words.push(SPOKEN_MARKS[t] ?? (last ? t : t.replace(/\+$/, "")));
  };
  for (const c of keys) {
    const named = SPOKEN[c];
    if (!named) { rest += c; continue; }
    flush(false);
    found = true;
    words.push(named[at]);
  }
  flush(true);
  return found ? words.join(" ") : undefined;
}

/**
 * Words an app wrote for every computer ("⌘/Ctrl+Shift+Space", "⇧⌘Space by default"), with the keys this one has: unchanged
 * on Apple devices, "Ctrl+Shift+Space" elsewhere. For text from a manifest or a widget, which cannot ask where it is shown.
 */
export function localKeys(text: string, p: PlatformKind = platformKind()): string {
  if (isApplePlatform(p) || !/[⌃⌥⇧⌘]/.test(text)) return text;
  return text
    .replaceAll("⌘/Ctrl", "Ctrl")
    .replace(/[⌃⌥⇧⌘]+(?=\+)/g, (m) => (m === "⌘" ? otherMods(p).super : m))
    .replace(/([⌃⌥⇧⌘]+)(Space|Enter|[A-Z0-9])(?![a-z])/g, (_, mods: string, key: string) => formatShortcut([...mods, key].join("+"), p));
}

/** A tooltip with its shortcut: `shortcutTitle("Command palette", "Mod+K")` → "Command palette (⌘K)". */
export const shortcutTitle = (label: string, shortcut: string, p: PlatformKind = platformKind()): string => `${label} (${formatShortcut(shortcut, p)})`;

// The keys whose printed names differ between keyboards, as a sentence says them ("press Return", "hold Option").
const KEY_WORDS: Record<string, [apple: string, other: string]> = {
  enter: ["Return", "Enter"], return: ["Return", "Enter"], alt: ["Option", "Alt"], option: ["Option", "Alt"],
  mod: ["Command", "Ctrl"], ctrl: ["Control", "Ctrl"], control: ["Control", "Ctrl"], backspace: ["Delete", "Backspace"],
};

/** A key's name inside a sentence, as this keyboard prints it: `keyWord("Enter")` is "Return" on Apple devices and "Enter"
 *  elsewhere, `keyWord("Alt")` "Option" or "Alt", `keyWord("Mod")` "Command" or "Ctrl". A key with one name comes back as given. */
export const keyWord = (key: string, p: PlatformKind = platformKind()): string => KEY_WORDS[key.toLowerCase()]?.[isApplePlatform(p) ? 0 : 1] ?? key;

/** A press with the mouse and a key held: `keyClick("Alt")` is "Option-click" on a Mac and "Alt-click" elsewhere, `keyClick("Mod")` "⌘-click" or "Ctrl-click". */
export const keyClick = (mod: string, p: PlatformKind = platformKind()): string => `${modOf(mod) === "mod" ? modKey(p) : keyWord(mod, p)}-click`;

/** The system by name in a sentence ("while Windows asks for less motion"): "macOS", "Windows", or "your system" where there are many. */
export const systemName = (p: PlatformKind = platformKind()): string => (p === "mac" ? "macOS" : p === "windows" ? "Windows" : "your system");

/** What the system calls the app that shows a person's files: "Finder", "File Explorer", or "your file manager" where there are many. */
export const fileManagerName = (p: PlatformKind = platformKind()): string => (isApplePlatform(p) ? "Finder" : p === "windows" ? "File Explorer" : "your file manager");

/** Where a program's icon shows while it runs: "the Dock", "the taskbar", or "the app launcher" on Linux. */
export const dockName = (p: PlatformKind = platformKind()): string => (isApplePlatform(p) ? "the Dock" : p === "windows" ? "the taskbar" : "the app launcher");

/** The pad a laptop's fingers move the pointer on: "trackpad" on Apple devices, "touchpad" elsewhere. */
export const trackpadName = (p: PlatformKind = platformKind()): string => (isApplePlatform(p) ? "trackpad" : "touchpad");

// The modifiers as `aria-keyshortcuts` names them, in its order (Control, Alt, Shift, Meta).
type AriaMod = "Control" | "Alt" | "Shift" | "Meta";
const ARIA_ORDER: AriaMod[] = ["Control", "Alt", "Shift", "Meta"];
const ARIA_GLYPH_MODS: Record<string, AriaMod> = { "⌃": "Control", "⌥": "Alt", "⇧": "Shift", "⌘": "Meta" };
// A key as people read it (Mac glyphs, short words) and its `KeyboardEvent.key` name, which aria-keyshortcuts uses.
const ARIA_KEYS: Record<string, string> = {
  "↵": "Enter", "⏎": "Enter", enter: "Enter", return: "Enter", "⇥": "Tab", tab: "Tab", "⌫": "Backspace", backspace: "Backspace",
  "⌦": "Delete", del: "Delete", delete: "Delete", esc: "Escape", escape: "Escape", "⎋": "Escape", space: "Space", "␣": "Space",
  "↑": "ArrowUp", up: "ArrowUp", arrowup: "ArrowUp", "↓": "ArrowDown", down: "ArrowDown", arrowdown: "ArrowDown",
  "←": "ArrowLeft", left: "ArrowLeft", arrowleft: "ArrowLeft", "→": "ArrowRight", right: "ArrowRight", arrowright: "ArrowRight",
  pgup: "PageUp", pageup: "PageUp", "page up": "PageUp", "⇞": "PageUp", pgdn: "PageDown", pagedown: "PageDown", "page down": "PageDown", "⇟": "PageDown",
  home: "Home", end: "End", insert: "Insert", ins: "Insert",
  backslash: "\\", slash: "/", comma: ",", period: ".", plus: "Plus", "+": "Plus",
};

function ariaMod(part: string, apple: boolean): AriaMod | null {
  const p = part.toLowerCase();
  if (p === "mod" || p === "cmdorctrl" || p === "commandorcontrol") return apple ? "Meta" : "Control";
  if (p === "cmd" || p === "command" || p === "meta" || p === "super" || p === "win" || p === "⌘") return "Meta";
  if (p === "ctrl" || p === "control" || p === "⌃") return "Control";
  if (p === "alt" || p === "option" || p === "opt" || p === "⌥") return "Alt";
  if (p === "shift" || p === "⇧") return "Shift";
  return null;
}

// One key, or null when the words are not a key (a time, a count, "Alt-click"). With no modifier a lone digit is a count, not a key.
function ariaKey(word: string, withMods: boolean): string | null {
  const name = word.toLowerCase();
  const named = Object.hasOwn(ARIA_KEYS, name) ? ARIA_KEYS[name] : undefined;
  if (named) return named;
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(word)) return word.toUpperCase();
  if (/^[A-Za-z]$/.test(word)) return word.toUpperCase();
  if (/^[0-9]$/.test(word)) return withMods ? word : null;
  if (/^[!-/:-@[-`{-~]$/.test(word)) return word;
  return null;
}

/**
 * A shortcut as people read it, written for `aria-keyshortcuts`: "⇧⌘P" and "Ctrl+Shift+P" are "Shift+Meta+P" and
 * "Control+Shift+P", "K" is "K", "⌘," is "Meta+,", "Esc" is "Escape", "Hyper 3" is "Control+Alt+Shift+Meta+3". Undefined
 * for words that are not a key chord ("8 PM", "50%", "12", "Alt-click"), which stay words. `Mod` follows the platform.
 */
export function ariaKeyShortcuts(hint: string | undefined | null, p: PlatformKind = platformKind()): string | undefined {
  const text = (hint ?? "").trim();
  if (!text) return undefined;
  const mods = new Set<AriaMod>();
  let key: string | null;
  const hyper = /^hyper[ +](.+)$/i.exec(text);
  if (hyper) {
    for (const m of ARIA_ORDER) mods.add(m);
    key = ariaKey((hyper[1] ?? "").trim(), true);
  } else if (/^[⌃⌥⇧⌘]+(?:[^+]+|\+)$/u.test(text)) {
    // Apple's way: modifier glyphs, then the key, with no separators ("⌥⌘I", "⌘⇧D", "⌘↑", "⌘,").
    let rest = text;
    for (let m = ARIA_GLYPH_MODS[rest.charAt(0)]; m && rest.length > 1; m = ARIA_GLYPH_MODS[rest.charAt(0)]) {
      mods.add(m);
      rest = rest.slice(1);
    }
    key = ariaKey(rest.trim(), true);
  } else {
    // Everyone else's: "Ctrl+Shift+P", "Ctrl++" (Control and the plus key), or one key alone ("K", "F2", "Esc").
    const parts = text.split(/\+(?!$)/).map((x) => x.trim());
    const last = parts.pop() ?? "";
    for (const part of parts) {
      const m = ariaMod(part, isApplePlatform(p));
      if (!m) return undefined;
      mods.add(m);
    }
    key = ariaKey(last, mods.size > 0);
  }
  if (!key) return undefined;
  return [...ARIA_ORDER.filter((m) => mods.has(m)), key].join("+");
}

/** Is the platform's primary modifier held (⌘ on Apple devices, Ctrl elsewhere)? */
export const modPressed = (e: { metaKey?: boolean; ctrlKey?: boolean }, p: PlatformKind = platformKind()): boolean => (isApplePlatform(p) ? !!e.metaKey : !!e.ctrlKey);

/** "coarse" when the main pointer is a finger (phones, tablets, touch laptops in tablet mode), else "fine". */
export function pointerKind(): "coarse" | "fine" {
  try { return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? "coarse" : "fine"; } catch { return "fine"; }
}

/** Whether this view runs inside a frame of Mini's shell (`window.parent !== window`). When true, the shell already
 *  renders the app's name, view breadcrumb and window controls, so apps omit redundant duplicate headers. */
export function inShell(win: Window | undefined = typeof window === "undefined" ? undefined : window): boolean {
  try { return !!win && win.parent !== win; } catch { return false; }
}

/** Whether scrollbars take room in the page ("classic") or float over it ("overlay"), measured on a hidden box. */
function scrollbarKind(doc: Document, root: HTMLElement): "classic" | "overlay" {
  const box = doc.createElement("div");
  box.style.cssText = "position:absolute;visibility:hidden;width:60px;height:60px;overflow:scroll;scrollbar-width:auto";
  root.appendChild(box);
  const room = box.offsetWidth - box.clientWidth;
  box.remove();
  return room > 0 ? "classic" : "overlay";
}

/** Mark the document with its platform, pointer and shell host state (`html[data-platform]`, `html[data-pointer]`,
 *  `html[data-in-shell]`). Safe to call again. */
export function applyPlatform(doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  if (!el || typeof el.setAttribute !== "function") return;
  try {
    el.setAttribute("data-platform", platformKind());
    el.setAttribute("data-pointer", pointerKind());
    if (inShell()) el.setAttribute("data-in-shell", "true");
    else el.removeAttribute?.("data-in-shell");
    // Linux only: the desktop chooses between the two kinds (linux.css draws the classic ones).
    if (doc && platformKind() === "linux" && !el.hasAttribute("data-scrollbars")) el.setAttribute("data-scrollbars", scrollbarKind(doc, el));
  } catch { /* a stubbed DOM */ }
}

function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  applyPlatform();
  try {
    // A convertible laptop can switch between mouse and touch while the page is open.
    const mq = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : undefined;
    mq?.addEventListener?.("change", () => applyPlatform());
  } catch { /* no usable DOM */ }
}
init();
