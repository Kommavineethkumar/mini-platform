// A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"). When the person presses Copy to pass this pane to
// another Room or window, the shell asks for a duplicate (`view.duplicate`): Notes makes a new note "Copy of <title>" with the same
// text and answers `{params: {noteId}, title}`, so the Copy pane opens the new note, not the same one.
//
// Undo of that Copy takes the pane away; only the person's second press then asks to delete the copy (`view.duplicate.discard`).
// Notes deletes a note only if it made it here by `view.duplicate` and only while its text is still exactly what it was made with,
// and then only to Trash, like the delete button. Nothing here sends anything, and a duplicate never deletes anything.
//
// Kin: the copy keeps the note it was copied from (`forkOf`, kept as `Note.forkedFrom`): the id of the note open here when the
// person pressed Copy, which Notes reads itself, never from the request. Once the copy is pinned it publishes a `forked` link to
// that note's row, while that note is pinned too (core.ts `forkLinks`); a note in Trash or deleted has no row, so the link goes.
import { titleOf } from "./core";
import type { DiscardAnswer, DuplicateAnswer, DuplicateRequest } from "@mini/sdk";

/** The copy's text: the same text with its first line named "Copy of <title>", keeping a heading or list mark that line had. */
export function copyText(text: string): string {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    // A note with CRLF line ends keeps its "\r" on each line here: `.` does not match it, so read the line without it.
    const line = lines[i] ?? "";
    const cr = line.endsWith("\r") ? "\r" : "";
    const m = /^(\s*(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)?)(.*)$/.exec(cr ? line.slice(0, -1) : line);
    const rest = m?.[2]?.trim() ?? "";
    if (!rest) continue;
    lines[i] = `${m?.[1] ?? ""}Copy of ${rest}${cr}`;
    return lines.join("\n");
  }
  return text.trim() ? `Copy of Untitled\n${text}` : "Copy of Untitled";
}

export interface DuplicateDeps {
  /** Why Notes can't make a copy now (a team note, view only, a conflict, Trash), or null. */
  refusal(): string | null;
  /** The note this view shows, with its latest text (saved first), or null when no note is open. */
  open(): Promise<{ id: string; text: string } | null>;
  /** Make a new note in this workspace, a copy of note `forkOf` (Notes' own id for the note open here); answers its id. */
  create(text: string, forkOf: string): Promise<{ id: string }>;
  /** A note's text now, or null when it is not among the notes (deleted, or in Trash). */
  read(id: string): Promise<string | null>;
  /** Move a note to Trash, true only when Notes confirmed this change. */
  trash(id: string): Promise<boolean>;
}

/** At most this many copies are remembered for a later delete; older ones can still be deleted by hand. */
export const MAX_MADE = 20;

/** `deps` is read on each request, so a view can hand its latest state. */
export function makeNotesDuplicate(depsNow: () => DuplicateDeps) {
  /** Copies this view made by `view.duplicate`: note id -> the text it was made with. */
  const made = new Map<string, string>();
  return {
    made: made as ReadonlyMap<string, string>,
    /** `view.duplicate`: a new note with the open note's text, or null (nothing open, or a copy can't be made here). */
    async duplicate(_req: DuplicateRequest): Promise<DuplicateAnswer | null> {
      const deps = depsNow();
      if (deps.refusal()) return null;
      const open = await deps.open();
      // Opening can wait for the draft to save. A view can lose the ability to copy in that time.
      if (!open || depsNow().refusal()) return null;
      const text = copyText(open.text);
      const { id } = await deps.create(text, open.id);
      made.set(id, text);
      while (made.size > MAX_MADE) made.delete(made.keys().next().value as string);
      return { params: { noteId: id }, title: titleOf(text) };
    },
    /** `view.duplicate.discard`, on the person's second press: the copy to Trash, only if this view made it and it is unchanged. */
    async discard(req: DuplicateRequest): Promise<DiscardAnswer> {
      const deps = depsNow();
      const id = typeof req.params?.noteId === "string" ? req.params.noteId : null;
      const text = id ? made.get(id) : undefined;
      if (!id || text === undefined) return { deleted: false, reason: "Notes did not make that copy here, so it stays." };
      const now = await deps.read(id);
      if (now === null) { made.delete(id); return { deleted: false, reason: "It is no longer among your notes." }; }
      if (now !== text) return { deleted: false, reason: "It was changed after it was made, so it stays." };
      const no = deps.refusal();
      if (no) return { deleted: false, reason: no };
      const deleted = await deps.trash(id).catch(() => false);
      if (deleted !== true) return { deleted: false, reason: "Notes couldn't confirm the move to Trash. Check the copy in Notes." };
      made.delete(id);
      return { deleted: true };
    },
  };
}
