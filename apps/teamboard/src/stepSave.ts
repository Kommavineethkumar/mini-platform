// Saves one change to a task's steps by itself. It is made on the notes as the board has them, sent with what they were, and
// when someone changed them first they are read again and the same change is made on the new ones. So a tick never takes back
// what a teammate, an agent or another window wrote, and never carries unsaved typing along.
import { explain } from "./core";
import type { Task } from "./core";
import type { BoardApi } from "./portal";
import { mayHaveSaved } from "./severalTasks";
import { NOTES_MAX, changeSteps } from "./steps";
import type { StepChange } from "./steps";

export type StepSaved =
  | { ok: true; task: Task }
  /** The step is not on the board as it was seen; `task` is how the board has it. */
  | { ok: false; why: "changed"; task: Task }
  | { ok: false; why: "full" }
  /** `maybe`: the answer was lost and the board could not be read, so it may be saved all the same. */
  | { ok: false; why: "failed"; text: string; maybe: boolean };

/** The portal keeps no blank space at the end of notes. */
const stored = (notes: string): string => notes.replace(/\p{White_Space}+$/u, "");
const same = (a: string, b: string): boolean => stored(a) === stored(b);
/** Whether the notes with this change are too long; notes that already are may still be ticked and shortened. */
export const tooLong = (was: string, notes: string): boolean => notes.length > NOTES_MAX && notes.length > was.length;

const TRIES = 4;

export async function saveStep(api: Pick<BoardApi, "updateTask" | "task">, seen: Task, change: StepChange): Promise<StepSaved> {
  const here = (t: Task | null | undefined): t is Task => !!t && t.id === seen.id && t.boardId === seen.boardId && typeof t.notes === "string";
  const read = async (): Promise<Task | null> => {
    try { const { task } = await api.task(seen.id); return here(task) ? task : null; } catch { return null; }
  };
  const lost = (e: unknown, maybe: boolean): StepSaved => ({ ok: false, why: "failed", text: explain(e), maybe });
  let from = seen, fresh = false, last: unknown = null;
  for (let i = 0; i < TRIES; i++) {
    const notes = changeSteps(from.notes, change);
    if (notes === null) {
      if (fresh) return { ok: false, why: "changed", task: from };
      const now = await read();
      if (!now) return lost(new Error("The task could not be read just now."), false);
      from = now; fresh = true;
      continue;
    }
    if (notes === from.notes) return { ok: true, task: from };
    if (tooLong(from.notes, notes)) return { ok: false, why: "full" };
    try {
      const saved = await api.updateTask(seen.id, { notes, base: from });
      // The portal may have put a teammate's line beside it. Only an answer without the change is not a yes.
      if (!here(saved) || same(saved.notes, from.notes)) throw new Error("Board could not confirm this change.");
      return { ok: true, task: saved };
    } catch (e) {
      last = e;
      const refused = !mayHaveSaved(e);
      if (refused && (e as { code?: unknown }).code !== "conflict") return lost(e, false);
      const now = await read();
      if (!now) return lost(e, !refused);
      if (!refused) {
        // The answer was lost: the board says whether it was made. It is not sent again by itself.
        const made = same(now.notes, notes) || (change.kind === "tick" && changeSteps(now.notes, change) === now.notes);
        return made ? { ok: true, task: now } : lost(e, false);
      }
      from = now; fresh = true;
    }
  }
  return lost(last, false);
}
