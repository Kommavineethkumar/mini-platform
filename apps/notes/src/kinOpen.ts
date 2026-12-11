// Kin, a closed note on a pulled thread (labs.kin; ROOMS-SPEC 3.8 keeps a link to an entry that is gone, drawn as closed).
// A note has a row in Mini's sidebar only while it is pinned (or among the few recently edited, `sidebarEntries`,
// `recentEntries`), so once it is unpinned, or drops past the fifty Notes lists, a thread that holds it shows it as closed.
// The shell then offers "Open" on it, and on the person's press sends `sidebar.activate {id, kin: true}`, the id only, the
// same command a row's own press sends (ui/shell/src/frame/sidebar/kinReopen.ts `openKinNote`). The id may name no row now,
// so Notes opens it only when it is a note of the current personal workspace that is not in Trash: the same lookup a row's
// press makes (the live notes the person sees here), and never in a team space, whose notes never have rows. Opening only
// selects the note: it is not pinned again and nothing in it is written. Ids only.

/** Why a note asked for from a thread was not opened, in Notes' own words. */
export const KIN_OPEN_WORDS = {
  team: "Notes opens a note from a thread only in a personal workspace.",
  trash: "That note is in Trash. Restore it from Trash to open it.",
  // Not among the notes Notes lists here: deleted for good, from another workspace, or older than the newest it lists.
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
