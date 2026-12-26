// The Reader's keyboard shortcuts, in one table. App.tsx matches a key event against it and runs the command.
// Key strings are `[Mod+][Shift+][Alt+]<key>`; `Mod` means Ctrl or ⌘. A `Mod` chord needs Shift and Alt exactly as it
// names them, so Ctrl+Shift+I (the browser's developer tools) is not Ctrl+I. A plain key lets Shift through (plain "+"
// needs Shift on most keyboards) and is blocked by Alt, Ctrl or ⌘, unless it names Alt; then Shift must be up, as
// Alt+Shift+arrow is Mini's own.
import { formatShortcut, isApplePlatform, platformKind, type PlatformKind } from "@mini/kit";

export type CommandId =
  | "next" | "prev" | "first" | "last" | "gotoPage" | "goBack" | "toggleView" | "cycleMode" | "toggleHdr"
  | "sizeUp" | "sizeDown" | "zoomReset" | "rotateRight" | "rotateLeft" | "toggleHand" | "lineHeight" | "toggleSidebar" | "find" | "findNext" | "findPrev" | "escape"
  | "present" | "selectText" | "bookmark" | "properties" | "print" | "saveCopy" | "shortcuts" | "draw";
/** Keys that are not commands of the Reader's own: each works with its lab on, one while presenting (stage/), one on the pages (cutout/),
 *  two with a review open (tasks/). */
export type BindingId = CommandId | "blackScreen" | "cutOut" | CommentKeyId;
/** With `labsReviewMarks` on and a review of the project in front open (tasks/). */
export type CommentKeyId = "nextComment" | "prevComment";
export type KeyGroup = "Navigate" | "View" | "Find" | "Tools";
export interface KeyBinding<Id extends BindingId = CommandId> {
  id: Id;
  keys: string[];
  label: string;
  group: KeyGroup;
  view?: "page" | "reflow";
  /** Live on the start screen and while a document opens, not only once one is ready. */
  noDocument?: true;
}
export interface KeyContext { ready: boolean; typing: boolean; view: "page" | "reflow"; presenting: boolean; /** Words are selected: Shift with an arrow, Home or End takes more of them, as in any text. */ selecting?: boolean }
export interface KeyLike { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }

export const BINDINGS: readonly KeyBinding[] = [
  { id: "next", keys: ["n", "]", "ArrowRight"], label: "Next page", group: "Navigate" },
  { id: "prev", keys: ["p", "[", "ArrowLeft"], label: "Previous page", group: "Navigate" },
  { id: "first", keys: ["Home"], label: "First page", group: "Navigate" },
  { id: "last", keys: ["End"], label: "Last page", group: "Navigate" },
  { id: "gotoPage", keys: ["g"], label: "Go to page", group: "Navigate" },
  // As a browser's Back. Plain Left is the previous page.
  { id: "goBack", keys: ["Alt+ArrowLeft"], label: "Back to where you were before a jump", group: "Navigate" },
  { id: "toggleView", keys: ["r"], label: "Reading view", group: "View" },
  { id: "cycleMode", keys: ["t"], label: "Next colour mode", group: "View" },
  { id: "toggleHdr", keys: ["h"], label: "Extra contrast", group: "View" },
  // With Ctrl or ⌘, as every other reader and browser zooms.
  { id: "sizeUp", keys: ["+", "=", "Mod++"], label: "Zoom in, or larger text", group: "View" },
  { id: "sizeDown", keys: ["-", "_", "Mod+-"], label: "Zoom out, or smaller text", group: "View" },
  { id: "zoomReset", keys: ["0", "Mod+0"], label: "Reset zoom", group: "View", view: "page" },
  // Plain R is the reading view, so rotating takes Shift.
  { id: "rotateRight", keys: ["Shift+R"], label: "Rotate right", group: "View", view: "page" },
  { id: "rotateLeft", keys: [], label: "Rotate left", group: "View", view: "page" },
  // Plain H is Extra contrast, so the hand tool takes Shift.
  { id: "toggleHand", keys: ["Shift+H"], label: "Hand tool", group: "View", view: "page" },
  // Shift+P: plain P is the previous page.
  { id: "present", keys: ["Shift+P"], label: "Present", group: "View", view: "page" },
  // Line spacing only shapes the reading view, so the key does nothing, and changes nothing, in page view.
  { id: "lineHeight", keys: ["l"], label: "Line spacing", group: "View", view: "reflow" },
  { id: "toggleSidebar", keys: ["s"], label: "Contents and search results", group: "Tools" },
  { id: "selectText", keys: ["m"], label: "Select a paragraph (Shift and arrows take more)", group: "Tools" },
  { id: "bookmark", keys: ["b"], label: "Bookmark this page, or remove its bookmark", group: "Tools" },
  { id: "draw", keys: ["d"], label: "Draw on the pages, or finish drawing", group: "Tools" },
  { id: "find", keys: ["Mod+f", "/"], label: "Find in PDF", group: "Find", noDocument: true },
  // Before `findNext`: a plain key lets Shift through.
  { id: "findPrev", keys: ["Shift+F3"], label: "Previous match", group: "Find" },
  { id: "findNext", keys: ["F3", "Mod+g"], label: "Next match", group: "Find" },
  { id: "properties", keys: ["Mod+i"], label: "Properties", group: "Tools" },
  { id: "print", keys: ["Mod+p"], label: "Print", group: "Tools" },
  { id: "saveCopy", keys: [], label: "Save a copy", group: "Tools" },
  { id: "shortcuts", keys: ["?"], label: "Keyboard shortcuts", group: "Tools", noDocument: true },
  { id: "escape", keys: ["Escape"], label: "Close the open menu, find bar or sidebar", group: "Tools", noDocument: true },
];

/** Labs, `labsPhonePresent`. Kept out of the table above, which is always live; the shortcuts sheet lists it while the lab is on. */
export const BLACK_SCREEN: KeyBinding<"blackScreen"> = { id: "blackScreen", keys: ["b"], label: "Black screen while presenting", group: "View" };
/** Labs, `labsReviewMarks`: from one open comment of the review to the next. On the shortcuts sheet while they work. */
export const COMMENT_KEYS: readonly KeyBinding<CommentKeyId>[] = [
  { id: "nextComment", keys: ["."], label: "Next open comment", group: "Navigate" },
  { id: "prevComment", keys: [","], label: "Previous open comment", group: "Navigate" },
];
/** Labs, `labsCutOut`, as the one above. */
export const CUT_OUT: KeyBinding<"cutOut"> = { id: "cutOut", keys: ["x"], label: "Cut out a figure", group: "Tools", view: "page" };
const LABS: readonly KeyBinding<BindingId>[] = [BLACK_SCREEN, CUT_OUT, ...COMMENT_KEYS];
const keysOf = (id: BindingId): string[] => (LABS.find((x) => x.id === id) ?? BINDINGS.find((x) => x.id === id))?.keys ?? [];

interface Parsed { mod: boolean; shift: boolean; alt: boolean; key: string }

function parse(spec: string): Parsed {
  const parts = spec.split("+");
  // A bare "+" key splits into two empty strings; it is the key itself.
  const key = spec.endsWith("++") || spec === "+" ? "+" : parts[parts.length - 1];
  const flags = spec.endsWith("+") ? parts.slice(0, -2) : parts.slice(0, -1);
  return { mod: flags.includes("Mod"), shift: flags.includes("Shift"), alt: flags.includes("Alt"), key };
}

const PARSED = BINDINGS.map((b) => ({ b, specs: b.keys.map(parse) }));

// While typing, a `Mod` chord and a function key stay live (they type nothing) and a plain key does not; Escape is always live and ignores
// modifiers. With no document ready, only a binding marked `noDocument` is.
export function matchKey(e: KeyLike, ctx: KeyContext): CommandId | null {
  const mod = e.metaKey || e.ctrlKey;
  if (ctx.selecting && e.shiftKey && /^(Arrow|Home$|End$)/.test(e.key)) return null;
  for (const { b, specs } of PARSED) {
    if (b.view && b.view !== ctx.view) continue;
    if (ctx.presenting && b.id !== "escape") continue;
    if (!ctx.ready && !b.noDocument) continue;
    for (const s of specs) {
      if (b.id === "escape") { if (e.key === s.key) return b.id; continue; }
      if (s.mod !== mod) continue;
      if (ctx.typing && !s.mod && !/^F\d+$/.test(s.key)) continue;
      // Ctrl and plus is pressed as Ctrl and "=" on most keyboards, with Shift or without.
      if (s.mod && s.key === "+") { if (!e.altKey && (e.key === "+" || e.key === "=")) return b.id; continue; }
      if (s.mod ? e.shiftKey !== s.shift || e.altKey !== s.alt : e.altKey !== s.alt || (s.shift && !e.shiftKey) || (s.alt && e.shiftKey !== s.shift)) continue;
      if (s.mod ? e.key.toLowerCase() === s.key.toLowerCase() : e.key === s.key) return b.id;
    }
  }
  return null;
}

/** The key for the next or the previous open comment, for as long as a review has them. Plain keys, so not while typing. */
export const matchCommentKey = (e: KeyLike, ctx: KeyContext): CommentKeyId | null =>
  !ctx.ready || ctx.typing || ctx.presenting || e.altKey || e.ctrlKey || e.metaKey ? null : COMMENT_KEYS.find((b) => b.keys.includes(e.key))?.id ?? null;

/** The `aria-keyshortcuts` value for a command, e.g. find → "Control+F Meta+F". */
export function ariaKeys(id: CommandId): string {
  const b = BINDINGS.find((x) => x.id === id);
  if (!b) return "";
  const out: string[] = [];
  for (const spec of b.keys) {
    const s = parse(spec);
    const key = s.key.length === 1 ? s.key.toUpperCase() : s.key;
    const pre = `${s.shift ? "Shift+" : ""}${s.alt ? "Alt+" : ""}`;
    if (s.mod) out.push(`Control+${pre}${key}`, `Meta+${pre}${key}`);
    else out.push(`${pre}${key}`);
  }
  return out.join(" ");
}

/** A command's keys as the platform writes them (⌘F on Apple devices, Ctrl+F elsewhere): the shortcuts sheet's and the
 *  toolbar tooltips' one source. */
export function shownKeys(id: BindingId, platform?: PlatformKind): string[] {
  return keysOf(id).map((spec) => formatShortcut(spec, platform));
}

// Keys a screen reader would say badly or not at all as written, in words.
const SPOKEN: Record<string, string> = {
  ArrowRight: "Right arrow", ArrowLeft: "Left arrow", ArrowUp: "Up arrow", ArrowDown: "Down arrow",
  Home: "Home", End: "End", Escape: "Escape", PageUp: "Page up", PageDown: "Page down", Enter: "Enter", " ": "Space",
  "+": "plus", "=": "equals", "-": "minus", _: "underscore", "?": "question mark", "[": "left bracket", "]": "right bracket", "/": "slash", ".": "full stop", ",": "comma",
};

/** The keys of a command in words a screen reader can say, in table order: "Shift R", "Right arrow", "Command F".
 *  One entry per entry of `shownKeys(id, platform)`; the sheet hides the drawn keys and reads these instead. */
export function spokenKeys(id: BindingId, platform: PlatformKind = platformKind()): string[] {
  const apple = isApplePlatform(platform);
  return keysOf(id).map((spec) => {
    const s = parse(spec);
    const key = SPOKEN[s.key] ?? (s.key.length === 1 ? s.key.toUpperCase() : s.key);
    const mods = [s.mod && (apple ? "Command" : "Control"), s.alt && (apple ? "Option" : "Alt"), s.shift && "Shift"];
    return [...mods.filter(Boolean), key].join(" ");
  });
}

/** The view a view-only binding works in, as the shortcuts sheet names it after the binding's label. */
export const VIEW_NAME: Record<NonNullable<KeyBinding["view"]>, string> = { page: "Page view", reflow: "Reading view" };

/**
 * The bindings the shortcuts sheet's "Find a shortcut" field keeps for `query`, in table order: every word of the query
 * must be in the binding's label, its group, the view it works in, or one of its keys, as the platform draws it ("⌘F",
 * "Ctrl+F", "→") or says it ("Command F", "Right arrow", "question mark"). Case is ignored. A word of one character is a key,
 * not the start of a word: it must be a whole word or key there, so "p" finds what P does (Previous page, Print, Present)
 * and not every label with a p in it, and "command i" finds Properties alone. A binding with no keys is never on the sheet,
 * so never found; an empty query keeps every binding that has keys. `labs`: bindings of labs that are on, after the table's.
 */
export function findBindings<Id extends BindingId = CommandId>(query: string, platform: PlatformKind = platformKind(), labs: readonly KeyBinding<Id>[] = []): KeyBinding<Id | CommandId>[] {
  const words = query.trim().toLowerCase()
    .replace(/\bctrl\b/g, "control").replace(/\bcmd\b/g, "command")
    .replace(/\b(control|command|alt|option|shift)\s*\+\s*/g, "$1+")
    .replace(/([⌘⌃⌥⇧])\s+/g, "$1")
    .split(/\s+/).filter(Boolean);
  return [...BINDINGS, ...labs].filter((b) => {
    if (!b.keys.length) return false;
    if (!words.length) return true;
    const spoken = spokenKeys(b.id, platform);
    const parts = [b.label, b.group, b.view ? VIEW_NAME[b.view] : "", ...b.keys, ...shownKeys(b.id, platform),
      ...spoken, ...spoken.map((s) => s.replace(/ /g, "+"))].map((t) => t.toLowerCase());
    const hay = parts.join("\n");
    const whole = new Set(parts.flatMap((t) => [t, ...t.split(/\s+/)]));
    return words.every((w) => ([...w].length === 1 ? whole.has(w) : hay.includes(w)));
  });
}
