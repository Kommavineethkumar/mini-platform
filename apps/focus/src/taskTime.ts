// The time focused on one Board task, for the line on that task's sheet (`focus.task.time.v1`). Pure, and counted the way
// "Where your time went" counts (spentTime.ts). The records say what a person did and when, so the answer is a total and a
// day, for Board, the app the task belongs to, and for the person themselves.
import { taskIdOf } from "./planned";
import { countedAs, KEPT_BLOCKS, spentOf } from "./spentTime";

const BOARD_APP = "dev.mini.teamboard";

interface Asker { kind: string; appId?: string | undefined }
/** Never another app, and never an assistant working for either. */
export const mayAskTaskTime = (actor: Asker | undefined, run?: string): boolean =>
  !run && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === BOARD_APP));

/** `last`: when the latest of them ended (ms). `since`: the records are full, so blocks from before this are no longer counted. */
export interface TaskTime { minutes: number; last?: number; since?: number }

export function taskTime(digests: unknown, task: unknown): TaskTime {
  const spent = spentOf({ digests }) ?? [], id = taskIdOf(task), key = countedAs(spent);
  const mine = id ? spent.filter((s) => s.minutes > 0 && key(s) === `task:${id}`) : [];
  const [last] = mine, oldest = spent[spent.length - 1];
  if (!last) return { minutes: 0 };
  return { minutes: mine.reduce((n, s) => n + s.minutes, 0), last: last.at, ...(spent.length >= KEPT_BLOCKS && oldest ? { since: oldest.at } : {}) };
}
