// Enter in a list goes on with the list, as in Notes: another line with the same mark, the next number, or a box that is not ticked.
// Enter in one with nothing in it ends the list. On a page (Markdown) an empty line stands between a list and what comes after it, or
// the next words would be the last item's.

/** A line of a list: how far in it stands, its mark and, for a to-do, its box. The words may be missing. */
const ITEM = /^([ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/;

export interface ListEnter { /** Taken away from here to the cursor. */ from: number; insert: string }

/** What Enter does with the cursor at `at`, or null where it is an ordinary new line. Pure. */
export function listEnter(text: string, at: number, page = false): ListEnter | null {
  const start = text.lastIndexOf("\n", at - 1) + 1, stop = text.indexOf("\n", at), m = ITEM.exec(text.slice(start, stop < 0 ? text.length : stop));
  if (!m) return null;
  const [, indent, mark, number, point, gap, box = "", words] = m, lead = indent.length + mark.length + gap.length + box.length;
  if (!words.trim()) return { from: start, insert: page && start > 0 ? "\n" : "" };
  // In front of the words, or in the mark itself, a new line is what is meant.
  if (at - start < lead) return null;
  return { from: at, insert: `\n${indent}${number ? `${Number(number) + 1}${point}` : mark}${gap}${box ? "[ ] " : ""}` };
}

/** Puts `insert` in place of a part of a text box, as typing would, so that Undo takes it back. */
export function typeInto(field: HTMLTextAreaElement, from: number, to: number, insert: string): void {
  field.focus({ preventScroll: true });
  field.setSelectionRange(from, to);
  try { if (document.execCommand?.(insert ? "insertText" : "delete", false, insert)) return; } catch { /* the plain way */ }
  field.setRangeText(insert, from, to, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
