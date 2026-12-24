// Carry on from last time, with the Board: some of the actions the last session left became tasks (cardTasks.ts), and the Board
// knows which of those were done since. Those are not brought in again, and the line says how many they are (lastTimeText). One
// that is brought keeps its task: the new card gets a link to the same one, written with the card, so nobody makes a second. A card that
// was made from a task keeps it by its source, with no link to write.
//
// Only a task the Board says is done is left out. One it does not list, or a Board that is not here or does not answer, says
// nothing: its action is offered as before.
import { cardTaskId, type CardTask } from "./cardTaskItems";
import { standing, type BoardRead } from "./cardTasks";
import { LAST_LIMITS, type BroughtCard, type LastTime } from "./lastTime";

/** The longest the line waits for the Board. An answer that comes later changes the line. */
export const BOARD_WAIT_MS = 700;

/** The Board's tasks among the actions. */
export const tasksIn = (l: LastTime): string[] => l.cards.flatMap((c) => (c.task ? [c.task.task] : []));

/** What is still to do of `l`, going by what the Board said (null: nothing), and how many of its actions are done there. */
export function sinceThen(l: LastTime, read: BoardRead | null): LastTime {
  const cards: LastTime["cards"] = [];
  let done = 0, writes: number = LAST_LIMITS.writes - 1;
  for (const c of l.cards) {
    const s = c.task && standing(read, c.task.task);
    if (s?.is === "known" && s.state.done) { done++; continue; }
    // A task that was deleted on the Board leaves no mark on a card, so none comes along.
    const one = s?.is === "gone" ? { id: c.id, card: c.card } : c;
    writes -= one.task && !one.task.from ? 2 : 1;
    if (writes >= 0 && cards.length < LAST_LIMITS.cards) cards.push(one);
  }
  return { ...l, cards, done };
}

/** The writes that bring the cards in, each only where nothing is yet: every card, and right after it the link to its task. */
export function broughtOps(made: readonly BroughtCard[]): { op: "set"; id: string; value: BroughtCard["card"] | CardTask; ifSeq: 0 }[] {
  return made.flatMap(({ id, card, task }) => [
    { op: "set" as const, id, value: card, ifSeq: 0 as const },
    ...(task ? [{ op: "set" as const, id: cardTaskId(id), value: { ...task, card: id }, ifSeq: 0 as const }] : []),
  ]);
}
