// Tidy your tags (labs): the writes of one change, note by note, and of its Undo. Each note is read again right before it is
// written and is written only while it still says what the review showed, and the write itself is refused if anyone was quicker.
// Pure but for what it is handed, so every way it can go wrong is tested (test/tags.test.ts).
import { CHANGED_SINCE, type Note } from "../core";

export interface Write { id: string; title: string; before: string; after: string }
export type Left = { title: string; why: "changed" | "gone" | "open" | "failed"; words?: string };
export interface JobEnd { written: Write[]; left: Left[]; /** Notes it never came to. */ skipped: number; ended: "done" | "stopped" | "workspace" | "failing" }

export interface JobDeps {
  get: (id: string) => Promise<Note>;
  update: (id: string, text: string, expectedUpdatedAt: number) => Promise<Note>;
  /** The workspace and the store are still the ones the change was made for. */
  here: () => boolean;
  /** The note is open and holds words that are not saved yet. */
  typing: (write: Write) => boolean;
  /** It is written. False when the note is open and words were typed meanwhile: they are saved next, over this change. */
  wrote: (note: Note, write: Write) => unknown;
  explain: (e: unknown) => string;
}

const GONE = /^No note with id|in Trash/;
/** After this many failures one after another it stops: storage is not taking writes, and asking 500 times helps nobody. */
const GIVE_UP = 3;

export async function runWrites(writes: readonly Write[], deps: JobDeps, onProgress: (done: number) => void, stop: () => boolean): Promise<JobEnd> {
  const end: JobEnd = { written: [], left: [], skipped: 0, ended: "done" };
  let failing = 0;
  for (const [i, w] of writes.entries()) {
    const over = !deps.here() ? "workspace" : failing >= GIVE_UP ? "failing" : stop() ? "stopped" : null;
    if (over) return { ...end, ended: over, skipped: writes.length - i };
    const leave = (why: Left["why"], words?: string) => { end.left.push({ title: w.title, why, ...(words ? { words } : {}) }); };
    for (let attempt = 0; ; attempt++) {
      if (deps.typing(w)) { leave("open"); break; }
      try {
        const cur = await deps.get(w.id);
        if (!deps.here()) return { ...end, ended: "workspace", skipped: writes.length - i };
        if (cur.text !== w.before) { leave("changed"); break; }
        const saved = await deps.update(w.id, w.after, cur.updatedAt);
        failing = 0;
        if (saved.text !== w.after) { leave("changed"); break; }
        if (deps.here() && deps.wrote(saved, w) === false) { leave("open"); break; }
        end.written.push(w);
        break;
      } catch (e) {
        const said = String((e as Error)?.message ?? e);
        if (!deps.here()) return { ...end, ended: "workspace", skipped: writes.length - i };
        if (GONE.test(said)) { leave("gone"); break; }
        // Someone wrote it between the read and the write: once more, in case only its pin or its place changed.
        if (said.includes(CHANGED_SINCE)) { if (attempt === 0) continue; leave("changed"); break; }
        // The answer was lost, not the write: the note says so itself.
        const now = await deps.get(w.id).catch(() => null);
        if (now?.text === w.after) { failing = 0; if (deps.here() && deps.wrote(now, w) === false) leave("open"); else end.written.push(w); break; }
        failing++;
        leave("failed", deps.explain(e));
        break;
      }
    }
    onProgress(i + 1);
  }
  return end;
}
