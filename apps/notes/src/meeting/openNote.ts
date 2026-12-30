// The note that is open here was changed elsewhere (a line added to a meeting's list from Board, say) while nobody was typing in
// it: the editor shows it as it is stored now. Without this the next keystroke would save the older text over the change. Pure.
import type { Note } from "../core";
import { boxText } from "../find/matches";

/** The words the open note has now, when they are not the ones on screen; null while there is nothing to follow. */
export const changedElsewhere = (rows: readonly Pick<Note, "id" | "text">[], open: string, shown: string): string | null => {
  const now = rows.find((n) => n.id === open)?.text;
  return typeof now === "string" && now !== shown ? now : null;
};

/** Where the caret stands in the new words: before what changed it stays, after it it moves along. `at` and the answer are places in the text box. */
export function caretAfter(before: string, after: string, at: number): number {
  const was = boxText(before), now = boxText(after);
  let same = 0;
  while (same < was.length && same < now.length && was[same] === now[same]) same++;
  return at <= same ? at : Math.max(same, Math.min(now.length, at + now.length - was.length));
}
