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
// is not pinned again and nothing in it is written; like any open note it has a row while it is open (openRow.ts). Ids only.

import { view, type Note, type NoteView } from "./core";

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
  return view(note);
}

// Kin, round two hundred and eighty-two: the shell's quiet "still there?" question, asked as Mini's command palette opens and
// about to offer "Open … in Notes" for the closed notes related to what is in front (ui/shell/src/frame/sidebar/kinReopen.ts
// `askKinThereAtOpen`), never by Notes itself and never a button (no row lists it). It mirrors the Browser's `kin:kept`
// question: `sidebar.action {id, action: "kin:there", ids: [note ids]}`, ids in and ids out, answered `{done: true, there: [ids]}`
// (round two hundred and eighty-eight: with `trash: [ids]`, those of the rest that are in Trash) with the asked notes a press of
// Open would still find (the same lookup `sidebar.activate {kin: true}` makes: the live notes
// of this personal workspace, or a note older than the newest listed read by its id from this workspace's storage, and not in
// Trash). It reads only: nothing is opened, written, pinned or published. A question it cannot answer truthfully (a team
// space, a read that failed, the workspace changed meanwhile) is refused with `conflict`, not `not_found`, so the shell does
// not take it for "no handler here" and ask another frame (round two hundred and fifty-eight); the shell then changes nothing.

/** The action id of the question. */
export const KIN_THERE_ACTION = "kin:there";
/** The most note ids one question looks at (the shell asks about no more: kinReopen.ts `KIN_THERE_MAX`). */
export const KIN_THERE_MAX = 40;
/** Why a question was not answered, in Notes' words (the shell does not show them; they are for logs and tests). */
export const KIN_THERE_WORDS = {
  team: "Notes checks a thread's notes only in a personal workspace.",
  failed: "Notes could not check those notes just now.",
} as const;

/** A refused question. The SDK reads `code` and `message` from any thrown object (sdk/js/src/errors.ts `toMiniError`). */
export class KinThereRefusal extends Error {
  readonly code = "conflict" as const;
  readonly detail: { reason: keyof typeof KIN_THERE_WORDS };
  constructor(reason: keyof typeof KIN_THERE_WORDS) {
    super(KIN_THERE_WORDS[reason]);
    this.name = "KinThereRefusal";
    this.detail = { reason };
  }
}

/** The note ids a question asks about: only note ids, each once, at most `KIN_THERE_MAX`, in the order asked. */
export function kinThereAsked(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(isNoteId))].slice(0, KIN_THERE_MAX);
}

/** What answering reads: the live notes Notes lists here, one note by its id from this workspace's storage, and whether the answer still holds. */
export interface KinThereReads {
  live: () => Promise<readonly { id: string }[]>;
  stored: (id: string) => Promise<unknown>;
  current: () => boolean;
}

/**
 * Answer the question: of the asked note ids, the ones a press of Open would still find, in the order asked. A note among the
 * live notes is there; one that is not is read by its id from storage (at once, at most `KIN_THERE_MAX`) and is there only
 * when it is a note that is not in Trash (`kinStoredNote`). Throws `KinThereRefusal` when a read fails or the workspace
 * changed while reading, since then "not there" would not be true. Reads only.
 */
export async function kinThere(ids: unknown, read: KinThereReads): Promise<string[]> {
  return (await kinThereAnswer(ids, read)).there;
}

/**
 * Kin, round two hundred and eighty-eight: the same answer, with which of the asked notes that are not there are in Trash
 * (`trash`, in the order asked), so the shell can say "Old plan is in Trash in Notes" rather than only that Notes can't find
 * it. A note that is neither there nor in Trash was deleted for good (or never was one). Ids only, as `there`; reads only.
 */
export async function kinThereAnswer(ids: unknown, read: KinThereReads): Promise<{ there: string[]; trash: string[] }> {
  const asked = kinThereAsked(ids);
  if (!asked.length) return { there: [], trash: [] };
  let live: readonly { id: string }[];
  try { live = await read.live(); } catch { throw new KinThereRefusal("failed"); }
  if (!read.current() || !Array.isArray(live)) throw new KinThereRefusal("failed");
  const listed = new Set(live.map((n) => n?.id));
  const rest = asked.filter((id) => !listed.has(id));
  let stored: (readonly [string, NoteView | "trash" | null])[];
  try {
    stored = await Promise.all(rest.map(async (id) => [id, kinStoredNote(await read.stored(id), id)] as const));
  }
  catch { throw new KinThereRefusal("failed"); }
  if (!read.current()) throw new KinThereRefusal("failed");
  const there = new Set([...asked.filter((id) => listed.has(id)), ...stored.filter(([, found]) => found !== null && found !== "trash").map(([id]) => id)]);
  const trash = new Set(stored.filter(([, found]) => found === "trash").map(([id]) => id));
  return { there: asked.filter((id) => there.has(id)), trash: asked.filter((id) => trash.has(id)) };
}
