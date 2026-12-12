// Pins as places (design hub sidebar.html#gravity, "Pins as places"), giving a place back. Unpinning a pinned row ends its place,
// and "Pin this page instead" swaps a tab's place for the page it shows: both forgot the place and the spot kept in it for
// good. An app that keeps what it gave up for a while answers the press with `undo: "undoPlace"` (CONTRACT § 3.4, "Giving a
// place back"); while Gravity is on, the shell then shows what happened with Undo, and only the person's press sends
// `undoPlace` back. An app that answers no undo (or an older one) gets no toast, as before.
import { announce } from "../../state/announce";
import { recordLabUse } from "../../state/labUse";
import { labGravity } from "../../state/labSignals";
import { PLACE_REMOVE_ACTION, placeAway, placeOf } from "../../state/places";
import type { SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The action an app names in its answer to bring a place back (the Browser keeps it a minute). */
export const PLACE_UNDO_ACTION = "undoPlace";
/** "Pin this page instead": the tab's place becomes the page it shows. */
export const PLACE_REHOME_ACTION = "rehome";
/** How long the toast's Undo stays up (the app keeps the place longer, so a late press still finds it). */
export const PLACE_GIVEN_UNDO_MS = 10_000;

/** The undo an app's answer offers for giving up a place, or null. Only `undoPlace` is taken: an answer can't name another action. */
export function placeUndoOf(answer: unknown): string | null {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  return (answer as Record<string, unknown>).undo === PLACE_UNDO_ACTION ? PLACE_UNDO_ACTION : null;
}

const quote = (s: string) => `“${s.trim().slice(0, 60) || "this"}”`;

/** What the toast says after `action` on `e` gave up a place (`name` is the place, when the press knew it). */
export function placeGivenWords(e: SbEntry, action: string, name?: string): string {
  if (action === PLACE_REHOME_ACTION) return `This page is the place now, not ${quote(name ?? placeAway(e)?.place ?? e.title)}.`;
  return e.kind === "tab" ? `${quote(name ?? e.title)} is no longer a place. The tab stays open.` : `${quote(name ?? e.title)} is no longer a place.`;
}

/**
 * After the person unpinned a place or swapped it for this page: when the app kept the place for Undo, say so and offer Undo.
 * Returns whether a toast was shown. Nothing happens with Gravity off, for another action, or for a private or hidden row.
 */
export function offerPlaceUndo(e: SbEntry, action: string, answer: unknown, name?: string): boolean {
  if (!labGravity.peek() || e.private || e.redacted) return false;
  if (action !== PLACE_REMOVE_ACTION && action !== PLACE_REHOME_ACTION) return false;
  const undo = placeUndoOf(answer);
  if (!undo) return false;
  const words = placeGivenWords(e, action, name);
  announce(words);
  toast(words, {
    action: "Undo", ttl: PLACE_GIVEN_UNDO_MS, icon: "history", undo: true,
    onAction: () => {
      // Switched off since the toast came up: the lab sends nothing more, so the place stays given up.
      if (!labGravity.peek()) return;
      void sidebarCommand(e, "action", { action: undo }).then((res) => {
        if (res !== null) announce(`${quote(name ?? placeAway(e)?.place ?? e.title)} is a place again.`);
      });
    },
  });
  return true;
}

/** Send a row's menu action; when it gave up a place that can come back, offer Undo. The words are read before the press. */
export async function runRowAction(e: SbEntry, action: string): Promise<void> {
  const name = action === PLACE_REHOME_ACTION ? placeAway(e)?.place : undefined;
  const answer = await sidebarCommand(e, "action", { action });
  // Only a place action on a row that is a place is Gravity's: close, rename, move, and "unpin" on a plain pinned tab (the Browser
  // offers the same id) are not use of it. Counted once the host answered.
  if (answer !== null && (action === PLACE_REHOME_ACTION || action === PLACE_REMOVE_ACTION) && placeOf(e)) recordLabUse("gravity");
  offerPlaceUndo(e, action, answer, name);
}
