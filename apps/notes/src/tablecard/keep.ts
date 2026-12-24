// Where a kept answer goes in the note. Its words are written by `answerWords` of `@mini/tables`, as those of a note from Tables are. Pure.
import type { Edit } from "../insert/rules";

/** `block` put under line `last` of `text` as a block of its own, with an empty line on both sides. */
export function under(text: string, last: number, block: string): Edit {
  let from = -1;
  for (let i = 0; i <= last; i++) { from = text.indexOf("\n", from + 1); if (from < 0) { from = text.length; break; } }
  if (text[from - 1] === "\r") from--;
  const after = text.slice(from), insert = `\n\n${block}${/^\r?\n[ \t]*\r?\n/.test(after) || !after.trim() ? "" : "\n"}`;
  return { from, to: from, insert, selFrom: from + insert.length, selTo: from + insert.length };
}
