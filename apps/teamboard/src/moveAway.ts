// The whole board to another workspace (docs/design/move-work.md), from Board's own page: the row in its menu, and the way to a task that
// is not here because its board was moved. Mini's window asks where to and says what goes along; moveSteps.ts does it.
import { MOVE_WORK_LABEL, useCanMoveWork } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Ctx } from "./core";
import { OWN_BOARD, TEAM_BOARD, taskLinkKey } from "./linkedTasks";

export { MOVE_WORK_LABEL };
/** Whether the row is worth showing: there is somewhere to go, and this person may take work out of here. */
export const useCanMoveBoard = (ctx: Ctx): boolean => useCanMoveWork(mini, `${ctx.workspace}|${ctx.project ?? ""}`);

/** Said in place of the window while what is on the page is not all on the board yet: it would stay behind. */
export const MOVE_FIRST = { draft: "Finish or close the open task first, so that it goes along as you mean it.", waiting: "Some changes here still wait for a connection. Try again once they are sent." };
export async function moveBoard(personal: boolean, title: string, held: keyof typeof MOVE_FIRST | null): Promise<void> {
  if (held) { mini.ui.toastError(MOVE_FIRST[held]); return; }
  if (!await mini.places?.move({ key: personal ? OWN_BOARD : TEAM_BOARD, title })) mini.ui.toastError("Mini could not open that now. Try again.");
}

/** True when Mini knew where the task's board went and opened it there. Asked only on the person's own press. */
export async function followMoved(id: string, personal: boolean): Promise<boolean> {
  try { return await mini.places?.follow({ key: taskLinkKey(id, personal), within: personal ? OWN_BOARD : TEAM_BOARD }) === true; } catch { return false; }
}
