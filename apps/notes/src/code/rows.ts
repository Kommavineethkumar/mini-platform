// The note's lines and the file's in one list, for the changes on a card: what both have, what only the note has (`old`) and
// what only the file has (`new`), an old line before the new one in its place. Pure.
import { lineHunks, linesOf } from "../baton";

export interface CodeRow { kind: "same" | "old" | "new"; text: string }

export function codeRows(kept: string, now: string): CodeRow[] {
  const mine = linesOf(kept), out: CodeRow[] = [], add = (kind: CodeRow["kind"], lines: readonly string[]) => { for (const text of lines) out.push({ kind, text }); };
  let at = 0;
  for (const h of lineHunks(kept, now)) {
    add("same", mine.slice(at, h.start));
    add("old", mine.slice(h.start, h.end));
    add("new", h.lines);
    at = h.end;
  }
  add("same", mine.slice(at));
  return out;
}
