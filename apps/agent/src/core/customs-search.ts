// Customs (labs) for a search over many apps (./search-apps.ts): the walls a call of one app passes in the loop, in one place. A
// call that names something kept in another Room is not sent, and what other Rooms keep is taken out of the answer. Counted, never named.
import { isFilesAction, filesCallStop, readFilesRooms, wallFilesOutput, type FilesHere } from "./customs-files";
import { isNotesAction, notesCallStop, readNotesRooms, wallNotesOutput } from "./customs-notes";
import { paneAppsCallStop, wallPaneAppsOutput } from "./customs-pane-apps";
import { paneApp, panesCallStop, readPaneRooms, wallPanesOutput } from "./customs-panes";
import { isStoreAction, readStoresRooms, storesCallStop, wallStoresOutput } from "./customs-stores";
import type { ActionInfo, KvStore } from "./types";

type Kv = Pick<KvStore, "get">;

/** Whether a Room keeps this read from being sent at all. */
export async function searchCallStopped(kv: Kv, a: ActionInfo, input: unknown, here: FilesHere): Promise<boolean> {
  if (isNotesAction(a) && notesCallStop(await readNotesRooms(kv), a.id, input, here.room)) return true;
  if (isFilesAction(a) && (filesCallStop(await readFilesRooms(kv), a.id, input, here) || paneAppsCallStop(await readPaneRooms(kv), a, input, here))) return true;
  if (paneApp(a) && panesCallStop(await readPaneRooms(kv), a, input, here.room)) return true;
  return isStoreAction(a) && !!storesCallStop(await readStoresRooms(kv), a, input, here.room);
}

/** An app's answer without what other Rooms keep, and how many things were taken out. */
export async function wallSearchOutput(kv: Kv, a: ActionInfo, output: unknown, here: FilesHere): Promise<{ output: unknown; kept: number }> {
  let out = output, kept = 0;
  const through = (w: { output: unknown; stops: { count?: number }[] }) => {
    if (!w.stops.length) return;
    out = w.output;
    kept += w.stops.reduce((n, s) => n + (s.count ?? 1), 0);
  };
  if (isNotesAction(a)) through(wallNotesOutput(await readNotesRooms(kv), out, here.room));
  if (isFilesAction(a)) through(wallFilesOutput(await readFilesRooms(kv), out, here));
  if (paneApp(a)) through(wallPanesOutput(await readPaneRooms(kv), a, out, here.room));
  if (isFilesAction(a)) through(wallPaneAppsOutput(await readPaneRooms(kv), a, out, here));
  if (isStoreAction(a)) through(wallStoresOutput(await readStoresRooms(kv), a, out, here.room));
  return { output: out, kept };
}
