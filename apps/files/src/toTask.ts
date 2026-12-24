// "Add to a task…" for the open file or folder: Board asks which task, and the task then has a link that opens it here again. Only
// where it is and what it is called travels, never what is in it, and Board keeps the link where only this person sees it.
import { TASK_LINK_ICON, TASK_LINK_LABEL, taskLink, type TaskLink } from "@mini/sdk/taskLink";
import type { SendResult } from "./core";
import type { MoreRow } from "./MoreMenu";
import { pathSafety } from "./policy";

/** The view a task opens it in: what Board is asked about by (story/host.ts). */
export const TASK_LINK_VIEW = "main";
/** What is handed over: the view params that open it (App.tsx `goTo`) and its name. */
export const toTask = (kind: "file" | "folder", path: string): TaskLink => taskLink(path.slice(path.lastIndexOf("/") + 1), { view: TASK_LINK_VIEW, params: kind === "folder" ? { folder: path } : { path } });

/** The menu row, or none for the workspace itself and for a file whose contents Files keeps closed (keys and other credentials). */
export function toTaskRows(kind: "file" | "folder", path: string, host: { send(req: TaskLink): Promise<SendResult | null>; failed(text: string): void }): MoreRow[] {
  if (!path || pathSafety(path).blocked) return [];
  // Mini itself says when no app takes it or it was not delivered: only a send that broke is said here.
  return [{ key: `to-task-${kind}`, label: TASK_LINK_LABEL, icon: TASK_LINK_ICON, onSelect: () => { void host.send(toTask(kind, path)).catch(() => host.failed("Files could not hand this over. Try again.")); } }];
}
