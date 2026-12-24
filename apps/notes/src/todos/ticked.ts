// To-dos ticked off lately, told to Check-ins (`notes.todos.ticked.v1`). A tick has no time of its own, so only what a note's kept
// versions prove is answered: a version set aside after the moment asked about still had the line open, and the note as it reads
// now has it ticked. A line written and ticked within one editing burst, reworded since, or older than the kept versions is left
// out rather than guessed at. Pure, no imports but the note rules.
import { TASK_LINE, scanLines, type Note, type Revision } from "../core";
import { dueOf, noteName, plainWords, withoutDate } from "./model";

export interface TickedTodo {
  id: string; noteId: string;
  /** The note's title. */
  note: string;
  /** Its words as people read them, without the date when that ends the line. */
  text: string;
}

/** How many open and ticked boxes there are for each line of words. */
function boxes(markdown: string): Map<string, { open: number; done: number; line: number }> {
  const out = new Map<string, { open: number; done: number; line: number }>();
  scanLines(markdown).forEach(({ text, code }, line) => {
    const m = code ? null : text.match(TASK_LINE), words = (m?.[3] ?? "").slice(1).trim();
    if (!m || !words) return;
    const had = out.get(words) ?? { open: 0, done: 0, line };
    out.set(words, m[2] === " " ? { ...had, open: had.open + 1 } : { ...had, done: had.done + 1, line });
  });
  return out;
}

/** Whether a note can hold a to-do ticked since then, before its versions are read. */
export const mayHoldTicked = (n: Pick<Note, "text" | "updatedAt">, since: number): boolean =>
  typeof n.text === "string" && n.updatedAt >= since && /\[[xX]\]/.test(n.text);

/** The to-dos of a note that were open at `since` or later and are ticked now, in the order written. */
export function tickedSince(note: Pick<Note, "id" | "text">, revisions: readonly Revision[], since: number, today: string): TickedTodo[] {
  // A version was the note's text until it was set aside, so one set aside after `since` shows how the note read by then.
  const then = revisions.filter((r) => typeof r?.text === "string" && r.savedAt >= since).map((r) => boxes(r.text));
  if (!then.length) return [];
  const title = noteName(note.text);
  return [...boxes(note.text)].flatMap(([words, now]): TickedTodo[] => {
    // Two lines can hold the same words: more of them are ticked now than were then.
    if (!then.some((b) => { const had = b.get(words); return !!had && had.open > 0 && now.done > had.done; })) return [];
    const shown = plainWords(words), due = dueOf(words, today);
    return [{ id: `${note.id}:${now.line}`, noteId: note.id, note: title, text: (due ? withoutDate(shown, due, today) : shown).slice(0, 200) }];
  });
}
