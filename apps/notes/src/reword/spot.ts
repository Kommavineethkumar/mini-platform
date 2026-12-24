// Where the chosen words are while the note goes on changing around them, and what goes into the note when new ones are taken. Pure.
import { join, rowsIn, type Change } from "../format/lines";
import type { Edit } from "../insert/rules";
import { carrier } from "../mergeNotes";
import { made } from "./diff";

/** `from`..`to` of `was`, the same words in `now`; null when they were changed. */
export function follow(was: string, now: string, from: number, to: number): { from: number; to: number } | null {
  if (was === now) return { from, to };
  const words = was.slice(from, to), n = to - from, on = carrier(was, now);
  for (const at of [on(from), on(to) - n]) if (at >= 0 && now.slice(at, at + n) === words) return { from: at, to: at + n };
  return null;
}

/** The changes, made: one step for Undo, with the caret after the new words. `by`: how far the words moved since. */
export function replaceEdit(text: string, to: number, changes: readonly Change[], by: number): Edit | null {
  const here = changes.map((c) => ({ ...c, from: c.from + by, to: c.to + by }));
  const end = to + by + here.reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
  return join(text, here, { from: end, to: end });
}

/** The new words as a version of their own under the lines they came from, which stay as they are. */
export function belowEdit(text: string, from: number, to: number, changes: readonly Change[], by: number): Edit {
  const here = changes.map((c) => ({ ...c, from: c.from + by, to: c.to + by })), a = from + by, b = to + by;
  const rows = rowsIn(text, a, b), first = rows[0], last = rows[rows.length - 1], end = last?.to ?? b;
  // A line chosen from its first word to its last comes with its own marks: a point under a point.
  const lead = first?.pieces[0]?.from === a || first?.from === a, all = lead && (last?.pieces.at(-1)?.to ?? last?.to) === b;
  const start = all && first ? first.from : a, version = made(text, here, start, b).trim();
  const near = all && !!first?.item && /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(version), next = text.slice(end + 1).split("\n", 1)[0] ?? "";
  const indent = near ? first?.item?.indent ?? "" : "";
  const insert = `${near ? "\n" : "\n\n"}${indent}${version}${!near && next.trim() ? "\n" : ""}`, caret = end + insert.length - (!near && next.trim() ? 1 : 0);
  return { from: end, to: end, insert, selFrom: caret, selTo: caret };
}
