// "Give it to…" in "What came of this board": a task nobody has goes to the person who was picked, through the Board's own action. The
// Board is read again on the press, so a task somebody took meanwhile is left with them and the person is told who has it.
import { codeOf, UNSURE, type BoardRead } from "./boardTasks";

export type Given =
  | { is: "given" }
  /** Somebody has it by now, it is done, or it is no longer there: nothing was changed. */
  | { is: "taken"; by: string } | { is: "done" } | { is: "gone" }
  | { is: "refused"; why: string };

const sentence = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim(); return !s || /[.?!]$/.test(s) ? s : `${s}.`; };

export async function giveTask(o: { task: string; to: { id: string; name: string }; read(): Promise<BoardRead>; update(input: { id: string; assignee: string }): Promise<unknown> }): Promise<Given> {
  const now = await o.read().catch(() => null), t = now?.tasks.get(o.task);
  if (!now) return { is: "refused", why: "The Board could not be read, so the task was not given to anyone. Try again." };
  if (!t) return now.whole ? { is: "gone" } : { is: "refused", why: "The Board did not list this task, so it was not given to anyone. Open it on the Board instead." };
  if (t.done) return { is: "done" };
  if (t.holder) return { is: "taken", by: t.holder };
  try { await o.update({ id: o.task, assignee: `user:${o.to.id}` }); return { is: "given" }; }
  catch (e) {
    if (!UNSURE.has(codeOf(e))) return { is: "refused", why: `The task was not given to ${o.to.name}. ${sentence(e)}`.trim() };
    // Only the answer was lost: the Board has the last word.
    const holder = (await o.read().catch(() => null))?.tasks.get(o.task)?.holder;
    if (holder === o.to.name) return { is: "given" };
    return holder ? { is: "taken", by: holder } : { is: "refused", why: `Mini could not confirm that ${o.to.name} has the task. Look at it on the Board before you try again.` };
  }
}
/** What to say when the task did not go to the person who was picked. */
export const notGiven = (g: Exclude<Given, { is: "given" }>): string =>
  g.is === "taken" ? `${g.by} has this task now, so nothing was changed.` : g.is === "done" ? "This task is done now, so nothing was changed." : g.is === "gone" ? "This task is no longer on the Board." : g.why;
