// "How is it going?" sent once: the giver's question, and the holder's answer with a new due date where they need one. Board and
// Portal draw it; what is sent, when it is not, and what is said then is here. Over answerStore.ts, so an answer that is on its
// way or half typed survives the row or the sheet it was given in, and never goes twice.
import { addressParts } from "@mini/types";
import { bareId, reasonOf, unclear, type CommentPorts, type TaskComment } from "./answer";
import { answerAt, begin, sendAnswer, setAnswer } from "./answerStore";
import { askHowBody, dateWords, goingOf, goingWords, movedBody } from "./handover";

/** The part of a task read here. */
export interface GoingTask { assignee?: unknown; assigneeLabel?: string | null; due?: string | null; updatedAt?: number; /** The name of the column it is in. */ columnName?: string | null }
export interface GoingRead<T extends GoingTask = GoingTask> { task: T; comments: TaskComment[] }
export interface GoingPorts<T extends GoingTask = GoingTask> extends CommentPorts {
  read(): Promise<GoingRead<T>>;
  /** Changes the due date only while it is still `from`; fails with a conflict otherwise. */
  setDue(due: string, from: string | null): Promise<T>;
}
interface Common<T extends GoingTask> { ports: GoingPorts<T>; meId: string; /** Gets the task as it was just read. */ seen(r: GoingRead<T>): void }

export const holderOf = (t: GoingTask): string | undefined => { const p = typeof t.assignee === "string" ? addressParts(t.assignee) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };
export const whoHas = (t: GoingTask): string => `${t.assigneeLabel?.trim() || (holderOf(t) ? "Somebody else" : "Nobody")} has this task now`;
const why = (ports: CommentPorts, e: unknown): string => (ports.reason ?? reasonOf)(e);
const stop = (key: string, notice: string) => setAnswer(key, { phase: "idle", notice });

/** Asks whoever has the task, once a day at most. The task is read first: the answer, or the question, may already be there. */
export async function askHow<T extends GoingTask>(key: string, o: Common<T> & { holder: { id: string; name: string }; now?: () => number }): Promise<void> {
  if (!begin(key)) return;
  let r: GoingRead<T>;
  try { r = await o.ports.read(); } catch (e) { stop(key, `${o.holder.name} was not asked. ${why(o.ports, e)}`); return; }
  o.seen(r);
  if (holderOf(r.task) !== o.holder.id) { stop(key, `${whoHas(r.task)}, so ${o.holder.name} was not asked.`); return; }
  const g = goingOf(r.comments, { giver: bareId(o.meId), holder: o.holder.id, changedAt: r.task.updatedAt ?? 0 });
  // Asked from another window, or by a press whose answer was lost, or answered meanwhile: what was just read says so.
  if (!goingWords(g, { name: o.holder.name, due: r.task.due, now: (o.now ?? Date.now)() }).ask) { setAnswer(key, { phase: "idle", attempt: undefined }); return; }
  setAnswer(key, { phase: "idle" });
  await sendAnswer(key, o.ports, o.meId, { body: askHowBody(o.holder.id), known: r.comments.map(c => c.id) });
}

interface Tell<T extends GoingTask> extends Common<T> { /** The question it answers. */ parentId?: string | undefined }
async function readMine<T extends GoingTask>(key: string, o: Common<T>, not: string): Promise<GoingRead<T> | undefined> {
  let r: GoingRead<T>;
  try { r = await o.ports.read(); } catch (e) { stop(key, `${not} ${why(o.ports, e)}`); return undefined; }
  o.seen(r);
  if (holderOf(r.task) === bareId(o.meId)) return r;
  stop(key, `${not} ${whoHas(r.task)}.`);
  return undefined;
}

/** "On track" or "Stuck", as `body` says it of where the task is now, from the person who still has the task. */
export async function tellHow<T extends GoingTask>(key: string, o: Tell<T> & { body(place: string | null | undefined): string }): Promise<void> {
  if (!begin(key)) return;
  const r = await readMine(key, o, "Nothing was sent.");
  if (!r) return;
  setAnswer(key, { phase: "idle" });
  await sendAnswer(key, o.ports, o.meId, { body: o.body(r.task.columnName), parentId: o.parentId, known: r.comments.map(c => c.id) });
}

/**
 * Moves the due date from `from`, the one the person saw, to `to`, and then tells `asker` both. A date that somebody changed
 * meanwhile is left alone. When only the telling fails, `moved` keeps the words, and the next call sends those and moves nothing.
 */
export async function moveDue<T extends GoingTask>(key: string, o: Tell<T> & { asker: { id: string; name: string }; from: string | null; to: string }): Promise<void> {
  if (!begin(key)) return;
  const r = await readMine(key, o, answerAt(key).moved ? `${o.asker.name} was not told.` : "Nothing was changed.");
  if (!r) return;
  let body = answerAt(key).moved;
  if (!body) {
    const changed = (now: GoingRead<T>) => {
      o.seen(now);
      const due = now.task.due ?? null;
      stop(key, `Somebody changed the due date while you were choosing. ${due ? `It is ${dateWords(due)} now` : "It has none now"}, and ${o.asker.name} was not told. Choose again.`);
    };
    // Already on the wanted day: an earlier press whose answer was lost, or a teammate who chose the same.
    const there = (now: GoingRead<T>) => (now.task.due ?? null) === o.to;
    if (!there(r)) {
      if ((r.task.due ?? null) !== o.from) { changed(r); return; }
      try { o.seen({ ...r, task: await o.ports.setDue(o.to, o.from) }); }
      catch (e) {
        const conflict = Number((e as { status?: unknown } | null)?.status) === 409 || (e as { code?: unknown } | null)?.code === "conflict";
        if (!conflict && !unclear(e)) { stop(key, `Nothing was changed. ${why(o.ports, e)}`); return; }
        // Somebody was faster, or no answer came: the task itself says which.
        let now: GoingRead<T>;
        try { now = await o.ports.read(); } catch { stop(key, `Mini could not confirm the new date, and ${o.asker.name} was not told. Try again.`); return; }
        o.seen(now);
        if (!there(now)) {
          if ((now.task.due ?? null) !== o.from) changed(now); else stop(key, `Nothing was changed. ${why(o.ports, e)}`);
          return;
        }
      }
    }
    body = movedBody(o.asker.id, o.from, o.to, r.task.columnName);
  }
  setAnswer(key, { phase: "idle", moved: body });
  await sendAnswer(key, o.ports, o.meId, { body, parentId: o.parentId, known: r.comments.map(c => c.id) });
}
