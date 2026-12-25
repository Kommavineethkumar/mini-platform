// "Remind Ben": one short comment under an ask that nobody answered. Board and Portal draw the words and the button; when to offer
// it, what is sent and when it is not is here and in handover.ts. Over answerStore.ts, so a reminder that is on its way survives
// the row or the sheet it was pressed in and never goes twice: not for a second press, a lost answer, or a second window.
import { bareId, reasonOf, type CommentPorts, type TaskComment } from "./answer";
import { answerAt, begin, checkAnswer, sendAnswer, setAnswer, useAnswer } from "./answerStore";
import { openAsk, remindBody, waitWords, type OpenAsk } from "./handover";

export interface RemindRead<T> { task: T; comments: TaskComment[] }
export interface RemindPorts<T> extends CommentPorts { read(): Promise<RemindRead<T>> }
export interface Reminding<T> {
  /** The answer's key: one person, one ask. */
  id: string;
  ask: OpenAsk;
  /** Who is told. Undefined while nobody is chosen, or when they cannot be told: then nothing is offered. */
  to?: { id: string; name: string } | undefined;
  /** Who was asked, for the words. */
  name: string;
  due: string | null | undefined;
  meId: string;
  /** May write on this task. */
  may: boolean;
  ports: RemindPorts<T>;
  /** Why the task as it was just read waits for nobody any more, or undefined while it does. */
  over?(task: T): string | undefined;
  /** Gets the task as it was just read, before anything is sent. */
  seen(r: RemindRead<T>): void;
  /** The reminder is on the task. */
  sent?(): void;
}

/** Reads the task, and sends the reminder only if the ask still waits and nobody reminded them today. */
export async function remind<T>(o: Reminding<T> & { now?: () => number }): Promise<void> {
  const { id: key, to, ports } = o;
  if (!to || !begin(key)) return;
  const stop = (notice: string) => setAnswer(key, { phase: "idle", notice, attempt: undefined });
  let r: RemindRead<T>;
  try { r = await ports.read(); } catch (e) { setAnswer(key, { phase: "idle", notice: `${to.name} was not reminded. ${(ports.reason ?? reasonOf)(e)}` }); return; }
  o.seen(r);
  const over = o.over?.(r.task), now = openAsk(r.comments, o.ask.about);
  if (over) { stop(`${over}, so ${to.name} was not reminded.`); return; }
  // Answered, asked again or reminded meanwhile, also by a press of ours whose answer was lost: what was just read says so.
  if (now?.id !== o.ask.id || !waitWords(now, { name: o.name, due: o.due, now: (o.now ?? Date.now)() }).remind) { stop(""); return; }
  setAnswer(key, { phase: "idle" });
  await sendAnswer(key, ports, bareId(o.meId), { body: remindBody(to.id, now.about), parentId: now.id, known: r.comments.map(c => c.id) });
  if (answerAt(key).phase === "done") o.sent?.();
}

export interface RemindState {
  words: string;
  /** Long enough without an answer to say so, or somebody was reminded. */
  late: boolean;
  /** What went wrong with the last press. */
  notice: string;
  sending: boolean;
  act?: { label: string; press(): void } | undefined;
}
const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

export function useRemind<T>(o: Reminding<T>): RemindState {
  const now = Date.now(), a = useAnswer(o.id, midnight(now));
  // Sent a moment ago: said before the comments are read again.
  const sent = a.phase === "done" ? a.doneAt : 0, ask = sent > (o.ask.remindedAt ?? 0) ? { ...o.ask, remindedAt: sent } : o.ask;
  const w = waitWords(ask, { name: o.name, due: o.due, now }), sending = a.phase === "sending", { to } = o;
  const check = async () => { await checkAnswer(o.id, o.ports, bareId(o.meId)); if (answerAt(o.id).phase === "done") o.sent?.(); };
  const act = !o.may || !to ? undefined
    : a.phase === "unclear" ? { label: "Check again", press: () => void check() }
      : w.remind ? { label: sending ? `Reminding ${to.name}…` : `Remind ${to.name}`, press: () => void remind(o) } : undefined;
  return { words: w.words, late: w.late, notice: a.notice, sending, act };
}
