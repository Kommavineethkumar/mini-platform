// Keyboard shortcuts of the Terminal: which key chord means what. Pure, so the mapping is tested without a DOM.
import type { OsKind } from "./settings";

export type Shortcut =
  | "copy" | "paste" | "find" | "clear" | "zoomIn" | "zoomOut" | "zoomReset" | "askAgent" | "findNext" | "findPrev" | "history"
  | "newTab" | "splitRight" | "splitDown" | "fillPane" | "reopenTab" | "closePane" | "nextPane" | "prevPane" | "nextTab" | "prevTab"
  | "prevPrompt" | "nextPrompt" | "commands" | "sayIt" | "runAgain" | "chatView" | "broadcast" | "export" | "snippets" | "scripts" | "focusLeft" | "focusRight" | "focusUp" | "focusDown" | "leave" | "actions"
  | `tab${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

export interface KeyLike { type?: string; key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }

/** Human labels for the shortcuts shown in menus and the help line. */
export function shortcutLabel(sc: Shortcut, os: OsKind): string {
  const m = os === "mac";
  const L: Partial<Record<Shortcut, [string, string]>> = {
    newTab: ["⌘T", "Ctrl+Shift+T"], splitRight: ["⌘D", "Ctrl+Shift+D"], splitDown: ["⌘⇧D", "Ctrl+Shift+E"], fillPane: ["⌘⇧↩", "Ctrl+Shift+Enter"], reopenTab: ["⌘⇧T", "Ctrl+Shift+Z"], closePane: ["⌘W", "Ctrl+Shift+W"],
    nextPane: ["⌘]", "Ctrl+Shift+]"], prevPane: ["⌘[", "Ctrl+Shift+["], nextTab: ["⌘⇧]", "Ctrl+PgDn"], prevTab: ["⌘⇧[", "Ctrl+PgUp"],
    prevPrompt: ["⌘↑", "Ctrl+Shift+↑"], nextPrompt: ["⌘↓", "Ctrl+Shift+↓"], broadcast: ["⌘⇧B", "Ctrl+Shift+B"], export: ["⌘⇧S", "Ctrl+Shift+S"],
    snippets: ["⌘⇧P", "Ctrl+Shift+P"], history: ["Ctrl+Alt+R", "Ctrl+Alt+R"], find: ["⌘F", "Ctrl+Shift+F"], clear: ["⌘K", "Ctrl+Shift+K"],
    commands: ["⌘⇧O", "Ctrl+Shift+O"], sayIt: ["⌘⇧I", "Ctrl+Shift+I"], askAgent: ["⌘⇧A", "Ctrl+Shift+A"], chatView: ["⌘⇧M", "Ctrl+Shift+M"], leave: ["⌘⇧X", "Ctrl+Shift+X"],
    runAgain: ["⌘⇧Y", "Ctrl+Shift+Y"], actions: ["⌘⇧N", "Ctrl+Shift+N"], scripts: ["⌘⇧J", "Ctrl+Shift+J"],
  };
  const v = L[sc];
  return v ? v[m ? 0 : 1] : "";
}

/**
 * Ctrl+V on Windows pastes, as in Windows Terminal: the chord is kept from the shell (it would type ^V) and left to the webview,
 * whose own paste event then brings the text. Nothing reads the clipboard for it.
 */
export const pasteChord = (e: KeyLike, os: OsKind): boolean =>
  os === "win" && (!e.type || e.type === "keydown") && e.key.toLowerCase() === "v" && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;

/**
 * macOS uses Command for app shortcuts (Control stays with the shell). Elsewhere Ctrl+Shift is used, because plain Ctrl+letter
 * belongs to the shell (Ctrl+F forward-char, Ctrl+K kill-line, Ctrl+C interrupt).
 * `hasSelection` makes Copy a shortcut only when there is something to copy; without it Ctrl+Shift+C does nothing special.
 * On Windows plain Ctrl+C also copies while text is selected, as Windows Terminal does; with nothing selected it still stops the program.
 * `commandList` (Labs, Commands in this session), `sayIt` (Labs, Say what you want done) and `scripts` (Labs, Run a project's scripts)
 * add their shortcuts; without them those chords mean nothing here.
 */
export function shortcutFor(e: KeyLike, os: OsKind, hasSelection: boolean, commandList = false, sayIt = false, scripts = false): Shortcut | null {
  if (e.type && e.type !== "keydown") return null;
  const k = e.key.toLowerCase();
  // Find any action: F1, as in the Editor. A program that fills the screen has its own use for it (live.ts), so there is a chord too.
  if (k === "f1" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return "actions";
  // Command history is Ctrl+Alt+R on every OS: plain Ctrl+R must stay the shell's own reverse search, and ⌘R reloads the view.
  // (`code` is not in KeyLike, so a layout where Alt changes the letter falls back to the toolbar button.)
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && k === "r") return "history";
  // Move between split panes by direction: Cmd+Option+arrows on macOS, Alt+Shift+arrows elsewhere.
  const arrows: Record<string, Shortcut> = { arrowleft: "focusLeft", arrowright: "focusRight", arrowup: "focusUp", arrowdown: "focusDown" };
  if (arrows[k] && (os === "mac" ? e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey : e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey)) return arrows[k]!;
  if (e.altKey) return null;
  // Ctrl+PageDown / Ctrl+PageUp switch tabs off macOS (as in browsers and most terminals); the shell has no use for them.
  if (os !== "mac" && e.ctrlKey && !e.shiftKey && !e.metaKey && (k === "pagedown" || k === "pageup")) return k === "pagedown" ? "nextTab" : "prevTab";
  if (os === "win" && hasSelection && k === "c" && e.ctrlKey && !e.shiftKey && !e.metaKey) return "copy";
  const mod = os === "mac" ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.metaKey;
  if (!mod) return null;
  // On macOS Shift is a separate modifier; on the others Shift is already part of the chord.
  const shift = os === "mac" ? e.shiftKey : false;
  if (commandList && k === "o" && e.shiftKey) return "commands";
  if (scripts && k === "j" && e.shiftKey) return "scripts";
  if (k === "n" && e.shiftKey) return "actions";
  if (k === "y" && e.shiftKey) return "runAgain"; // the key that does something once more in many apps
  if (sayIt && k === "i" && e.shiftKey) return "sayIt";
  if (os === "mac" && shift) {
    if (k === "a") return "askAgent";
    if (k === "g") return "findPrev";
    if (k === "+") return "zoomIn"; // Cmd+Shift+= is how a US keyboard types Cmd+plus
    if (k === "d") return "splitDown";
    if (k === "enter") return "fillPane";
    if (k === "t") return "reopenTab";
    if (k === "]" || k === "}") return "nextTab";
    if (k === "[" || k === "{") return "prevTab";
    if (k === "b") return "broadcast";
    if (k === "s") return "export";
    if (k === "p") return "snippets";
    if (k === "m") return "chatView";
    if (k === "x") return "leave";
    return null;
  }
  if (k === "arrowup") return "prevPrompt";
  if (k === "arrowdown") return "nextPrompt";
  if (os === "mac" && /^[1-9]$/.test(k)) return `tab${Number(k) as 1}`;
  switch (k) {
    case "t": return "newTab";
    case "d": return "splitRight";
    case "w": return "closePane";
    case "enter": return os === "mac" ? null : "fillPane";
    // Ctrl+Shift+T is a new tab here, as in most terminals off macOS, so the closed one comes back with the undo letter.
    case "z": return os === "mac" ? null : "reopenTab";
    case "]": case "}": return "nextPane";
    case "[": case "{": return "prevPane";
    case "e": return os === "mac" ? null : "splitDown";
    case "b": return os === "mac" ? null : "broadcast";
    case "s": return os === "mac" ? null : "export";
    case "p": return os === "mac" ? null : "snippets";
    case "c": return hasSelection ? "copy" : null;
    case "v": return os === "mac" ? null : "paste"; // on a Mac the browser's own paste event handles Cmd+V
    case "f": return "find";
    case "g": return "findNext";
    case "k": return "clear";
    case "=": case "+": return "zoomIn";
    case "-": case "_": return "zoomOut";
    case "0": return "zoomReset";
    case "a": return os === "mac" ? null : "askAgent";
    // Terminal or Chat for the focused pane (M for messages); on a Mac it is ⌘⇧M, handled above.
    case "m": return os === "mac" ? null : "chatView";
    // Out of the terminal, to its tabs: Tab itself belongs to the shell (completion), so this is the way out.
    case "x": return os === "mac" ? null : "leave";
    default: return null;
  }
}
