// "Make this a task": one line of a note added to Board in one press, by the rules of the "Add to-dos to Board" sheet: the same
// reading of who and when, the same record of what was sent, so a line is never added twice. When something about it is not
// certain (a task there looks like it, a name nobody here has, a field this board asks for), nothing is added and the sheet is
// the place to look.
import { fromNote, rowsOf, taskInput } from "./model";
import { addOne, readBoard, readSent, settleOpen, why, type BoardDeps } from "./send";

export type Made = { is: "on" } | { is: "look" } | { is: "failed"; why: string };
export interface MakeOne { noteId: string; board: string; personal: boolean; me: string | null; today: string; /** The day the note was made. */ made?: string | undefined; /** The note as it is saved. */ text: string; line: number; /** The words after the box. */ words: string }

export async function makeOne(deps: BoardDeps, a: MakeOne, waiting?: (now: boolean) => void): Promise<Made> {
  try {
    const now = await readBoard(deps, a.personal), sent = await settleOpen(deps, a.noteId, await readSent(deps, a.noteId, a.board), now.tasks);
    const row = rowsOf(a.text, now, sent, { me: a.me, today: a.today, made: a.made }).rows.find((r) => r.line === a.line && r.text === a.words);
    if (row?.is === "there") return { is: "on" };
    if (!row?.on || row.hint || !row.title.trim() || now.needs.length) return { is: "look" };
    const got = await addOne(deps, { noteId: a.noteId, board: a.board, today: a.today, words: row.text, input: taskInput(row, fromNote(a.text), {}), seen: new Set(sent.map((s) => s.key)), instead: row.sent, tasks: now.tasks, ...(waiting ? { waiting } : {}) });
    return got.is === "failed" ? { is: "failed", why: got.why } : { is: "on" };
  } catch (e) { return { is: "failed", why: why(e) }; }
}
