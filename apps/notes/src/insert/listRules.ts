// Writing a list: what Enter, Tab and Shift+Tab make of the line the caret is on. Enter carries the list on (its bullet, its
// next number, an unticked box, a quote's mark) and ends it on an item with nothing in it; Tab puts an item under the one
// above, with what is under it, and Shift+Tab brings it back out. Numbers after the change follow on. No view: text and caret
// in, the new text and caret out, or null when the key is not a list's and does what it always does.
import { inFence, type Edit } from "./rules";

const ITEM = /^([ \t]*(?:>[ \t]?)*[ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\](?:[ \t]+|$))?/;
const QUOTE = /^[ \t]*(?:>[ \t]?)+/;
/** A line across the page, not a list: "- - -" or "***". */
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

export interface Item { indent: string; bullet: string; num: number | null; delim: string; gap: string; box: string; /** Where its words start. */ words: number }

export function itemOf(line: string): Item | null {
  if (RULE.test(line)) return null;
  const m = ITEM.exec(line);
  if (!m) return null;
  const [all, indent = "", bullet = "", num, delim = "", gap = "", box = ""] = m;
  return { indent, bullet, num: num === undefined ? null : Number(num), delim, gap, box, words: all.length };
}

/** How far in a line starts, a tab as two spaces (as the preview draws it). */
export const depth = (indent: string): number => indent.replace(/\t/g, "  ").length;
const lineFrom = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;
const lineTo = (text: string, pos: number) => { const i = text.indexOf("\n", pos); return i < 0 ? text.length : i; };

/** The smallest edit that turns `was` into `now`, with the caret (or the selection) at `from`..`to` of it. */
export function editTo(was: string, now: string, from: number, to = from): Edit {
  const most = Math.min(was.length, now.length);
  let head = 0;
  while (head < most && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < most - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return { from: head, to: was.length - tail, insert: now.slice(head, now.length - tail), selFrom: from, selTo: to };
}

/** Items after line `i` of the same list, while their numbers ran on from `was`, run on from `next` instead. */
export function renumber(lines: string[], i: number, at: Item, was: number, next: number): void {
  for (let k = i, old = was, now = next; k < lines.length; k++) {
    const line = lines[k] ?? "", it = itemOf(line);
    if (it && depth(it.indent) > depth(at.indent)) continue;
    // A line set in under an item belongs to it.
    if (!it && /^[ \t]+\S/.test(line) && depth(/^[ \t]*/.exec(line)?.[0] ?? "") > depth(at.indent)) continue;
    if (!it || it.indent !== at.indent || it.delim !== at.delim || it.num !== old) return;
    lines[k] = `${it.indent}${now}${line.slice(it.indent.length + String(it.num).length)}`;
    old++; now++;
  }
}

/** Enter with the selection `from`..`to`. */
export function enterIn(text: string, from: number, to: number): Edit | null {
  const ls = lineFrom(text, from), le = lineTo(text, to);
  const line = text.slice(ls, lineTo(text, from));
  const it = itemOf(line), quote = it ? null : QUOTE.exec(line)?.[0] ?? null;
  if ((!it && !quote) || inFence(text, from)) return null;
  const words = it ? it.words : quote?.length ?? 0;
  // Before the item's own words Enter only makes room above it.
  if (from - ls < words) return null;
  const left = text.slice(ls + words, from), right = text.slice(to, le);
  if (!left.trim() && !right.trim() && from === to) {
    // Nothing written: the list ends here, one level at a time.
    const out = it ? outdented(text, ls) : null;
    if (out) return out;
    const kept = it ? it.indent.replace(/[ \t]+$/, (s) => (it.indent.includes(">") ? s : "")) : "";
    return { from: ls, to: le, insert: kept, selFrom: ls + kept.length, selTo: ls + kept.length };
  }
  if (!it) return typed(from, to + (right.length - right.trimStart().length), `\n${quote}`);
  // "1. 1. 1." is how some people number: it stays so.
  const above = ls > 0 ? itemOf(text.slice(lineFrom(text, ls - 1), ls - 1)) : null;
  const same = it.num !== null && above?.num === it.num && above.indent === it.indent;
  const mark = it.num === null ? it.bullet : `${same ? it.num : it.num + 1}${it.delim}`;
  const start = `\n${it.indent}${mark}${it.gap.length > 4 ? " " : it.gap}${it.box ? "[ ] " : ""}`;
  const rest = right.trimStart();
  const next = typed(from, le - rest.length, start);
  if (it.num === null || same) return next;
  const now = text.slice(0, next.from) + next.insert + text.slice(next.to);
  const lines = now.split("\n");
  renumber(lines, now.slice(0, next.selFrom).split("\n").length, it, it.num + 1, it.num + 2);
  return editTo(text, lines.join("\n"), next.selFrom);
}
const typed = (from: number, to: number, insert: string): Edit => ({ from, to, insert, selFrom: from + insert.length, selTo: from + insert.length });

/** The lines from `i` that go with the item on line `i`: it, and what is set in further than it. */
function withChildren(lines: readonly string[], i: number, at: Item): number {
  let end = i + 1;
  while (end < lines.length) {
    const line = lines[end] ?? "";
    if (!line.trim() || depth(itemOf(line)?.indent ?? /^[ \t]*/.exec(line)?.[0] ?? "") <= depth(at.indent)) break;
    end++;
  }
  return end;
}

/** The item above line `i` that stands at `level` or further out, and its line. */
function aboveAt(lines: readonly string[], i: number, level: number): { it: Item; at: number } | null {
  for (let k = i - 1; k >= 0; k--) {
    const line = lines[k] ?? "";
    if (!line.trim()) return null;
    const it = itemOf(line);
    if (it && depth(it.indent) <= level) return { it, at: k };
    if (!it && !/^[ \t]/.test(line)) return null;
  }
  return null;
}

/** A list's start typed after the one the list put there by itself: "2. 2.", "- -", "- [ ] []". */
const TWICE = /^([ \t]*)(?:(\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(\2)|([-*+])[ \t]+(?:\[ \][ \t]+(?:\[ ?\]|\4)|\4))$/;

/**
 * A space at `pos` after a list's start that was typed once more: the list goes on by itself, so the second one goes. Only under
 * another item, and with nothing else on the line yet. Null for any other space.
 */
export function startTwice(text: string, pos: number): Edit | null {
  const ls = lineFrom(text, pos), typed = text.slice(ls, pos), it = TWICE.test(typed) ? itemOf(typed) : null;
  if (!it || text.slice(pos, lineTo(text, pos)).trim() || !itemOf(text.slice(lineFrom(text, ls - 1), Math.max(0, ls - 1))) || inFence(text, pos)) return null;
  return { from: ls + it.words, to: pos, insert: "", selFrom: ls + it.words, selTo: ls + it.words };
}

/** Move the item on the line that starts at `ls`, and what is under it, to `indent`; `num` is its number there. */
function moveItem(lines: string[], i: number, it: Item, indent: string, num: number | null): void {
  const end = withChildren(lines, i, it);
  for (let k = i; k < end; k++) {
    const line = lines[k] ?? "";
    lines[k] = line.startsWith(it.indent) ? indent + line.slice(it.indent.length) : line;
  }
  const head = lines[i] ?? "";
  if (it.num !== null && num !== null) lines[i] = `${indent}${num}${head.slice(indent.length + String(it.num).length)}`;
  // What followed it at its old level closes up.
  if (it.num !== null) renumber(lines, end, it, it.num + 1, it.num);
}

/** The empty item on the line at `ls`, one level out: the next item of the list it was under. Null when it is not under one. */
function outdented(text: string, ls: number): Edit | null {
  const lines = text.split("\n"), i = text.slice(0, ls).split("\n").length - 1;
  const it = itemOf(lines[i] ?? "");
  if (!it || !depth(it.indent) || it.indent.includes(">")) return null;
  const parent = aboveAt(lines, i, depth(it.indent) - 1);
  const end = withChildren(lines, i, it);
  moveItem(lines, i, it, parent?.it.indent ?? "", null);
  if (parent) {
    const { indent, bullet, num, delim, box } = parent.it;
    lines[i] = `${indent}${num === null ? bullet : `${num + 1}${delim}`}${parent.it.gap}${box ? "[ ] " : ""}`;
    if (num !== null) renumber(lines, end, parent.it, num + 1, num + 2);
  }
  const caret = lines.slice(0, i + 1).join("\n").length;
  return editTo(text, lines.join("\n"), caret);
}

/** Tab (`out`: Shift+Tab) with the selection `from`..`to`: every item it touches moves one level. Null when none can. */
export function tabIn(text: string, from: number, to: number, out: boolean): Edit | null {
  if (inFence(text, from)) return null;
  const lines = text.split("\n");
  const first = text.slice(0, from).split("\n").length - 1;
  // A selection that ends at the start of a line does not hold that line.
  const last = text.slice(0, to > from && text[to - 1] === "\n" ? to - 1 : to).split("\n").length - 1;
  const own = (k: number) => { const it = itemOf(lines[k] ?? ""); return it && !it.indent.includes(">") ? it : null; };
  let moved = false;
  /** Lines a moved item already took with it. */
  let done = first;
  for (let k = first; k <= last; k++) {
    const it = own(k);
    if (!it || k < done) continue;
    if (out) {
      if (!depth(it.indent)) continue;
      const parent = aboveAt(lines, k, depth(it.indent) - 1), end = withChildren(lines, k, it);
      const num = parent && parent.it.num !== null ? parent.it.num + 1 : it.num;
      moveItem(lines, k, it, parent?.it.indent ?? "", num);
      const now = own(k);
      if (now && parent && parent.it.num !== null) renumber(lines, end, now, parent.it.num + 1, parent.it.num + 2);
      done = end; moved = true;
    } else {
      // Under the item above at its own level; an item with none above has nowhere to go.
      const sibling = aboveAt(lines, k, depth(it.indent));
      if (!sibling || depth(sibling.it.indent) !== depth(it.indent)) continue;
      const child = lines.slice(sibling.at + 1, k).map(itemOf).find((c) => c && depth(c.indent) > depth(it.indent));
      const indent = child ? child.indent : sibling.it.indent + (/\t/.test(it.indent) ? "\t" : " ".repeat(sibling.it.bullet.length + 1));
      const end = withChildren(lines, k, it);
      const before = aboveAt(lines, k, depth(indent));
      moveItem(lines, k, it, indent, before && depth(before.it.indent) === depth(indent) && before.it.num !== null ? before.it.num + 1 : 1);
      done = end; moved = true;
    }
  }
  if (!moved) return null;
  const now = lines.join("\n");
  // The caret stays by its letter: counted from the end of its line, which only gained or lost at its start.
  const place = (pos: number) => {
    const row = text.slice(0, pos).split("\n").length - 1, back = lineTo(text, pos) - pos;
    const at = lines.slice(0, row).reduce((n, l) => n + l.length + 1, 0), size = (lines[row] ?? "").length;
    return at + Math.max(0, size - back);
  };
  return editTo(text, now, place(from), place(to));
}
