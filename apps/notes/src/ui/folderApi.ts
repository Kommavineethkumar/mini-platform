// Folders, through the same worker actions an agent would call (src/worker.ts, src/folders.ts). Beside `api` (src/api.ts)
// and not in it: only this device's notes have folders, so a shared space's store never takes these calls.
import { mini } from "@mini/sdk";
import type { NoteKind, NotesActions } from "../core";

const notes = () => mini.typed<NotesActions>();

export const folderApi = {
  list: () => notes().call("notes.folders.list.v1", {}).then((r) => r.folders),
  create: (name: string, parent: string | undefined, expectedWorkspace?: string) => notes().call("notes.folders.create.v1", { name, ...(parent ? { parent } : {}), expectedWorkspace }).then((r) => r.folder),
  /** Rename and/or move; `parent: null` moves it to the top. */
  change: (id: string, patch: { name?: string; parent?: string | null }, expectedWorkspace?: string) => notes().call("notes.folders.update.v1", { id, ...patch, expectedWorkspace }).then((r) => r.folder),
  /** Deletes the folder and the folders inside it; their notes move to Trash. */
  remove: (id: string, expectedWorkspace?: string) => notes().call("notes.folders.delete.v1", { id, expectedWorkspace }),
  /** File a note in `folder`, or take it out of its folder with null. The note's text and edit time stay as they were. */
  moveNote: (id: string, folder: string | null, expectedWorkspace?: string) => notes().call("notes.update.v1", { id, folder, expectedWorkspace }).then((r) => r.note),
  /** Search inside one folder and the folders in it: the worker takes its best 100 among those notes only. */
  search: (query: string, folder: string, kind?: NoteKind) => notes().call("notes.search.v1", { query, folder, limit: 100, ...(kind ? { kind } : {}) }).then((r) => r.notes),
};
