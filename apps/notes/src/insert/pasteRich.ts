// Where a formatted paste goes in a note's text: in the line for a few words, clear of the lines around it for anything longer.
import { gaps, inCodeSpan, inFence, lineFrom, type Edit } from "./rules";

const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
const EMPTY_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?$/;
const BLOCK = /^(?:#{1,6}\s|>|```|\||---$)/;

/**
 * Pasting `raw` over `from`..`to`, then `rich` in its place: two steps, so one Undo goes back to the plain text. Null where
 * marks would be wrong: in code, in a table's row or in the words of a link.
 */
export function pasteRich(text: string, from: number, to: number, raw: string, rich: string): { plain: Edit; rich: Edit } | null {
  const ls = lineFrom(text, from), head = text.slice(ls, from), after = text.slice(to);
  if (inCodeSpan(head) || inFence(text, from) || /^\s*\|/.test(head) || /\[[^\]]*$|\]\([^)]*$/.test(head)) return null;
  const pasted = raw.replace(/\r\n?/g, "\n");
  const plain: Edit = { from, to, insert: pasted, selFrom: from + pasted.length, selTo: from + pasted.length };
  const make = (at: number, insert: string, caret = at + insert.length): { plain: Edit; rich: Edit } =>
    ({ plain, rich: { from: at, to: from + pasted.length, insert, selFrom: caret, selTo: caret } });
  const block = rich.includes("\n") || ITEM.test(rich) || BLOCK.test(rich);
  if (!block) return make(from, rich);
  // Items pasted at an item with nothing on it yet take its place, and leave the ones above and below in the same list.
  if (ITEM.test(rich) && EMPTY_ITEM.test(head)) return make(ls, rich + (after && !after.startsWith("\n") ? "\n" : ""), ls + rich.length);
  // Plain paragraphs carry on from the words before them; a heading, a list or a table needs lines of its own.
  const own = ITEM.test(rich) || BLOCK.test(rich);
  const [before, behind] = gaps(text.slice(0, from), after);
  const lead = own ? before : "";
  return make(from, lead + rich + behind, from + lead.length + rich.length);
}
