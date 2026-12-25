// "I can help" to somebody who is stuck, sent once: one comment under what they said, which names them. Board and Portal draw the
// button; when it is offered, what is sent, when it is not and what is said then is here, over answerStore.ts. Nothing here gives
// anybody the task: that stays with the two of them.
import { bareId, reasonOf, type CommentPorts } from "./answer";
import { answerAt, begin, checkAnswer, finish, sendAnswer, setAnswer, useAnswer } from "./answerStore";
import { holderOf, whoHas, type GoingRead, type GoingTask } from "./going";
import { canHelpBody, helpingWords, stuckOf, type Stuck } from "./handover";

export interface HelpTask extends GoingTask { done?: boolean }
export interface HelpPorts<T extends HelpTask = HelpTask> extends CommentPorts { read(): Promise<GoingRead<T>> }
export interface Helping<T extends HelpTask = HelpTask> {
  ports: HelpPorts<T>; meId: string;
  /** Who has the task, and what they said, as this person sees it. */
  stuck: Stuck;
  /** Gets the task as it was just read. */
  seen(r: GoingRead<T>): void;
  /** Nobody waits for help here any more: nothing was sent, and the place that offered it goes. */
  over(words: string): void;
}

/** The task is read first: they may have moved on, somebody else may have it, or an earlier press may have arrived after all. */
export async function offerHelp<T extends HelpTask>(key: string, o: Helping<T>): Promise<void> {
  if (!begin(key)) return;
  const { by } = o.stuck, me = bareId(o.meId);
  let r: GoingRead<T>;
  try { r = await o.ports.read(); } catch (e) { setAnswer(key, { phase: "idle", notice: `Nothing was sent. ${(o.ports.reason ?? reasonOf)(e)}` }); return; }
  const now = stuckOf(r.comments, by.id), there = now?.helpers.find((h) => h.id === me);
  o.seen(r);
  if (now?.id === o.stuck.id && there) { finish(key, there.at); return; }
  setAnswer(key, { phase: "idle" });
  if (holderOf(r.task) !== by.id) o.over(`${whoHas(r.task)}, so nothing was sent.`);
  else if (r.task.done) o.over("This task is finished, so nothing was sent.");
  else if (!now) o.over(`${by.name} is not stuck any more, so nothing was sent.`);
  else if (now.id !== o.stuck.id) o.over(`${by.name} wrote something new about it, so nothing was sent. Read it first.`);
  else await sendAnswer(key, o.ports, o.meId, { body: canHelpBody(by.id), parentId: now.id, known: r.comments.map((c) => c.id) });
}

export interface HelpState {
  /** "Cy is helping", with this person from the moment their own is there. */
  words: string;
  /** What went wrong with the last press. */
  notice: string;
  sending: boolean;
  /** The words of the button, and its press; undefined when there is nothing to press. */
  act?: { label: string; press(): void } | undefined;
}
/** `may`: this person may comment on the task. Whoever is stuck, and whoever said it already, has nothing to press. */
export function useHelp<T extends HelpTask>(id: string, o: Helping<T> & { may: boolean }): HelpState {
  const { stuck } = o, me = bareId(o.meId), key = `${id}:${stuck.id}`, a = useAnswer(key), said = stuck.helpers.some((h) => h.id === me);
  // Sent a moment ago: said before the comments are read again.
  const helpers = said || a.phase !== "done" ? stuck.helpers : [...stuck.helpers, { id: me, name: "" }], sending = a.phase === "sending";
  const act = !o.may || stuck.by.id === me || said || a.phase === "done" ? undefined
    : a.phase === "unclear" ? { label: "Check again", press: () => void checkAnswer(key, o.ports, o.meId) }
      : { label: sending ? "Sending…" : "I can help", press: () => { if (answerAt(key).phase === "idle") void offerHelp(key, o); } };
  return { words: helpingWords(helpers, me, stuck.by.id), notice: said ? "" : a.notice, sending, act };
}
