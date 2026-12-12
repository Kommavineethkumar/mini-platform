// Tide (labs.tide; command.html#tide): which notice leaves the toast stack when a new one comes and the stack is full.
//
// The shell keeps four ordinary notices at most (the kit shows three and folds the rest). Without Tide the oldest simply
// goes, so a burst of notices could push out a toast whose Undo was still good, and while the window was hidden (Tide
// pauses notices then) a fifth notice took the first away before anyone could read it. The hub: "Toasts with Undo
// (NTF-01) stay as they are", and "notifications do not stack. They gather into one line."
//
// With Tide on, the one that goes is the oldest whose action is no longer good (or that has none), so a toast with a live
// Undo stays up through its own window; only when every notice in the stack has a live action does the oldest go, as
// before. With Missed notices on too (labs.tideline), a notice pushed out before it was seen collects in the tide line,
// by the same rule as one that timed out while the person was elsewhere (state/store.ts `toast`, `collectMissed`). It
// only decides which notice leaves the stack: nothing is run, answered or sent, and approval requests are never here.

/** The notices to take out of `stack` (oldest first, as raised) so that `room` remain. Without Tide (`tide` false): the
 *  oldest. With it: the oldest for which `live` is false first, then the oldest of the rest. */
export function pushedOut<T>(stack: readonly T[], room: number, live: (t: T) => boolean, tide: boolean): T[] {
  const over = stack.length - Math.max(0, room);
  if (over <= 0) return [];
  if (!tide) return stack.slice(0, over);
  const out = new Set<T>();
  for (const t of stack) if (out.size < over && !live(t)) out.add(t);
  for (const t of stack) if (out.size < over) out.add(t);
  return stack.filter((t) => out.has(t));
}
