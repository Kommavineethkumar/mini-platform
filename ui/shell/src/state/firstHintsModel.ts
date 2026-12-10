// First-run hints (flow ONB-22, design hub start.html), the pure half: which hints there are, which command's key each one
// teaches, what this device remembers, when one may show, its one line, and where it sits. No DOM and no signals here;
// state/firstHints.ts holds the live half and frame/FirstHint.tsx draws it.
//
// The first time the person opens the sidebar, splits the window or opens search the slow way (a button), a one-line hint
// shows the key that does it faster. The key is read from the shortcuts model (Settings › Shortcuts) by command, so a key
// the person moved is the key the hint shows, and a command with no key has no hint. Each hint shows at most once on this
// device: it is marked seen the moment it shows, and a person who already used the key never sees it at all.
import { chordKeys, formatChord, spokenChord, type Os } from "./shortcutsModel";

export type HintId = "sidebar" | "split" | "palette";
export const HINT_IDS: readonly HintId[] = ["sidebar", "split", "palette"];

export interface HintDef {
  id: HintId;
  /** The command whose key the hint teaches (a key of DEFAULT_KEYS in shortcutsModel.ts). */
  cmd: string;
  /** The start of the line, before the keys: "Show or hide the sidebar with". */
  lead: string;
}

export const HINTS: Readonly<Record<HintId, HintDef>> = {
  sidebar: { id: "sidebar", cmd: "toggleSidebar", lead: "Show or hide the sidebar with" },
  split: { id: "split", cmd: "layoutColumns.2", lead: "Split into two panes with" },
  palette: { id: "palette", cmd: "togglePalette", lead: "Open search from anywhere with" },
};

/** Commands that are the fast way to a hint's action: a person who runs one by its key already knows it. */
const FAST_COMMANDS: Readonly<Record<string, HintId>> = {
  toggleSidebar: "sidebar",
  peekSidebar: "sidebar",
  "layoutColumns.2": "split",
  "layoutColumns.3": "split",
  togglePalette: "palette",
  openPalette: "palette",
};

/** The hint a command run by its key retires, or null. */
export const hintForCommand = (cmd: string): HintId | null => FAST_COMMANDS[cmd] ?? null;

// ---------------------------------------------------------------- what this device remembers

/** localStorage: per device, never synced and never sent anywhere. */
export const HINTS_KEY = "mini.firstHints";

export interface HintMemory {
  /** Hints that have shown, or whose key the person already used. They never show again on this device. */
  seen: HintId[];
  /** Settings › General › Don't show tips. */
  off: boolean;
}

export const EMPTY_MEMORY: HintMemory = { seen: [], off: false };

const isHintId = (v: unknown): v is HintId => typeof v === "string" && (HINT_IDS as readonly string[]).includes(v);

/** What was stored, or the empty memory when nothing (or nothing readable) was. */
export function parseMemory(raw: string | null | undefined): HintMemory {
  if (!raw) return EMPTY_MEMORY;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return EMPTY_MEMORY; }
  if (!v || typeof v !== "object") return EMPTY_MEMORY;
  const o = v as Record<string, unknown>;
  const seen = Array.isArray(o.seen) ? HINT_IDS.filter((id) => (o.seen as unknown[]).some((s) => s === id && isHintId(s))) : [];
  return { seen, off: o.off === true };
}

export const serializeMemory = (m: HintMemory): string => JSON.stringify({ seen: m.seen, off: m.off });

/** `m` with `id` seen (the same object when it already was). */
export function markSeen(m: HintMemory, id: HintId): HintMemory {
  if (m.seen.includes(id)) return m;
  return { ...m, seen: HINT_IDS.filter((x) => x === id || m.seen.includes(x)) };
}

/** `m` with the Don't show tips switch set (the same object when it already was). */
export const setOff = (m: HintMemory, off: boolean): HintMemory => (m.off === off ? m : { ...m, off });

// ---------------------------------------------------------------- when one may show

export interface ShowContext {
  /** Mini is locked (the lock screen, Glance-safe's away lock). */
  locked: boolean;
  /** Presenting, or Glance-safe sees someone beside the person or a shared screen. */
  presenting: boolean;
  /** The command's key now, or null when it has none. */
  chord: string | null;
}

export type HintVerdict = "show" | "off" | "seen" | "locked" | "presenting" | "no-key";

/** May `id` show now? Anything but "show" says why not. Only "seen" is for good; the others leave it for a later first use. */
export function verdict(m: HintMemory, id: HintId, c: ShowContext): HintVerdict {
  if (m.off) return "off";
  if (m.seen.includes(id)) return "seen";
  if (c.locked) return "locked";
  if (c.presenting) return "presenting";
  if (!c.chord) return "no-key";
  return "show";
}

// ---------------------------------------------------------------- the line

export interface HintLine {
  id: HintId;
  /** The words before the keys. */
  lead: string;
  /** One key cap each, as the platform writes them: ["⌘", "\\"], ["Ctrl", "K"]. */
  keys: string[];
  /** The keys as a screen reader says them: "Command Backslash". */
  spokenKeys: string;
  /** The whole line as text: "Show or hide the sidebar with ⌘\\". */
  text: string;
  /** What a screen reader hears: "Tip: show or hide the sidebar with Command Backslash." */
  spoken: string;
}

export function hintLine(id: HintId, chord: string, os: Os): HintLine {
  const { lead } = HINTS[id];
  const said = `${lead.charAt(0).toLowerCase()}${lead.slice(1)}`;
  const spokenKeys = spokenChord(chord, os);
  return { id, lead, keys: chordKeys(chord, os), spokenKeys, text: `${lead} ${formatChord(chord, os)}`, spoken: `Tip: ${said} ${spokenKeys}.` };
}

// ---------------------------------------------------------------- where it sits

export interface Rect { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }
export type Side = "below" | "right" | "above" | "left";
export interface Placement { left: number; top: number; side: Side }

/** How much of `a` lies on `b`, in square pixels. */
export const overlapArea = (a: Rect, b: Rect): number => {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * Where a hint of `size` goes beside `anchor` (the control it is about), inside `view`, off every rect in `avoid` (what
 * the person is reading: pane bodies, an open palette). Tries below, right, above and left, in that order, each lined up
 * with the anchor and slid to stay inside the window; the first that covers nothing wins. When every side covers
 * something, the side that covers least, so it never lands on a page when there was room beside it.
 */
export function placeHint(anchor: Rect, size: Size, view: Size, avoid: readonly Rect[], gap = 8, margin = 8): Placement {
  const clampX = (x: number) => Math.max(margin, Math.min(x, view.width - size.width - margin));
  const clampY = (y: number) => Math.max(margin, Math.min(y, view.height - size.height - margin));
  const cx = anchor.left + anchor.width / 2 - size.width / 2;
  const cy = anchor.top + anchor.height / 2 - size.height / 2;
  const tries: { side: Side; left: number; top: number; fits: boolean }[] = [
    { side: "below", left: clampX(cx), top: anchor.top + anchor.height + gap, fits: anchor.top + anchor.height + gap + size.height + margin <= view.height },
    { side: "right", left: anchor.left + anchor.width + gap, top: clampY(cy), fits: anchor.left + anchor.width + gap + size.width + margin <= view.width },
    { side: "above", left: clampX(cx), top: anchor.top - gap - size.height, fits: anchor.top - gap - size.height >= margin },
    { side: "left", left: anchor.left - gap - size.width, top: clampY(cy), fits: anchor.left - gap - size.width >= margin },
  ];
  let best: Placement | null = null;
  let bestCover = Number.POSITIVE_INFINITY;
  for (const t of tries) {
    if (!t.fits) continue;
    const box = { left: t.left, top: t.top, width: size.width, height: size.height };
    const cover = avoid.reduce((s, r) => s + overlapArea(box, r), 0);
    if (cover === 0) return { left: t.left, top: t.top, side: t.side };
    if (cover < bestCover) { bestCover = cover; best = { left: t.left, top: t.top, side: t.side }; }
  }
  return best ?? { left: clampX(cx), top: clampY(anchor.top + anchor.height + gap), side: "below" };
}
