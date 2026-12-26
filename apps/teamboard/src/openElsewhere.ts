// Opening a task that lives on another board: that board comes beside this one, so looking at one task does not move the
// reader away (an older Mini goes there).
import { mini } from "@mini/sdk";
import { bare } from "./core";
import type { Ctx, MyTask } from "./core";

/** False when the row does not say which board it is on. */
export function openElsewhere(ctx: Ctx, t: Pick<MyTask, "id" | "scope">): boolean {
  const workspace = bare(t.scope.workspace.id), project = bare(t.scope.project?.id);
  if (!workspace) { mini.ui.toastError("Mini could not tell which board this task belongs to."); return false; }
  const sameBoard = workspace === bare(ctx.workspace) && project === bare(ctx.project);
  // A task id alone would open the current board, not the task's own.
  mini.ui.openView({
    view: "main", params: { task: t.id },
    ...(!sameBoard ? { context: {
      account: ctx.account, org: bare(ctx.org), workspace: ctx.account ? `${ctx.account}/${workspace}` : workspace,
      ...(project ? { project } : {}),
    }, beside: true } : {}),
  });
  return true;
}
