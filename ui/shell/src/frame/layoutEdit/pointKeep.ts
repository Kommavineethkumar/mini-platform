// "Change it by pointing" (docs/design/mini-vision/settings.html#point): Undo outlives the part's panel. A row changed in place had
// Undo only while its panel stayed open, so a press outside it, Escape or Open in Settings left the change with no way back short of
// finding the row in Settings. Now, when a panel closes with changes made, a notice says what changed and offers Undo for a few
// seconds (and, under Tide, from the tide line while the person was away). One press puts every change of that panel back, newest
// first, each through its own step (point.ts for Mini's rows, pointAppControls.ts for an app's): a step puts its value back only
// while the setting still holds what the panel set, so anything changed since, here, in Settings, by the app or on another device,
// is left as it is and named. It runs only on the person's press, and only once.
import { announce } from "../../state/announce";
import { toast } from "../../state/store";
import type { PointChange } from "./point";

/** How long the notice stays up (the kit raises it to its undo window under Tide). */
export const POINT_KEEP_MS = 10_000;

/** Titles in order, each once: "Theme", "Theme and Density", "Theme, Density and Accent color". */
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

/** The panel closed with these changes: offer one Undo for all of them. Returns the notice's id, or null with nothing to keep. */
export function keepPointUndo(steps: readonly PointChange[]): number | null {
  if (!steps.length) return null;
  const kept = [...steps];
  let used = false;
  return toast(keptWords(kept), {
    action: "Undo", undo: true, icon: "history", ttl: POINT_KEEP_MS,
    onAction: () => {
      if (used) return;
      used = true;
      void undoKept(kept).then((r) => {
        const words = undoneWords(r);
        if (!words) return;
        if (r.left.length) toast(words, { icon: "warn" });
        else announce(words, { key: "point" });
      });
    },
  });
}
