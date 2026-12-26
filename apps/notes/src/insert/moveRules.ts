// Moving what is written up and down: Alt+Shift+Up and Down, as Word and Google Docs have it. On a heading it is the whole part, with
// everything under it, past the part beside it (parts/model.ts); on a list's line the item with what is under it; anywhere else the
// lines the selection touches. The note's title stays at the top. No view: text and selection in, the new text and selection out.
import { scanLines } from "../core";
import { headingsOf } from "../outline/headings";
import { moveBy, readParts, write } from "../parts/model";
import { depth, editTo, itemOf } from "./listRules";
import type { Edit } from "./rules";

export interface MovedText { edit: Edit; said: string }

const FENCE = /^\s*(?:`{3,}|~{3,})/;
const lineOf = (text: string, pos: number): number => text.slice(0, pos).split("\n").length - 1;
const startOf = (lines: readonly string[], i: number): number => lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
const indentOf = (line: string): number => depth(/^[ \t]*/.exec(line)?.[0] ?? "");

/** Where what begins on line `i` ends: an item goes with the lines set in further than it, any other line is by itself. */
function blockEnd(lines: readonly string[], i: number): number {
  const at = itemOf(lines[i] ?? "");
  let end = i + 1;
  if (at) while (end < lines.length && lines[end]?.trim() && indentOf(lines[end] ?? "") > depth(at.indent)) end++;
  return end;
}

/** The part whose heading is on line `line`, moved past the one beside it. */
function movePart(text: string, line: number, from: number, to: number, by: -1 | 1): MovedText | null {
  const doc = readParts(text), start = startOf(text.split("\n"), line);
  let at = doc.lead.body.length + doc.lead.gap.length, i = 0;
  for (; i < doc.parts.length && at !== start; i++) at += (doc.parts[i]?.body.length ?? 0) + (doc.parts[i]?.gap.length ?? 0);
  const part = doc.parts[i], moved = part && moveBy(doc.parts, i, by);
  if (!part || !moved) return null;
  const now = write({ ...doc, parts: moved.parts }), shift = (now.at.get(part.id) ?? start) - start;
  return { edit: editTo(text, now.text, from + shift, to + shift), said: `“${part.title}” moved ${by < 0 ? "up" : "down"}.` };
}

/** One step up (-1) or down (1) with the selection `from`..`to`. Null at the end of the way, and where a move would break a code block. */
export function moveIn(text: string, from: number, to: number, by: -1 | 1): MovedText | null {
  const lines = text.split("\n"), first = lineOf(text, from);
  // A selection that ends at the start of a line does not hold that line.
  const last = Math.max(first, lineOf(text, to > from && text[to - 1] === "\n" ? to - 1 : to));
  const heads = headingsOf(text), title = lines.findIndex((l) => l.trim() !== "");
  if (title < 0 || first <= title) return null;
  if (first === last && heads.some((h) => h.line === first)) return movePart(text, first, from, to, by);
  // An item in the selection takes what is under it along.
  let end = last + 1;
  for (let k = first; k <= last; k++) end = Math.max(end, blockEnd(lines, k));
  // What it changes places with: [a, b) goes from one side of it to the other.
  const own = Math.min(...lines.slice(first, end).filter((l) => l.trim()).map(indentOf)), item = itemOf(lines[first] ?? "");
  let a = end, b = blockEnd(lines, end);
  if (by < 0) {
    a = first - 1; b = first;
    // Past the whole item above, and not only the last line under it.
    while (item && a > title + 1 && lines[a]?.trim() && indentOf(lines[a] ?? "") > own) a--;
  }
  if (a <= title || !lines.slice(a).some((l) => l.trim())) return null;
  // A nested item stays in its list, and the lines of a code block stay in theirs.
  if (item && own > 0 && indentOf(lines[a] ?? "") < own) return null;
  const code = scanLines(text), low = Math.min(a, first), high = Math.max(b, end);
  for (let k = low; k < high; k++) if (code[k]?.code !== code[low]?.code || FENCE.test(lines[k] ?? "")) return null;
  const mine = lines.slice(first, end), other = lines.slice(a, b), next = by < 0 ? [...mine, ...other] : [...other, ...mine];
  // The numbers belong to the places: 1, 2, 3 stays 1, 2, 3.
  const numbered = (rows: readonly string[]) => rows.flatMap((l, k) => { const it = itemOf(l); return it && it.num !== null && depth(it.indent) === own ? [{ k, it, num: it.num }] : []; });
  const were = numbered(lines.slice(low, high));
  numbered(next).forEach(({ k, it, num }, n) => { next[k] = `${it.indent}${were[n]?.num ?? num}${(next[k] ?? "").slice(it.indent.length + String(num).length)}`; });
  const now = [...lines.slice(0, low), ...next, ...lines.slice(high)], step = by < 0 ? a - b : b - a;
  /** The same place in the same words, though their number may have another digit now. */
  const placed = (pos: number): number => {
    const k = lineOf(text, pos), col = pos - startOf(lines, k), was = itemOf(lines[k] ?? "")?.words ?? 0, is = itemOf(now[k + step] ?? "")?.words ?? 0;
    return startOf(now, k + step) + (col >= was ? col + is - was : col);
  };
  return { edit: editTo(text, now.join("\n"), placed(from), placed(Math.min(to, startOf(lines, last) + (lines[last]?.length ?? 0)))), said: by < 0 ? "Moved up." : "Moved down." };
}
