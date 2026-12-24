// What came of the cards that became tasks (cardTasks.ts), for the recap and the words it gives away: how many are done, and
// where each one stands. Only what the Board said when it was looked at; a task it did not tell of is left out. Who has a task is
// on the Board for everyone to read, so it may stand in a copy; who wrote or voted still never does.
import { standingWords, type Standing } from "./cardTasks";
import type { CardTask } from "./cardTaskItems";
import type { TaskMark, TasksFor } from "./model";
import type { NextCard } from "./nextJobs";

export interface TaskOutcome extends TaskMark { /** "Ben · Doing", "Done". */ words: string }
export type Outcomes = ReadonlyMap<string, TaskOutcome>;

/** Where each card's task stands, by card, from the tasks the board shows (CardTask.tsx `shown`). */
export const outcomesOf = (shown: ReadonlyMap<string, { standing: Standing }>): Outcomes =>
  new Map([...shown].flatMap(([card, { standing: s }]) => {
    if (s.is !== "known") return [];
    const { done, column, holder } = s.state;
    return [[card, { done, column, ...(holder ? { holder } : {}), words: standingWords(s) }]];
  }));

export const marksOf = (o: Outcomes): TasksFor => (card) => o.get(card);

/** "On the Board: 2 of 5 tasks done"; null while no card has a task the Board told of. */
export function outcomeLine(o: Outcomes): string | null {
  const n = o.size, done = [...o.values()].filter((t) => t.done).length;
  if (n === 0) return null;
  return `On the Board: ${n === 1 ? (done ? "1 task, done" : "1 task, not done yet") : done === n ? `all ${n} done` : `${done} of ${n} tasks done`}`;
}

/** How many of the cards that ask for something (`taskCards`, the ones it ticks) have no task yet. Which cards those are never depends on votes, so the number may stand while they are hidden. */
export const couldBeTasks = (cards: readonly NextCard[], task: (card: string) => CardTask | undefined): number => cards.filter((c) => c.on && !task(c.id)).length;
/** "3 more could be tasks" after what came of the others, else "3 cards could be tasks on the Board". */
export const couldWords = (n: number, more: boolean): string =>
  more ? `${n} more could be ${n === 1 ? "a task" : "tasks"}` : `${n === 1 ? "1 card could be a task" : `${n} cards could be tasks`} on the Board`;
