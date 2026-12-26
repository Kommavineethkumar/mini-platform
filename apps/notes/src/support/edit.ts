// Where a passage goes when it is added under a sentence, and how the sentence is kept in sight while the note is written on. Pure.
// The quote and its source line are the ones "Your sources" writes (gather/edit.ts), so they open at the passage later.
import type { Edit } from "../insert/rules";
import { gatherEdit } from "../gather/edit";
import { linkTo } from "../noteLink";
import type { Gathered } from "../gather/model";

/** A sentence in the text, and the end of what was added under it so far. */
export interface Anchor { from: number; to: number; end?: number }

/** The same places after the text became `after`: only what changed moves them. Null once the sentence is gone. */
export function follow(a: Anchor, before: string, after: string): Anchor | null {
  if (before === after) return a;
  const least = Math.min(before.length, after.length);
  let p = 0, s = 0;
  while (p < least && before[p] === after[p]) p++;
  while (s < least - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const tail = before.length - s, by = after.length - before.length;
  const start = (x: number) => (x < tail ? Math.min(x, p) : x + by), stop = (x: number) => (x <= p ? x : x >= tail ? x + by : p);
  const from = start(a.from), to = stop(a.to), end = a.end === undefined ? undefined : stop(a.end);
  return to > from ? { from, to, ...(end !== undefined && end > to ? { end } : {}) } : null;
}

/** The edit that adds `g` right after the paragraph the sentence is in, or under what was added there before. Null when the note would be too long. */
export function underSentence(text: string, a: Anchor, g: Gathered, shared: boolean): { edit: Edit; anchor: Anchor } | null {
  let edit = gatherEdit(text, a.end ?? a.to, g, shared);
  if (!edit) return null;
  // Another note is named by a link to it, so that it opens from here and knows of this one.
  const plain = `> — Source: ${g.title}`, link = !g.place ? linkTo(g.title) : null, at = link ? edit.insert.lastIndexOf(plain) : -1;
  if (link && at >= 0) {
    const insert = `${edit.insert.slice(0, at)}> — Source: ${link}${edit.insert.slice(at + plain.length)}`, sel = edit.from + insert.length;
    edit = { ...edit, insert, selFrom: sel, selTo: sel };
  }
  return { edit, anchor: { from: a.from, to: a.to, end: edit.from + edit.insert.trimEnd().length } };
}
