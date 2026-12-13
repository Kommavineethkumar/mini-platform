// A step that must run before the shell's own "Undo layout change" puts the panes back (Kin round one hundred and twenty).
// A leaf module: the store's `undoLayoutStep` asks it, and a feature that knows more about its own last layout change
// (frame/sidebar/kinBeside.ts, a Browser tab it moved to a new view) registers here, so neither imports the other. Round one
// hundred and twenty-three: not only the command asks first; the desk's own Undo and the Undo toasts that step back whatever
// change is last go through `undoLayoutStep` too.

/**
 * Each entry is asked in turn when "Undo layout change" (or another Undo through `undoLayoutStep`) runs. One that knows the step about to be undone is its own returns a
 * promise and does the undo itself (it may first wait, then put the panes back), resolving true when it put them back; otherwise it returns null and the command
 * undoes as before.
 */
export const layoutUndoFirst = new Set<() => Promise<boolean> | null>();

/** The first registered step that takes this undo over, or null when none does. A step that throws never blocks the undo. */
export function takeLayoutUndo(): Promise<boolean> | null {
  for (const f of layoutUndoFirst) {
    try { const p = f(); if (p) return p; } catch { /* the plain undo goes ahead */ }
  }
  return null;
}
