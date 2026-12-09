/**
 * A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"). When the person presses Copy to pass a pane to
 * another Room or window, the shell asks the app for a duplicate of what the pane shows (`view.duplicate`). An app that answers
 * makes the new item and returns the view params that open it, so the Copy pane opens the copy and not the same item:
 *
 *     mini.duplicate.handle(async () => {
 *       const note = await makeCopyOfOpenNote();          // null when nothing is open
 *       return note ? { params: { noteId: note.id }, title: note.title } : null;
 *     });
 *     mini.duplicate.onDiscard(async ({ params }) => ({ deleted: await trashIfUnchanged(params.noteId) }));
 *
 * `onDiscard` is asked only after the person took the Copy back with Undo and then pressed a second time to delete it. Delete only
 * what `view.duplicate` made, and only while it is unchanged. An app that registers neither answers `not_found` (the SDK does
 * that by itself) and the Copy opens the same item, as before.
 *
 * The guard: every answer is checked here with the same check the shell runs (`@mini/types/viewDuplicate`), so a malformed answer
 * leaves as `null` (no duplicate) rather than as something the shell drops; a handler that throws answers with its error.
 */
import {
  VIEW_DUPLICATE, VIEW_DUPLICATE_DISCARD, parseDiscardAnswer, parseDuplicateAnswer, parseDuplicateRequest,
  type DiscardAnswer, type DuplicateAnswer, type DuplicateRequest,
} from "@mini/types/viewDuplicate";

export type { DiscardAnswer, DuplicateAnswer, DuplicateRequest } from "@mini/types/viewDuplicate";
export { VIEW_DUPLICATE, VIEW_DUPLICATE_DISCARD } from "@mini/types/viewDuplicate";

export interface MiniDuplicate {
  /**
   * Answer the shell's `view.duplicate`: make a copy of what this view shows and return the params that open it and its name, or
   * null for nothing to duplicate. A later call replaces the handler. Returns a function that stops answering.
   */
  handle(fn: (req: DuplicateRequest) => DuplicateAnswer | null | Promise<DuplicateAnswer | null>): () => void;
  /** Answer `view.duplicate.discard`: delete the copy `params` names, if this app made it and it is unchanged. */
  onDiscard(fn: (req: DuplicateRequest) => DiscardAnswer | Promise<DiscardAnswer>): () => void;
}

type Handle = (name: string, fn: (input: unknown) => unknown) => () => void;

/** Checked answer to `view.duplicate`: what the handler returned, or null (with a warning) when it is not a valid duplicate. */
export function guardDuplicate(out: unknown): DuplicateAnswer | null {
  if (out === null || out === undefined) return null;
  const a = parseDuplicateAnswer(out);
  if (!a) console.warn("[mini] duplicate.handle: answer left out (needs params, a small plain object, and a title of 1 to 120 characters)");
  return a;
}

export function makeDuplicate(handle: Handle): MiniDuplicate {
  return {
    handle(fn) {
      return handle(VIEW_DUPLICATE, async (input) => guardDuplicate(await fn(parseDuplicateRequest(input))));
    },
    onDiscard(fn) {
      return handle(VIEW_DUPLICATE_DISCARD, async (input) => {
        const req = parseDuplicateRequest(input);
        if (!req.params) return { deleted: false, reason: "There is no copy to delete." } satisfies DiscardAnswer;
        return parseDiscardAnswer(await fn(req));
      });
    },
  };
}
