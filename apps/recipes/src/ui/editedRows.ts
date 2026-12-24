// Motion for the rows of a form that are edited in place (a recipe's inputs and steps). They have no name of their own and are
// drawn by number, so that the keyboard stays where it was when one goes. Here each one keeps an id, so that the one taken out
// fades where it stood, the others slide up to it, and what stands under the group follows (docs/design/design-system/motion.md).
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { afterUnfold, beforeUnfold, useListMotion, type Unfold } from "@mini/kit";

export interface RowIds { rows: readonly object[]; ids: readonly string[]; next: number }

/** Pure: the ids of `rows` after a change. An edit replaces a row in its place; a removal keeps the very objects that stay. */
export function rowIds(was: RowIds, rows: readonly object[]): RowIds {
  if (rows === was.rows) return was;
  let next = was.next;
  const fresh = () => `r${next++}`;
  const ids = rows.length < was.rows.length
    ? rows.map((r) => was.ids[was.rows.indexOf(r)] ?? fresh())
    : rows.map((_, i) => was.ids[i] ?? fresh());
  return { rows, ids, next };
}

export function useEditedRows(rows: readonly object[]): { ref: RefObject<HTMLDivElement>; ids: readonly string[] } {
  const ref = useRef<HTMLDivElement>(null);
  const kept = useRef<RowIds>({ rows: [], ids: [], next: 0 });
  kept.current = rowIds(kept.current, rows);
  const { ids } = kept.current;
  useListMotion(ref, ids);
  // Read while the old rows are still there, as useListMotion does.
  const count = useRef(rows.length);
  const under = useRef<Unfold | null>(null);
  if (count.current !== rows.length && !under.current && ref.current) under.current = beforeUnfold(ref.current, false);
  useLayoutEffect(() => {
    count.current = rows.length;
    const was = under.current;
    under.current = null;
    if (was) afterUnfold(was, []);
  }, [rows.length]);
  return { ref, ids };
}
