// A record of a made app and the Board (docs/design/made-app-links.md): "Add to the Board" on a shared record opens the Board with it, or
// the task that was made of it before. Loaded with the press.
import { recordKeyOf, linksOf, linksRoom } from "@mini/types/recordLinks";
import { readTeamRoom } from "./coreRooms";
import { recordAt, recordScope } from "./madeRecords";
import { openTaskItem, type SharedView } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { randomWord } from "./starterValues";
import { appById, openView, toast } from "./store";

const BOARD = STARTER_APPS.task.id;

export async function recordToBoard(view: SharedView): Promise<void> {
  const scope = recordScope(view.scope);
  if (!scope) return;
  if (!appById.peek().get(BOARD)?.enabled) { toast("The Board is not in this workspace. Add it from the Library first."); return; }
  const at = await recordAt(view.appId, view.key).catch(() => null);
  if (!at) { toast("Mini could not read this just now. Try again.", { icon: "warn" }); return; }
  // Without an answer the Board still opens: it says itself when the same thing is on a task already.
  const rows = await readTeamRoom(scope, view.appId, linksRoom(at.table.team)).catch(() => []), task = linksOf((id) => rows.find((e) => e.id === id)?.value, at.on).task;
  if (task && openTaskItem(task.task, task.project && scope.account ? { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, project: task.project } : undefined)) return;
  openView({ appId: BOARD, params: { addWork: { v: 1, id: randomWord(16), from: "made", title: view.title, back: { app: view.appId, key: recordKeyOf(at.on) }, at: Date.now() } } });
}
