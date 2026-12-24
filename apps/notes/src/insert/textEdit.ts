// Changing a text box the way typing does: the browser's own undo keeps the step, and the app hears of it as an input.
import type { Edit } from "./rules";

/** Make `edit` in `ta`, which must have the keyboard. The box's own `input` event carries the new text to the app. */
export function applyEdit(ta: HTMLTextAreaElement, { from, to, insert, selFrom, selTo }: Edit): void {
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(from, to);
  const want = ta.value.slice(0, from) + insert + ta.value.slice(to);
  let done = false;
  // Deprecated, and still the only way a page can add to a text box's own undo history.
  try { done = document.execCommand?.("insertText", false, insert) === true && ta.value === want; } catch { done = false; }
  if (!done && ta.value !== want) {
    ta.value = want;
    ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
  }
  ta.setSelectionRange(selFrom, selTo);
}
