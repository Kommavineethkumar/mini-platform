/**
 * Putting a snippet or symbol at the cursor (flow SRC-11; CONTRACT § 5, "Inserting text at the cursor"). The person picks a
 * snippet or a symbol in the command palette while typing in this pane; the shell cannot reach into the frame, so it asks:
 * `command text.insert {text}`. The SDK answers it by itself for every app: the text goes at the caret of the field that has
 * focus here (an input, a textarea or an editable region; never a password, read-only or disabled field), as typing would,
 * and the answer is `{inserted}`. With no such field nothing changes and the shell copies instead. An app may register its
 * own `text.insert` (`mini.handle`) to do better (a canvas or a code editor); that one wins.
 */
import { focusedIn, insertAtCaret, isEditableRegion, isTextBox, isTypingField, parseTextInsertRequest, type SavedCaret, type TextInsertAnswer } from "@mini/types/textInsert";

export { TEXT_INSERT, TEXT_INSERT_MAX, type TextInsertAnswer, type TextInsertKeep, type TextInsertRequest } from "@mini/types/textInsert";

/**
 * The field the keyboard was in when it left this frame, for each document. WebKit (Mini on a Mac) forgets a frame's focused
 * element once the launcher's own field has the keyboard, and gives nothing back with the frame, so the place is noted here.
 */
const left = new WeakMap<Document, { el: Element; caret: SavedCaret }>();

/** Where the caret, or the selection, is in `el` now. */
function caretIn(el: Element): SavedCaret {
  if (isTextBox(el)) return el.selectionStart === null ? null : { start: el.selectionStart, end: el.selectionEnd ?? el.selectionStart };
  const sel = isEditableRegion(el) ? el.ownerDocument.getSelection?.() : null;
  return sel?.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).cloneRange() : null;
}

/** Note the field the keyboard leaves this frame from. One left for another place in the frame, or let go by the app, is not kept. */
export function noteField(doc: Document | undefined | null): () => void {
  if (!doc || typeof doc.addEventListener !== "function") return () => {};
  let pressed = false;
  const forget = () => { left.delete(doc); };
  const onOut = (e: Event) => {
    const el = (e.composedPath?.()[0] ?? e.target) as Element | null;
    if (pressed || (e as FocusEvent).relatedTarget || !el || !isTypingField(el)) { forget(); return; }
    left.set(doc, { el, caret: caretIn(el) });
    // The frame still has the keyboard: the field was let go on purpose, not left behind.
    setTimeout(() => { if (left.get(doc)?.el === el && doc.hasFocus?.()) forget(); }, 0);
  };
  const onDown = () => { pressed = true; forget(); setTimeout(() => { pressed = false; }, 0); };
  doc.addEventListener("focusout", onOut, true);
  doc.addEventListener("focusin", forget, true);
  doc.addEventListener("pointerdown", onDown, true);
  return () => { forget(); doc.removeEventListener("focusout", onOut, true); doc.removeEventListener("focusin", forget, true); doc.removeEventListener("pointerdown", onDown, true); };
}

/**
 * The SDK's own answer to `text.insert` in `doc`. Not inserted when the args are malformed, no typing field has focus, or
 * something else is selected by now than the text it was to take the place of (`was`).
 */
export function insertText(doc: Document | undefined, input: unknown): TextInsertAnswer {
  const req = parseTextInsertRequest(input);
  if (!req || !doc) return { inserted: false };
  const el = focusedIn(doc);
  if (el && isTypingField(el)) return { inserted: insertAtCaret(el, req.text, undefined, req.keep, req.was) };
  // Something else has the keyboard here: the person went on from that field.
  const from = el ? undefined : left.get(doc);
  if (!from?.el.isConnected || !isTypingField(from.el)) return { inserted: false };
  return { inserted: insertAtCaret(from.el, req.text, from.caret, req.keep, req.was) };
}
