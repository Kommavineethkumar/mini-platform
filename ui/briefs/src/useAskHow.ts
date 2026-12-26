// The giver's side of "How is it going?": what to say under a task somebody else has, and the one press that asks. Board and
// Portal draw the words and the button in their own rows; when to offer it, and what is said, is here and in handover.ts.
import { goingOf, goingWords, type HandoverComment } from "./handover";
import { askHow, type GoingPorts, type GoingRead, type GoingTask } from "./going";
import { checkAnswer, useAnswer } from "./answerStore";

/** One task as a list or a sheet shows it to the person who gave it. */
export interface Asking<T extends GoingTask> {
  /** The answer's key: one person, one task. */
  id: string;
  task: { due?: string | null; updatedAt?: number };
  meId: string; holder: { id: string; name: string };
  /** Undefined while they are not known: then nothing is said, and `blind` decides whether asking is offered. */
  comments: readonly HandoverComment[] | undefined;
  /** Offer it from the task alone, for a list that reads no comments of this row: they are read when it is pressed. */
  blind?: boolean;
  /** May write on this task. */
  may: boolean;
  nameOf?: (id: string) => string | undefined;
  ports: GoingPorts<T>;
  seen(r: GoingRead<T>): void;
}
export interface AskState {
  words: string;
  /** What went wrong with the last press. */
  notice: string;
  sending: boolean;
  /** The words of the button, and its press; undefined when there is nothing to press. */
  act?: { label: string; press(): void } | undefined;
}

const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

export function useAskHow<T extends GoingTask>(o: Asking<T>): AskState {
  const now = Date.now(), a = useAnswer(o.id, midnight(now));
  const g = goingOf(o.comments ?? [], { giver: o.meId, holder: o.holder.id, changedAt: o.task.updatedAt ?? 0 });
  // Sent a moment ago: said before the comments are read again.
  const sent = a.phase === "done" ? a.doneAt : 0;
  const w = goingWords(sent > (g.askedAt ?? 0) ? { ...g, askedAt: sent } : g, { name: o.holder.name, due: o.task.due, now, ...(o.nameOf ? { nameOf: o.nameOf } : {}) });
  const known = !!o.comments || sent > 0, sending = a.phase === "sending";
  const act = !o.may ? undefined
    : a.phase === "unclear" ? { label: "Check again", press: () => void checkAnswer(o.id, o.ports, o.meId) }
      : w.ask && (known || o.blind) ? { label: sending ? `Asking ${o.holder.name}…` : `Ask ${o.holder.name} how it is going`, press: () => void askHow(o.id, { ports: o.ports, meId: o.meId, holder: o.holder, seen: o.seen }) }
        : undefined;
  return { words: known ? w.words : "", notice: a.notice, sending, act };
}
