// The request forms of the Board that is in front, for "Request forms" (frame/MadeFormsDialog.tsx): their names, so that everything a
// person can ask for here is in one list. Filling one in is the Board's own (apps/teamboard/src/RequestForms.tsx).
import { formOfKey, headProblem } from "@mini/types/requestForm";
import { readTeamRoom } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { openShared } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { appById } from "./store";

export interface BoardForm { id: string; name: string; about: string; asks: number }
/** Those that take requests. None without the Board, or while the team cannot be reached. */
export async function boardForms(): Promise<BoardForm[]> {
  const scope = activeTeamScope.peek(), app = STARTER_APPS.task.id;
  if (!scope?.self || !appById.peek().get(app)?.enabled) return [];
  const all = await readTeamRoom(scope, app, "board.forms").catch(() => null);
  return (all ?? []).flatMap((e) => {
    const f = e.value && typeof e.value === "object" ? (e.value as Record<string, unknown>) : null;
    return f && !headProblem(e.id, f) && f.shut !== true ? [{ id: e.id, name: String(f.name), about: typeof f.about === "string" ? f.about : "", asks: (f.asks as unknown[]).length }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export const openBoardForm = (id: string): boolean => !!formOfKey(id) && openShared(STARTER_APPS.task.id, id) !== null;
