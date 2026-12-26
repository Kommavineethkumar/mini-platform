// A week after somebody got a teammate started, or once all first steps are done: what became of it, for the one who did (docs/design/project-starters.md, "A week later").
// It says only what everybody in the place can read already, the first task and the first steps, and it never says that something
// was not done. Pure. weekInStore.ts reads, frame/WeekInCard.tsx draws.
import { tasksOf, type Hello } from "./firstDay";
import { countDone, type Progress, type Step } from "./firstSteps";
import type { Member, OnBoard } from "./newHere";

/** From a week after the hello, for a week. */
export const WEEK_MS = 7 * 864e5;
export interface WeekIn { hello: Hello; to: Member; facts: string[]; /** All first steps are done, and it is not a week yet. */ early: boolean }
/** One hello, as it was left: a later one to the same person is another one. */
export const weekKey = (h: Pick<Hello, "id" | "seq">): string => `${h.id}@${h.seq}`;

/** Were all first steps done after the hello? Somebody who had done them before it did not do them because of it. */
export const didAll = (hello: Pick<Hello, "at">, steps: readonly Step[], done: Progress | undefined): boolean => !!done && steps.length > 0 && done.at > hello.at && countDone(steps, done.done) === steps.length;
/** Has `me` got somebody started in the last two weeks, so that there may be something to say? */
export const mayTell = (h: Hello, me: string, now: number): boolean => h.by.id === me && !h.ahead && now - h.at < 2 * WEEK_MS;

/** The teammates `me` got started a week ago, or whose first steps are `all` done, the longest ago first. What was got ready before they came has no first day to count from. */
export function weekSince(hellos: readonly Hello[], members: readonly Member[], me: string, now: number, all: (h: Hello) => boolean = () => false): { hello: Hello; to: Member; early: boolean }[] {
  return hellos.filter((h) => mayTell(h, me, now) && (now - h.at >= WEEK_MS || all(h))).sort((a, b) => a.at - b.at)
    .flatMap((hello) => { const to = members.find((m) => m.userId === hello.to && m.name.trim()); return to ? [{ hello, to, early: now - hello.at < WEEK_MS }] : []; });
}

/** What became of it, a sentence each. Nothing about steps when none is ticked: ticking them is up to the person. */
export function weekFacts(h: Pick<Hello, "task">, to: Pick<Member, "userId" | "role">, board: OnBoard | null, steps: readonly Step[], done: Progress | undefined, early = false): string[] {
  const out: string[] = [], first = h.task && board?.tasks.find((t) => t.id === h.task?.id), open = board ? tasksOf(board, to.userId) : [], n = done ? countDone(steps, done.done) : 0;
  if (first && first.assignee === `user:${to.userId}`) out.push(first.column === board?.done ? `“${first.title}” is finished.` : `“${first.title}” is still open.`);
  if (n && !early) out.push(n === steps.length ? "All of the first steps are done." : `${n} of ${steps.length} first steps are done.`);
  if (board && to.role !== "viewer") {
    const others = open.filter((t) => t.id !== first?.id).length;
    if (!open.length) out.push("No open task is theirs now.");
    else if (others) out.push(first && open.includes(first) ? `${others} more open ${others === 1 ? "task is" : "tasks are"} theirs.` : `${others} open ${others === 1 ? "task is" : "tasks are"} theirs.`);
  }
  return out;
}
