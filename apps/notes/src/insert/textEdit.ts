// Changing a text box the way typing does: the browser's own undo keeps the step, and the app hears of it as an input.
import type { Edit } from "./rules";

/** Text boxes whose steps are also kept beside the box (ui/useSharedUndo.ts), and how to say that the box's own undo ends here. */
const kept = new WeakMap<HTMLTextAreaElement, () => void>();
export const stepsKept = (ta: HTMLTextAreaElement, ownEnds: () => void): void => { kept.set(ta, ownEnds); };
/** Chrome lays a text it is told to type line by line: 2,000 lines take it ten seconds, and the window stands still. */
const LONG = 8_000;

/** Make `edit` in `ta` from a control beside it: the caret, how far down the text is and the keyboard stay where they were. */
export function applyEditInPlace(ta: HTMLTextAreaElement, edit: Edit): void {
  const at = [ta.selectionStart, ta.selectionEnd] as const, top = ta.scrollTop, back = document.activeElement as HTMLElement | null;
  applyEdit(ta, edit);
  ta.setSelectionRange(Math.min(at[0], ta.value.length), Math.min(at[1], ta.value.length));
  ta.scrollTop = top;
  if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
}

/** Make `edit` in `ta`, which must have the keyboard. The box's own `input` event carries the new text to the app. */
export function applyEdit(ta: HTMLTextAreaElement, { from, to, insert, selFrom, selTo }: Edit): void {
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(from, to);
  const want = ta.value.slice(0, from) + insert + ta.value.slice(to);
  let done = false;
  const ownEnds = insert.length > LONG ? kept.get(ta) : undefined;
  // Deprecated, and still the only way a page can add to a text box's own undo history.
  // Putting in nothing is a delete to it (of what is selected, so only when something is).
  if (ownEnds) ownEnds();
  else try { done = (insert || from === to ? document.execCommand?.("insertText", false, insert) : document.execCommand?.("delete")) === true && ta.value === want; } catch { done = false; }
  if (!done && ta.value !== want) {
    ta.value = want;
    ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
  }
  ta.setSelectionRange(selFrom, selTo);
}
