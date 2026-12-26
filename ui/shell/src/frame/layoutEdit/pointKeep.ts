// "Change it by pointing" (docs/design/mini-vision/settings.html#point): Undo outlives the part's panel. A row changed in place had
// Undo only while its panel stayed open, so a press outside it, Escape or Open in Settings left the change with no way back short of
// finding the row in Settings. Now, when a panel closes with changes made, a notice says what changed and offers Undo for a few
// seconds (and, under Tide, from the tide line while the person was away). One press puts every change of that panel back, newest
// first, each through its own step (point.ts for Mini's rows, pointAppControls.ts for an app's): a step puts its value back only
// while the setting still holds what the panel set, so anything changed since, here, in Settings, by the app or on another device,
// is left as it is and named. It runs only on the person's press, and only once.
// ⌘Z (Ctrl+Z off a Mac) is the same press while the newest such notice is on screen: in Mini's own window, with the focus not in a
// field or an app's frame (where ⌘Z is theirs) and no part's panel open (whose ⌘Z undoes that panel's last change). It runs the
// notice's one Undo and takes the notice down, exactly as its button does. Memory only; nothing runs without the key or the press.
import { modPressed } from "@mini/kit";
import { announce } from "../../state/announce";
import { labPoint } from "../../state/labs";
import { dismissToast, toast, toasts } from "../../state/store";
import { pointPhase, type PointChange } from "./point";

/** How long the notice stays up (the kit raises it to its undo window under Tide). */
export const POINT_KEEP_MS = 10_000;

/** Titles in order, each once: "Theme", "Theme and Density", "Theme, Density and Accent colour". */
export function listWords(titles: readonly string[]): string {
  const t = [...new Set(titles)];
  if (t.length <= 1) return t[0] ?? "";
  return `${t.slice(0, -1).join(", ")} and ${t.at(-1)}`;
}

/** The notice's words for a closed panel's changes, oldest first as they were made. */
export const keptWords = (steps: readonly PointChange[]): string => `Changed from pointing: ${listWords(steps.map((s) => s.title))}.`;

/** What one press of Undo did: the titles put back and those left as they are now. */
export interface KeptUndone { undone: string[]; left: string[] }

/** The words after Undo: what was put back and what was left. */
export function undoneWords(r: KeptUndone): string {
  const back = r.undone.length ? `Undid ${listWords(r.undone)}.` : "";
  const left = r.left.length ? `Left ${listWords(r.left)} as ${r.left.length === 1 ? "it is" : "they are"} now.` : "";
  return [back, left].filter(Boolean).join(" ");
}

/**
 * Put back a closed panel's changes, newest first. Each step decides for itself whether its value is still the one the panel set;
 * one that was changed since (or could not be read or saved) is left, and says why to screen readers.
 */
export async function undoKept(steps: readonly PointChange[]): Promise<KeptUndone> {
  const undone: string[] = [];
  const left: string[] = [];
  for (const step of [...steps].reverse()) {
    let ok: boolean;
    try {
      const r = step.restore();
      ok = (r instanceof Promise ? await r : r) !== false;
    } catch {
      ok = false;
    }
    (ok ? undone : left).push(step.title);
  }
  // A row changed twice and put back once is put back: it counts where its oldest step landed.
  const back = undone.filter((t) => !left.includes(t)).reverse();
  return { undone: back, left: [...new Set(left)].reverse() };
}

/** The newest notice ⌘Z can answer: its id and its one Undo. In this window's memory only. */
let keyKept: { id: number; run: () => void } | null = null;

/** The panel closed with these changes: offer one Undo for all of them. Returns the notice's id, or null with nothing to keep. */
export function keepPointUndo(steps: readonly PointChange[]): number | null {
  if (!steps.length) return null;
  const kept = [...steps];
  let used = false;
  const run = () => {
    if (used) return;
    used = true;
    if (keyKept?.run === run) keyKept = null;
    void undoKept(kept).then((r) => {
      const words = undoneWords(r);
      if (!words) return;
      if (r.left.length) toast(words, { icon: "warn" });
      else announce(words, { key: "point" });
    });
  };
  const id = toast(keptWords(kept), { action: "Undo", undo: true, icon: "history", ttl: POINT_KEEP_MS, onAction: run });
  // Only the newest notice answers ⌘Z; an older one still on screen keeps its own button.
  keyKept = { id, run };
  listenForUndoKey();
  return id;
}

// ---------------------------------------------------------------- ⌘Z after the panel closed

/** ⌘Z (Ctrl+Z off a Mac) with no other modifier, read from `code` too for layouts that put Z elsewhere. */
const isUndoCombo = (e: Pick<KeyboardEvent, "key" | "code" | "altKey" | "shiftKey">, mod: boolean): boolean =>
  mod && !e.altKey && !e.shiftKey && (e.code === "KeyZ" || e.key === "z" || e.key === "Z");

/** Whether a key press there is a field's own (a text field, an editable area) or an app's (its frame). */
function keysBelongTo(el: unknown): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.tagName === "IFRAME" || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

/**
 * ⌘Z in Mini's own window, after a panel closed with changes: undo them as the notice's Undo would, while that notice is still on
 * screen, the lab is on, no part's panel is open and the focus is not in a field or an app's frame. True when it took the key.
 */
export function pointKeepUndoKey(e: KeyboardEvent, mod: boolean, active: Element | null): boolean {
  const k = keyKept;
  if (!k || e.defaultPrevented || !isUndoCombo(e, mod)) return false;
  if (!toasts.peek().some((t) => t.id === k.id)) { keyKept = null; return false; }
  if (!labPoint.peek() || pointPhase.peek() === "open") return false;
  if (keysBelongTo(active) || keysBelongTo(e.target)) return false;
  e.preventDefault();
  keyKept = null;
  k.run();
  dismissToast(k.id);
  return true;
}

let listening = false;
function listenForUndoKey(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("keydown", (e) => { if (pointKeepUndoKey(e, modPressed(e), document.activeElement)) e.stopPropagation(); });
}

/** Test hook: forget the notice ⌘Z would answer. */
export function forgetPointKeepKeyForTests(): void { keyKept = null; }
