// "That time is free again": time set aside for a task that is done, that somebody else has now, or that is no longer on the
// board, while the time itself is still to come. Pure: which blocks those are, the words for them, and what may be freed for
// Board (freeForApp.ts asks and writes). useSpent.ts reads and writes for this screen, SpentLine.tsx draws. Nothing is freed by itself.
import { BOARD_APP } from "./about";
import { dayWords, name as short, plain, type Said } from "./landedOn";
import { clock, startOfDay, type EventAbout, type ScheduleEvent, type Span } from "./model";
import type { BoardTask, PlanTask, TaskBlock } from "./taskBlocks";

/** Why a block is no longer needed. `who` has a task that was handed on. */
export type Why = { is: "done" } | { is: "handed"; who: string } | { is: "gone" };
export interface Spent { block: TaskBlock; why: Why }

/** What the Board said. `whole`: every task it has is in it, so one that is not there is not on that board. */
export interface BoardSaid { tasks: readonly (PlanTask & Partial<Pick<BoardTask, "with">>)[]; whole: boolean }
/** Which board that was: in a team each project has its own, and a block says which one its task is on. */
export interface Here { team: boolean; project: string | undefined }

const sameBoard = (about: EventAbout | undefined, here: Here): boolean =>
  !here.team || (about?.project !== undefined && about.project === (here.project ?? "").split("/").at(-1));

/** Why the time is not needed, or null: it is, or nobody said. Of a block for several things every one has to be done. */
export function whyOf(e: Pick<ScheduleEvent, "about">, of: TaskBlock["of"], said: BoardSaid, here: Here): Why | null {
  const known = of.map((t) => said.tasks.find((x) => x.id === t.key)), [task] = known, [thing] = of;
  if (!thing) return null;
  if (known.every((t) => t?.done)) return { is: "done" };
  if (of.length > 1 || thing.app !== BOARD_APP) return null;
  if (task) return task.with && !task.mine ? { is: "handed", who: task.with } : null;
  return said.whole && sameBoard(e.about, here) ? { is: "gone" } : null;
}

/** Whether a block is one that a press may free: all of it is still to come, and it is one time, not a series. */
export const canFree = (b: Pick<TaskBlock, "value" | "repeating">, now: number): boolean => !b.repeating && (b.value.repeat ?? "none") === "none" && b.value.start > now;

/** The blocks still to come that start in `drawn` and are not needed any more, soonest first. */
export const spentIn = (blocks: readonly TaskBlock[], said: BoardSaid, here: Here, now: number, drawn: Span): Spent[] =>
  blocks.flatMap((block) => {
    const why = canFree(block, now) && block.value.start >= drawn.start && block.value.start < drawn.end ? whyOf(block.value, block.of, said, here) : null;
    return why ? [{ block, why }] : [];
  });

// ------------------------------------------------------------------ what was left

/** On this device: the blocks the person chose to leave, by event and time, read and kept as landedOn.ts does its own. */
export const LEFT_KEY = "schedule.spent.v1";
export const leftKey = (b: Pick<TaskBlock, "id" | "value">): string => `${b.id}@${b.value.start}`;

// ------------------------------------------------------------------ words

/** In the event's window. */
export const whySaid = (why: Why): string =>
  why.is === "done" ? "Done on Board." : why.is === "handed" ? `${why.who} has this task now.` : "This task is no longer on the board.";

/** "today at 3 PM". */
const atWords = (start: number, now: number, hour12: boolean): string => `${dayWords(startOfDay(start), now)} at ${clock(start, hour12)}`;

/** The line above the week. */
export function spentSaid(spent: readonly Spent[], now: number, hour12: boolean): Said {
  const [first] = spent;
  if (!first) return [];
  if (spent.length === 1) {
    const { why, block } = first, name = { name: short(block.value.title) }, when = atWords(block.value.start, now, hour12);
    return why.is === "done" ? [name, ` is done, and its time ${when} is still taken.`]
      : why.is === "handed" ? [{ name: why.who }, " has ", name, ` now, and your time for it ${when} is still taken.`]
      : [name, ` is no longer on the board, and its time ${when} is still taken.`];
  }
  const all = (is: Why["is"]) => spent.every((s) => s.why.is === is);
  return [`${spent.length} blocks are for tasks ${all("done") ? "that are done" : all("handed") ? "that others have now" : all("gone") ? "that are no longer on the board" : "you no longer have to do"}.`];
}
export const spentPlain = (spent: readonly Spent[], now: number, hour12: boolean): string => plain(spentSaid(spent, now, hour12));
/** What the message after it says. */
export const freedSaid = (n: number): string => (n === 1 ? "That time is free again" : `Freed ${n} blocks of time`);
