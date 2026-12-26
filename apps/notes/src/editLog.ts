// Undo in a note that others write in too. Laying a teammate's edit into the text box ends the box's own undo history, and
// taking the whole text back a step would take their words back with mine. So my own edits are kept here, and undoing one
// takes out exactly that edit from the note as it stands now, laid together the way two people's edits are (mergeNotes.ts).
import { mergeNotes } from "./mergeNotes";

interface Step { before: string; after: string; at: number }

/** Typing with pauses shorter than this is one step. */
const STEP_MS = 800;
/** Steps kept for one visit to a note. */
const STEPS = 100;

export type Undone = { ok: true; text: string } | { ok: false; why: "nothing" | "changed" };

export class EditLog {
  private done: Step[] = [];
  private taken: Step[] = [];
  private note = "";
  /** Set once someone else's edit went into the text box: from then on undo is answered here, not by the box. */
  on = false;

  /** The note being written in, as it reads now. Another note starts a log of its own; a new note keeps its log as it gets its id. */
  at(note: string, text: string): void {
    if (note === this.note) return;
    if (this.note !== "new" || this.done.at(-1)?.after !== text) { this.done = []; this.taken = []; this.on = false; }
    this.note = note;
  }
  typed(before: string, after: string, now: number): void {
    if (before === after) return;
    this.taken = [];
    const last = this.done.at(-1);
    if (last && last.after === before && now - last.at < STEP_MS) { last.after = after; last.at = now; return; }
    this.done.push({ before, after, at: now });
    if (this.done.length > STEPS) this.done.shift();
  }
  /** The note without my last edit. An edit whose words someone changed since cannot be taken out, and is let go. */
  undo(text: string): Undone { return this.step(this.done, this.taken, text, (s) => [s.after, s.before]); }
  redo(text: string): Undone { return this.step(this.taken, this.done, text, (s) => [s.before, s.after]); }

  private step(from: Step[], to: Step[], text: string, way: (s: Step) => [string, string]): Undone {
    for (let s = from.pop(); s; s = from.pop()) {
      const [was, next] = way(s), out = mergeNotes(was, next, text);
      if (out === null) return { ok: false, why: "changed" };
      // Someone took the same words out already: on to the edit before it.
      if (out === text) continue;
      to.push({ ...s, at: 0 });
      return { ok: true, text: out };
    }
    return { ok: false, why: "nothing" };
  }
}

/** Where the caret goes after `before` became `after`: behind the words that changed. */
export function changedAt(before: string, after: string): number {
  let end = 0;
  const most = Math.min(before.length, after.length);
  while (end < most && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return after.length - end;
}
