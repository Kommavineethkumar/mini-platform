// Find in files: where the person was in the list, for as long as the Editor is open. Opening a result puts the panel away, so
// coming back for the next one starts from the same place, with the same Match case, Whole word, Regex and folder. The search itself runs again: files change.
import type { ResultTarget } from "./search";

export interface FindMemory {
  query: string;
  caseSensitive: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  /** The folder it looked in, when it was asked of one. */
  folder?: string;
  /** The result the list was on. */
  at?: ResultTarget;
}

/** What to go back to when the panel opens with `query`: nothing when it is another search. */
export const memoryFor = (memory: FindMemory | null | undefined, query: string): FindMemory | null => (memory && query.trim() && memory.query === query ? memory : null);

/**
 * The row of `at` in a new list: the very line, else the nearest one still found in that file (lines move as a file is edited),
 * else the top.
 */
export function rowOf(targets: readonly ResultTarget[], at: ResultTarget | undefined): number {
  if (!at) return 0;
  let best = -1, far = Infinity;
  targets.forEach((t, i) => {
    if (t.path !== at.path) return;
    const off = Math.abs(t.line - at.line);
    if (off < far) { best = i; far = off; }
  });
  return Math.max(0, best);
}
