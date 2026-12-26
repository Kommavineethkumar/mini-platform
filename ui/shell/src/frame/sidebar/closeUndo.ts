// Close and Undo from the sidebar (flow TAB-03): the row's ×, its menu's Close and the Inbox's Done (close) send
// `sidebar.close`, and the row folds away at once. An app that kept the tab so it can come back (the Browser keeps it in
// recently closed tabs) answers `undo: "undoClose"` (CONTRACT § 3.4, like "Giving a place back"); the shell then says what it
// closed with Undo for `CLOSE_UNDO_MS`, and only the person's press sends `undoClose` back. An app that answers no undo (a
// private or agent tab is never kept, an older Browser) gets no toast, as before. Private and redacted rows never name
// themselves on a toast.
import { announce } from "../../state/announce";
import type { SbEntry } from "../../state/sidebarModel";
import { toast } from "../../state/store";
import { sidebarCommand } from "./commands";

/** The action an app names in its answer to bring a closed row back (the Browser's `UNDO_CLOSE_ACTION`). */
export const CLOSE_UNDO_ACTION = "undoClose";
/** How long the toast's Undo stays up (the Browser keeps the tab in recently closed tabs much longer). */
export const CLOSE_UNDO_MS = 10_000;

/** The undo an app's answer offers for a close, or null. Only `undoClose` is taken: an answer can't name another action. */
export function closeUndoOf(answer: unknown): string | null {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  return (answer as Record<string, unknown>).undo === CLOSE_UNDO_ACTION ? CLOSE_UNDO_ACTION : null;
}

const quote = (s: string) => `“${s.trim().slice(0, 60) || "the tab"}”`;

/** What the toast says after a close. */
export const closedWords = (e: Pick<SbEntry, "title">) => `Closed ${quote(e.title)}.`;

/** After the person closed `e`: when the app kept it for Undo, say so and offer Undo. Returns whether a toast was shown. `keep`:
 *  the launcher closed it, and keeps the way back past the toast. */
export function offerCloseUndo(e: SbEntry, answer: unknown, keep = (_said: string, back: () => unknown): (() => void) => () => void back()): boolean {
  if (e.private || e.redacted) return false;
  const undo = closeUndoOf(answer);
  if (!undo) return false;
  toast(closedWords(e), {
    action: "Undo", ttl: CLOSE_UNDO_MS, icon: "history", undo: true,
    onAction: keep(closedWords(e), () => sidebarCommand(e, "action", { action: undo }).then((res) => {
      if (res !== null) announce(`Reopened ${quote(e.title)}.`);
      return res !== null;
    })),
  });
  return true;
}

/**
 * Has the row a × and Close in its menu? A tab and a session do, and an `item` whose app says it is something open, by an action
 * with the id `close` (CONTRACT § 3.4): a file or a document on screen, not a pin or a task, which only its app can take away.
 */
export const canCloseRow = (e: Pick<SbEntry, "kind" | "actions">): boolean =>
  e.kind === "tab" || e.kind === "session" || (e.kind === "item" && !!e.actions?.some((a) => a.id === "close"));

/** Close a row for the person: send `sidebar.close` and, when the app kept it, offer Undo. */
export async function closeRow(e: SbEntry): Promise<void> {
  const answer = await sidebarCommand(e, "close");
  offerCloseUndo(e, answer);
}
