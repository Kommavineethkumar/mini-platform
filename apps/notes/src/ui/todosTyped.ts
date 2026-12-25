// The first to-dos a person types in a note, told to Mini so that it can offer the Board for them (@mini/sdk/firstDone). Only a note
// that got its to-dos while it was open here, and only its id: nothing it says.
import { crossing, tellFirstDone } from "@mini/sdk/firstDone";
import { useEffect, useRef } from "preact/hooks";
import type { Sel } from "./types";

/** Fewer than this is a reminder, not work to move along. */
export const ENOUGH_TODOS = 3;

/** `settled`: `todos` counts what the note says now. `fixed`: the note is only looked at here. */
export function useTodosTyped({ sel, todos, settled, fixed }: { sel: Sel; todos: number; settled: boolean; fixed: boolean }): void {
  const id = sel.kind === "note" ? sel.id : "", key = `${sel.kind} ${id}`;
  // A new note gets its id on its first save: it is the same note, being typed in.
  const at = useRef({ key, isNew: sel.kind === "new", n: 0 }), typed = useRef(crossing()).current;
  if (at.current.key !== key) at.current = { key, isNew: sel.kind === "new", n: at.current.n + (at.current.isNew && id ? 0 : 1) };
  const done = typed(at.current.n, settled && sel.kind !== "none", todos >= ENOUGH_TODOS) && !fixed && !!id;
  useEffect(() => tellFirstDone(done ? { what: "todos.typed", id } : null), [done, id]);
}
