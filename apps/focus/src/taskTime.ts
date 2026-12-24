// The time focused on one Board task, for the line on that task's sheet (`focus.task.time.v1`). Pure. It is worked out from the
// records of finished blocks this device keeps for the workspace. They say what a person did and when, so the answer is a total
// and a day, for Board, the app the task belongs to, and for the person themselves.
const BOARD_APP = "dev.mini.teamboard";

interface Asker { kind: string; appId?: string | undefined }
/** Never another app, and never an assistant working for either. */
export const mayAskTaskTime = (actor: Asker | undefined, run?: string): boolean =>
  !run && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === BOARD_APP));

interface Block { linkedTaskId?: string; focusedMin: number; completedAt: string }
/** `last`: when the latest of them ended (ms). `since`: the records are full, so blocks from before this are no longer counted. */
export interface TaskTime { minutes: number; last?: number; since?: number }

/** `kept` is how many records there is room for. */
export function taskTime(log: readonly Block[], task: unknown, kept: number): TaskTime {
  if (typeof task !== "string" || !task) return { minutes: 0 };
  const ended = (b: Block) => Date.parse(b.completedAt);
  const mine = log.filter((b) => b.linkedTaskId === task && b.focusedMin > 0 && Number.isFinite(ended(b)));
  if (mine.length === 0) return { minutes: 0 };
  const oldest = log.length >= kept ? Math.min(...log.map(ended).filter(Number.isFinite)) : undefined;
  return { minutes: mine.reduce((n, b) => n + b.focusedMin, 0), last: Math.max(...mine.map(ended)), ...(oldest === undefined ? {} : { since: oldest }) };
}
