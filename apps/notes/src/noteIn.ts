// One note of a store as it is now. A list holds the newest notes only (core.ts LISTED), so a note that is not in it may well be there:
// before anything is said or done about a note that is gone, it is asked for by its id.
import { api } from "./api";
import type { NotesStore } from "./collab";
import type { NoteView } from "./core";

/** Undefined when the note is gone or in Trash; any other trouble with reading it rejects. */
export async function noteIn(store: NotesStore, id: string, workspace: string | undefined): Promise<NoteView | undefined> {
  if (store !== api) return (await store.list()).find((n) => n.id === id);
  try { return await api.get(id, workspace); } catch (e) {
    const { code, detail } = (e ?? {}) as { code?: unknown; detail?: { reason?: unknown } };
    if (code === "not_found" || (code === "conflict" && detail?.reason === "in_trash")) return undefined;
    throw e;
  }
}
