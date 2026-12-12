// Kin, a closed note on a pulled thread (labs.kin; ROOMS-SPEC 3.8 keeps a link to an entry that is gone, drawn as closed).
// A note has a row in Mini's sidebar only while it is pinned (or among the few recently edited, `sidebarEntries`,
// `recentEntries`), so once it is unpinned, or drops past the fifty Notes lists, a thread that holds it shows it as closed.
// The shell then offers "Open" on it, and on the person's press sends `sidebar.activate {id, kin: true}`, the id only, the
// same command a row's own press sends (ui/shell/src/frame/sidebar/kinReopen.ts `openKinNote`). The id may name no row now,
// so Notes opens it only when it is a note of the current personal workspace that is not in Trash: the same lookup a row's
// press makes (the live notes the person sees here), and never in a team space, whose notes never have rows. A note older
// than the newest Notes lists (the newest 200, pinned first) is then read by its id from Notes' own storage for this
// workspace, the one key a note is kept under (`note:<id>`, read guarded by the workspace as the worker reads a note to
// change it), and opened the same way if it is there and not in Trash (`kinStoredNote`). Opening only selects the note: it
// is not pinned again, it gets no row in Mini's sidebar, and nothing in it is written. Ids only.

import { titleOf, type Note, type NoteView } from "./core";

/** Why a note asked for from a thread was not opened, in Notes' own words. */
export const KIN_OPEN_WORDS = {
  team: "Notes opens a note from a thread only in a personal workspace.",
  trash: "That note is in Trash. Restore it from Trash to open it.",
  // Neither among the notes Notes lists here nor kept under its id in this workspace's storage: deleted for good, or from
  // another workspace. (A note older than the newest it lists is read by its id, `kinStoredNote`, and opens.)
  gone: "Notes can't find that note in this workspace.",
} as const;
export type KinOpenRefusal = keyof typeof KIN_OPEN_WORDS;

/** A Notes note id (`newId`): `n_` and up to 40 lowercase letters or digits. */
export const isNoteId = (v: unknown): v is string => typeof v === "string" && /^n_[a-z0-9]{1,40}$/.test(v);

/**
 * Before any lookup: a thread's note is opened only from a personal workspace (no team room open or opening) and only by a
 * note id. Null when the lookup may go ahead.
 */
export function kinOpenRefusal(a: { id: unknown; personal: boolean }): KinOpenRefusal | null {
  if (!a.personal) return "team";
  return isNoteId(a.id) ? null : "gone";
}

/**
 * A note read by its id from this workspace's storage (`note:<id>`), for a thread's note that is not among the notes Notes
 * lists: the note to open, "trash" when it is in Trash, or null when storage holds no note of that id (nothing there, or a
 * value that is not a note: the wrong id, no text). Reads only what it is given.
 */
export function kinStoredNote(v: unknown, id: string): NoteView | "trash" | null {
  if (!v || typeof v !== "object") return null;
  const n = v as Partial<Note>;
  if (n.id !== id || typeof n.text !== "string" || typeof n.updatedAt !== "number" || typeof n.createdAt !== "number") return null;
  if (n.trashedAt !== undefined) return "trash";
  const note: Note = { ...(v as Note), pinned: n.pinned === true };
  return { ...note, title: titleOf(note.text) };
}
