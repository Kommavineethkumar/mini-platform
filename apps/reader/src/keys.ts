// The Reader's keyboard shortcuts, in one table. App.tsx matches a key event against it and runs the command.
// Key strings are `[Mod+][Shift+][Alt+]<key>`; `Mod` means Ctrl or ⌘. Shift and Alt are only checked when a key
// string names them (plain "+" needs Shift on most keyboards, so it is never required).

export type CommandId =
  | "next" | "prev" | "first" | "last" | "gotoPage" | "toggleView" | "cycleMode" | "toggleHdr"
  | "sizeUp" | "sizeDown" | "zoomReset" | "rotateRight" | "rotateLeft" | "toggleHand" | "lineHeight" | "toggleSidebar" | "find" | "escape";
export type KeyGroup = "Navigate" | "View" | "Find" | "Tools";
export interface KeyBinding { id: CommandId; keys: string[]; label: string; group: KeyGroup; view?: "page" | "reflow" }
export interface KeyContext { ready: boolean; typing: boolean; view: "page" | "reflow"; presenting: boolean }
export interface KeyLike { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }

export const BINDINGS: readonly KeyBinding[] = [
  { id: "next", keys: ["n", "]", "ArrowRight"], label: "Next page", group: "Navigate" },
  { id: "prev", keys: ["p", "[", "ArrowLeft"], label: "Previous page", group: "Navigate" },
  { id: "first", keys: ["Home"], label: "First page", group: "Navigate" },
  { id: "last", keys: ["End"], label: "Last page", group: "Navigate" },
  { id: "gotoPage", keys: ["g"], label: "Go to page", group: "Navigate" },
  { id: "toggleView", keys: ["r"], label: "Reading view", group: "View" },
  { id: "cycleMode", keys: ["t"], label: "Appearance mode", group: "View" },
  { id: "toggleHdr", keys: ["h"], label: "HDR contrast", group: "View" },
  { id: "sizeUp", keys: ["+", "="], label: "Larger", group: "View" },
  { id: "sizeDown", keys: ["-", "_"], label: "Smaller", group: "View" },
  { id: "zoomReset", keys: ["0"], label: "Reset zoom", group: "View", view: "page" },
  // Plain R is the reading view, so rotating takes Shift.
  { id: "rotateRight", keys: ["Shift+R"], label: "Rotate right", group: "View", view: "page" },
  { id: "rotateLeft", keys: [], label: "Rotate left", group: "View", view: "page" },
  // Plain H is HDR contrast, so the hand tool takes Shift.
  { id: "toggleHand", keys: ["Shift+H"], label: "Hand tool", group: "View", view: "page" },
  { id: "lineHeight", keys: ["l"], label: "Line spacing", group: "View" },
  { id: "toggleSidebar", keys: ["s"], label: "Contents and search results", group: "Tools" },
  { id: "find", keys: ["Mod+f"], label: "Find in PDF", group: "Find" },
  { id: "escape", keys: ["Escape"], label: "Close", group: "Tools" },
];

interface Parsed { mod: boolean; shift: boolean; alt: boolean; key: string }

function parse(spec: string): Parsed {
  const parts = spec.split("+");
  // A bare "+" key splits into two empty strings; it is the key itself.
  const key = spec.endsWith("++") || spec === "+" ? "+" : parts[parts.length - 1]!;
  const flags = spec.endsWith("+") ? parts.slice(0, -2) : parts.slice(0, -1);
  return { mod: flags.includes("Mod"), shift: flags.includes("Shift"), alt: flags.includes("Alt"), key };
}

const PARSED = BINDINGS.map((b) => ({ b, specs: b.keys.map(parse) }));

// Escape and find stay live while typing; Escape also ignores modifiers and the document-ready state.
const ALWAYS_ON: ReadonlySet<CommandId> = new Set<CommandId>(["escape", "find"]);

export function matchKey(e: KeyLike, ctx: KeyContext): CommandId | null {
  const mod = e.metaKey || e.ctrlKey;
  for (const { b, specs } of PARSED) {
    if (b.view && b.view !== ctx.view) continue;
    if (ctx.presenting && b.id !== "escape") continue;
    if (ctx.typing && !ALWAYS_ON.has(b.id)) continue;
    if (!ALWAYS_ON.has(b.id) && !ctx.ready) continue;
    for (const s of specs) {
      if (b.id === "escape") { if (e.key === s.key) return b.id; continue; }
      if (s.mod !== mod) continue;
      if (!s.mod && e.altKey) continue;
      if (s.shift && !e.shiftKey) continue;
      if (s.alt && !e.altKey) continue;
      if (s.mod ? e.key.toLowerCase() === s.key.toLowerCase() : e.key === s.key) return b.id;
    }
  }
  return null;
}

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
