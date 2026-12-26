// Plan today (Labs): moving the date of slipped tasks, one after another, through the board's own saves. The board is read
// again first, a task somebody changed meanwhile is left as it is and named, and so is one that changed since when it is put
// back. Pure: the board is handed in. The rules are the ones of severalTasks.ts.
import type { BoardData, Task } from "./core";
import { before, failure, mayHaveSaved, whyNot, whyNotBack, withSaved } from "./severalTasks";
import type { Change, Changed } from "./severalTasks";

export interface DateBoard {
  /** The board read again from its source, or null when it could not be. */
  read: () => Promise<BoardData | null>;
  /** Saves one date and shows it on the board. Throws when it was not saved or not confirmed. */
  save: (t: Task, change: Change) => Promise<Task>;
  /** A save whose answer was lost turned out to be made. */
  found: (t: Task, now: Task) => void;
}
export interface DateRun {
  /** Saved, each with what it had before. */
  changed: Changed[];
  /** Why the others were left as they are, by task. */
  notes: Map<string, string>;
}
const UNREAD = "The board could not be read just now, so nothing was changed. Try again.";

async function run<T extends { id: string }>(steps: readonly T[], board: DateBoard, step: (x: T, now: BoardData) => { t: Task; what: Change } | string | null): Promise<DateRun> {
  const changed: Changed[] = [], notes = new Map<string, string>();
  let now = steps.length ? await board.read() : null;
  if (!now) { for (const s of steps) notes.set(s.id, UNREAD); return { changed, notes }; }
  for (const [i, s] of steps.entries()) {
    const next = step(s, now);
    if (next === null) continue;
    if (typeof next === "string") { notes.set(s.id, next); continue; }
    const { t, what } = next, was = before(now.tasks, t, now.board);
    try {
      const saved = await board.save(t, what);
      changed.push({ ...was, stamp: saved.updatedAt });
      now = { ...now, tasks: withSaved(now.tasks, saved, what) };
    } catch (e) {
      const f = failure(t.title, e);
      if (mayHaveSaved(e)) {
        // the answer was lost: the board says whether it was made
        const again = await board.read(), found = again?.tasks.find((x) => x.id === t.id);
        if (again) now = again;
        if (found && what.kind === "due" && found.due === what.to) { board.found(t, found); changed.push({ ...was, stamp: found.updatedAt }); continue; }
        notes.set(s.id, again ? f.text : `${f.text} It may have been changed all the same.`);
      } else notes.set(s.id, f.text);
      if (!f.goOn) { for (const rest of steps.slice(i + 1)) notes.set(rest.id, "Not tried, because the one before it could not be saved."); break; }
    }
  }
  return { changed, notes };
}

/** Gives each of `seen` (the tasks as they were on screen) the due date `to` names for it, or none. */
export const moveEach = (seen: readonly Task[], to: (t: Task) => string | null, board: DateBoard): Promise<DateRun> => run(seen, board, (t, now) => {
  const cur = now.tasks.find((x) => x.id === t.id), what: Change = { kind: "due", to: to(t) }, why = whyNot(t, cur, what, now.board);
  return why === "same" ? null : why ?? (cur ? { t: cur, what } : null);
});
export const moveDates = (seen: readonly Task[], to: string | null, board: DateBoard): Promise<DateRun> => moveEach(seen, () => to, board);

/** Puts back the dates one run changed (`to` is what it had set, null when it set several), only where nobody has changed the task since. */
export const putBack = (changed: readonly Changed[], to: string | null, board: DateBoard): Promise<DateRun> => run(changed, board, (c, now) => {
  const cur = now.tasks.find((x) => x.id === c.id), why = whyNotBack(c, cur, { kind: "due", to });
  return why === "same" ? null : why ?? (cur ? { t: cur, what: { kind: "due", to: c.due } } : null);
});
