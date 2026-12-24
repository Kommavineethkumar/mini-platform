// A task given to Mini's own chooser (intent `create.task`): what its answer means in words, and the task it made when Board is the app
// that took it, for "Open the task". Pure.
export const BOARD_APP = "dev.mini.teamboard";
/** What a task on a board holds: the portal refuses more, and a personal board cuts it (apps/teamboard/src/steps.ts NOTES_MAX). */
export const BOARD_TITLE_MAX = 200, BOARD_NOTES_MAX = 10_000;

export const boardId = (v: unknown): string | undefined => (typeof v === "string" && /^tsk_[a-z0-9]{1,100}$/i.test(v) ? v : undefined);
/** `handler` names the app and what of it took the task: "dev.mini.teamboard/teamboard.task.create.v1". */
export function boardTaskId(r: { handler?: unknown; output?: unknown }): string | undefined {
  if (typeof r.handler !== "string" || !r.handler.startsWith(`${BOARD_APP}/`)) return undefined;
  const task = (r.output as { task?: { id?: unknown } | null } | null | undefined)?.task;
  return boardId(task?.id);
}

export interface TaskAnswer { ok: boolean; handler?: string | null; output?: unknown; status?: string; error?: { message?: string } }
/** `cancelled`: the person closed the chooser, so there is nothing to say. `unsure`: no answer came, and the task may be there. */
export type TaskSent = { kind: "added"; id?: string } | { kind: "pending" } | { kind: "cancelled" } | { kind: "refused" | "unsure"; text: string };
export const TASK_ADDED = "Task added", TASK_WAITS = "The task is waiting for your answer in Requests";
export async function sendTask(send: () => Promise<TaskAnswer>): Promise<TaskSent> {
  let r: TaskAnswer;
  try { r = await send(); } catch { return { kind: "unsure", text: "Mini couldn’t confirm that the task was added." }; }
  if (r.ok) { const id = boardTaskId(r); return { kind: "added", ...(id ? { id } : {}) }; }
  if (r.status === "pending") return { kind: "pending" };
  return r.status === "cancelled" ? { kind: "cancelled" } : { kind: "refused", text: r.error?.message ?? "Couldn’t add the task." };
}
/** A task Board named, and the place it was made in: its id means nothing on the board of another workspace. */
export interface MadeTask { id: string; at: string }
export function openMadeTask(task: MadeTask, d: { place(): string; say(text: string): void; open(view: { app: string; view: string; params: Record<string, unknown> }): void }): void {
  if (d.place() !== task.at) { d.say("That task is on the board of another workspace or project. Go back there to open it."); return; }
  d.open({ app: BOARD_APP, view: "main", params: { task: task.id } });
}
