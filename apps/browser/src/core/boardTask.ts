// The task an intent `create.task` made, when Board is the app that took it: read from the answer, for "Open the task". Pure.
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
