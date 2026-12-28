// A record of a made app and the Board (docs/design/made-app-links.md): "Add to the Board" on a shared record opens the Board with it, or
// the task that was made of it before. Loaded with the press.
import type { CollabScope, Context } from "@mini/types";
import { joinedFrom } from "@mini/sdk/joinedRecords";
import { linksOf, linksRoom, recordKeyOf } from "@mini/types/recordLinks";
import { readTeamRoom } from "./coreRooms";
import { bareId, teamOfRow } from "./itemDiscussions";
import { readRecord, recordAt, recordScope } from "./madeRecords";
import { openTaskItem, type SharedView } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { randomWord } from "./starterValues";
import { appById, openView, toast } from "./store";

const BOARD = STARTER_APPS.task.id;
/** Where a board is. Said also when that is where the window is: a view of another workspace can stand beside it. */
const placeOf = (scope: CollabScope, project?: string): Context | undefined =>
  (scope.account ? { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(project ? { project } : {}) } : undefined);

export async function recordToBoard(view: SharedView): Promise<void> {
  const scope = recordScope(view.scope);
  if (!scope) return;
  if (!appById.peek().get(BOARD)?.enabled) { toast("The Board is not in this workspace. Add it from the Library first."); return; }
  const at = await recordAt(view.appId, view.key).catch(() => null);
  if (!at) { toast("Mini could not read this just now. Try again.", { icon: "warn" }); return; }
  // Without an answer the Board still opens: it says itself when the same thing is on a task already.
  const [rows, now] = await Promise.all([readTeamRoom(scope, view.appId, linksRoom(at.table.team)).catch(() => null), readRecord(scope, at.table, at.on.id).catch(() => null)]);
  const task = linksOf((id) => rows?.find((e) => e.id === id)?.value, { table: at.on.table, id: now?.id ?? at.on.id }, joinedFrom(now?.value)).task;
  if (task) {
    // The record is everyone's in the workspace, and a project's board is not.
    if (task.project && !teamOfRow({ account: scope.account ?? "", org: scope.orgId ?? "", note: { workspaceId: scope.workspaceId, projectId: task.project } as never })) {
      toast("Its task is on the board of a project you are not in."); return;
    }
    openTaskItem(task.task, placeOf(scope, task.project));
    return;
  }
  if (!view.scope.capabilities.canWrite) { toast(rows ? "This is not on the Board yet." : "Mini could not read this just now. Try again.", { icon: rows ? "info" : "warn" }); return; }
  const context = placeOf(view.scope, view.scope.projectId ? bareId(view.scope.projectId) : undefined);
  openView({ appId: BOARD, ...(context ? { context } : {}), params: { addWork: { v: 1, id: randomWord(16), from: "made", title: view.title, back: { app: view.appId, key: recordKeyOf(at.on) }, at: Date.now() } } });
}
