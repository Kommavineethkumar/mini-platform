// "Add to a task…": a session linked to a task on Board, so the task can open the whole session again. Board opens with what is
// being added and asks which task; nothing is written until the person chooses there. Only the session's title, its kind and
// the way back travel: no card, count, vote or name. Pure; `sendTo` (handoff.ts) opens Board.
import { handoffId, type SessionBack } from "./handoff";
import { LIMITS, oneLine } from "./model";

export const ADD_TO_TASK = "Add to a task…";
/** Board's own icon, as the rest of Mini draws it. */
export const TASK_ICON = "kanban";

/** What Board takes, under the one key `addWork`. `back` is what `parseParams` reads: Board keeps it and hands it back as it is. */
export interface AddWork { addWork: { v: 1; id: string; at: number; from: "creative"; title: string; back: SessionBack } }

export interface CardWork { from: "creative"; title: string; back: SessionBack & { card: string } }

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** The view params that open Board on "Add to a task" for this session. The title is one line with no
 *  control characters (Board refuses them), the same in the link and in `back`. */
export function toTask(s: SessionBack, at: number, id: string = handoffId()): AddWork {
  const title = oneLine(s.title.replace(CONTROL, " "), LIMITS.title) || "Untitled session";
  return { addWork: { v: 1, id, at, from: "creative", title, back: { session: s.session, title, kind: s.kind } } };
}

/** The way back from a task to the one card it was made from: what `teamboard.task.create.v1` takes as `work` and keeps on the task as
 *  a link. The card's words are its title there, cut to one line. */
export function cardWork(s: SessionBack, card: string, words: string): CardWork {
  const { back } = toTask(s, 0, "").addWork;
  return { from: "creative", title: oneLine(words.replace(CONTROL, " "), LIMITS.title) || back.title, back: { ...back, card } };
}
