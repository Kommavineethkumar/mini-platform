// Passing paper, round fourteen: a real Copy (CONTRACT § 5, "Duplicating what a pane shows"). Only on the person's press of Copy
// in the pass dialog, the shell asks the app behind the pane for a duplicate of what the pane shows (`view.duplicate`). An app that
// answers makes the new item and says which view params open it, and the Copy pane opens that (state/paperRoomsStore.ts `CopyOf`).
// An app that doesn't answer (an older SDK, no handler, nothing to duplicate, too slow, a malformed answer) gives null, and the
// Copy opens the same item, as before, with a notice that says so.
//
// `discard` is handed to the Copy's Undo and runs only on the person's second press there ("Delete the copy"). It goes to the
// same frame that made the copy, and only while that frame is still there; the app deletes only what it made, while unchanged.
import { VIEW_DUPLICATE, VIEW_DUPLICATE_DISCARD, parseDiscardAnswer, parseDuplicateAnswer, type DiscardAnswer } from "@mini/types/viewDuplicate";
import { callFrame, frameById, type FrameCtx } from "./bridge";
import type { CopyOf } from "../state/paperRoomsStore";

/** How long the dialog waits for the app's duplicate before the Copy opens the same item instead. */
export const DUPLICATE_WAIT_MS = 4000;
/** How long the second press waits for the app to delete the copy. */
export const DISCARD_WAIT_MS = 8000;

const plain = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * Ask the app frame of the pane `itemId` (of app `appId`) for a duplicate of what it shows. Null when there is no ready frame of
 * that app for the pane, or the app makes none.
 */
export async function askDuplicate(itemId: string, appId: string, params: unknown, waitMs = DUPLICATE_WAIT_MS): Promise<CopyOf | null> {
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== appId) return null;
  const reply = await callFrame(ctx, VIEW_DUPLICATE, { params: plain(params) }, waitMs);
  if (reply.error) return null;
  const answer = parseDuplicateAnswer(reply.output);
  if (!answer) return null;
  return { params: answer.params, title: answer.title, discard: () => askDiscard(ctx, itemId, answer.params) };
}

/** The second press: ask the frame that made the copy to delete it. Its answer, checked; not deleted when the frame is gone. */
export async function askDiscard(made: FrameCtx, itemId: string, params: Record<string, unknown>, waitMs = DISCARD_WAIT_MS): Promise<DiscardAnswer> {
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx !== made) return { deleted: false, reason: "The pane that made it is closed. Delete it there if you don't want it." };
  const reply = await callFrame(ctx, VIEW_DUPLICATE_DISCARD, { params }, waitMs);
  if (reply.error) return { deleted: false, ...(reply.error.code === "timeout" ? { reason: "It did not answer in time." } : {}) };
  return parseDiscardAnswer(reply.output);
}
