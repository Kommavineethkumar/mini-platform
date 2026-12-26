// Enter in a check-in's box goes on with the list it is in: the next line starts with the same bullet, or the next number. On an
// item with nothing in it yet, Enter ends the list instead. Drafts from tasks are written as lists, so a line added by hand
// matches the others. `listEnter` is pure; `goOnWithList` makes the edit so that the browser's own Undo takes it back.

/** The start of a line that is an item: its indent, bullet or number, and a box to tick, with the space after them. */
const ITEM = /^(\s*)([-*•+]|(\d{1,3})([.)]))(\s+)(\[[ xX]\]\s+)?/;

/** What Enter at `at` does: the characters from `from` to `to` become `insert`. Null: Enter is just a new line. */
export function listEnter(text: string, at: number): { from: number; to: number; insert: string } | null {
  const start = text.lastIndexOf("\n", at - 1) + 1, end = text.indexOf("\n", at), line = text.slice(start, end < 0 ? text.length : end);
  const m = ITEM.exec(line), [mark = "", indent = "", bullet = "", number, dot = "", space = " ", box] = m ?? [];
  // In front of its first word a new line goes above the item, as it does everywhere.
  if (!m || at - start < mark.length) return null;
  if (!line.slice(mark.length).trim()) return { from: start, to: start + line.length, insert: "" };
  return { from: at, to: at, insert: `\n${indent}${number ? `${Number(number) + 1}${dot}` : bullet}${space}${box ? "[ ] " : ""}` };
}

/** For a key press in one of the boxes. Answers whether the key was used. */
export function goOnWithList(e: KeyboardEvent): boolean {
  const box = e.target;
  if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return false;
  if (!(box instanceof HTMLTextAreaElement) || box.readOnly || box.selectionStart !== box.selectionEnd) return false;
  const edit = listEnter(box.value, box.selectionStart);
  if (!edit) return false;
  e.preventDefault();
  box.setSelectionRange(edit.from, edit.to);
  // Typed by the browser, the change is a step of its Undo and says "input" by itself.
  let typed = false;
  try { typed = edit.insert ? document.execCommand("insertText", false, edit.insert) : document.execCommand("delete"); } catch { /* not in this engine */ }
  if (!typed) {
    box.setRangeText(edit.insert, edit.from, edit.to, "end");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return true;
}
