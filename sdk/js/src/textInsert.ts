/**
 * Putting a snippet or symbol at the cursor (flow SRC-11; CONTRACT § 5, "Inserting text at the cursor"). The person picks a
 * snippet or a symbol in the command palette while typing in this pane; the shell cannot reach into the frame, so it asks:
 * `command text.insert {text}`. The SDK answers it by itself for every app: the text goes at the caret of the field that has
 * focus here (an input, a textarea or an editable region; never a password, read-only or disabled field), as typing would,
 * and the answer is `{inserted}`. With no such field nothing changes and the shell copies instead. An app may register its
 * own `text.insert` (`mini.handle`) to do better (a canvas or a code editor); that one wins.
 */
import { focusedIn, insertAtCaret, isTypingField, parseTextInsertRequest, type TextInsertAnswer } from "@mini/types/textInsert";

export { TEXT_INSERT, TEXT_INSERT_MAX, type TextInsertAnswer, type TextInsertRequest } from "@mini/types/textInsert";

/** The SDK's own answer to `text.insert` in `doc`. Not inserted when the args are malformed or no typing field has focus. */
export function insertText(doc: Document | undefined, input: unknown): TextInsertAnswer {
  const req = parseTextInsertRequest(input);
  if (!req || !doc) return { inserted: false };
  const el = focusedIn(doc);
  if (!el || !isTypingField(el)) return { inserted: false };
  return { inserted: insertAtCaret(el, req.text) };
}
