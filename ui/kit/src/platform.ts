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

/** A tooltip with its shortcut: `shortcutTitle("Command palette", "Mod+K")` → "Command palette (⌘K)". */
export const shortcutTitle = (label: string, shortcut: string, p: PlatformKind = platformKind()): string => `${label} (${formatShortcut(shortcut, p)})`;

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
