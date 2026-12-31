// Undo where the text box's own cannot be used: once a text was put into the box other than by typing (an edit of the Agent's, a
// teammate's or another window's, a box ticked in the preview, another note), the browser's history is of a text that is gone, and
// its Redo writes those words into whatever stands there now. Taking the whole text back a step would also take their words back
// with mine. So my own edits are kept here, and undoing one takes out exactly that edit from the note as it stands now, laid
// together the way two people's edits are (mergeNotes.ts).
import { mergeNotes } from "./mergeNotes";

interface Step { before: string; after: string; at: number; /** A letter or two: typing, which goes on in one step. */ letters: boolean }
interface Kept { done: Step[]; taken: Step[] }

/** Typing with pauses shorter than this is one step. */
const STEP_MS = 800;
/** Steps kept for one note, and about how many letters they may hold: a long note keeps fewer. */
const STEPS = 100, STEPS_CHARS = 8_000_000;
/** Notes whose steps are kept, the ones written in last. */
const NOTES = 8;

export type Undone = { ok: true; text: string } | { ok: false; why: "nothing" | "changed" };

export class EditLog {
  private notes = new Map<string, Kept>();
  private kept: Kept = { done: [], taken: [] };
  private note = "";

  /** The note being written in, as it reads now. Each note has a log of its own, there again when the person comes back; a new note keeps its log as it gets its id. */
  at(note: string, text: string): void {
    if (note === this.note) return;
    if (this.note === "new") {
      this.notes.delete("new");
      if (this.kept.done.at(-1)?.after === text) this.notes.set(note, this.kept);
    }
    this.note = note;
    this.kept = this.notes.get(note) ?? { done: [], taken: [] };
  }
  /** Whether there is an edit of this note to take back or to put back. */
  get any(): boolean { return this.kept.done.length + this.kept.taken.length > 0; }
  /** Other notes are read from now on: nothing of these is needed again. */
  forget(): void { this.notes.clear(); this.kept = { done: [], taken: [] }; this.note = ""; }

  /** `word`: a word is being put together (Japanese, Chinese, Korean): all of it is one step, however long it takes and whatever it is on the way. */
  typed(before: string, after: string, now: number, word?: "begins" | "goes on"): void {
    if (before === after) return;
    const { done } = this.kept, last = done.at(-1), letters = Math.abs(after.length - before.length) <= 2;
    this.kept.taken = [];
    if (last && last.after === before && (word === "goes on" || (!word && last.letters && letters && now - last.at < STEP_MS))) { last.after = after; last.at = now; return; }
    done.push({ before, after, at: now, letters: letters && !word });
    let room = STEPS_CHARS, from = done.length - 1;
    for (; from > 0 && done.length - from < STEPS; from--) {
      room -= done[from]?.after.length ?? 0;
      if (room <= 0) break;
    }
    done.splice(0, from);
    this.notes.delete(this.note);
    this.notes.set(this.note, this.kept);
    for (const old of this.notes.keys()) { if (this.notes.size <= NOTES) break; this.notes.delete(old); }
  }
  /** The text box took an edit back (or put it back) by itself, so the note reads `after` now. Its steps need not be mine: what fits none is an edit like any other. */
  stepped(before: string, after: string, redo: boolean, now: number): void {
    const { done, taken } = this.kept, from = redo ? taken : done, to = redo ? done : taken;
    let at = from.length - 1;
    while (at >= 0 && (redo ? from[at]?.after : from[at]?.before) !== after) at--;
    if (at < 0) { this.typed(before, after, now); this.kept.taken = taken; return; }
    to.push(...from.splice(at).reverse().map((s) => ({ ...s, at: 0 })));
  }
  /** The note without my last edit. An edit whose words someone changed since cannot be taken out, and is let go. */
  undo(text: string): Undone { return this.step(this.kept.done, this.kept.taken, text, (s) => [s.after, s.before]); }
  redo(text: string): Undone { return this.step(this.kept.taken, this.kept.done, text, (s) => [s.before, s.after]); }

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
