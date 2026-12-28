// Comments on a shared note that is deleted for good go with it (docs/design/note-text-comments.md). They are in a room of their own,
// so whoever deletes the note takes them out there. While the note can still be brought back they stay, and are there again with it.
import type { NotesRoom } from "../collab";
import { collabApi } from "../ui/collabApi";
import * as m from "./model";

/**
 * Takes out the comments on `note` (null: none is gone for good now), and on notes that were deleted so long ago that nobody can bring
 * them back. `kept`: the notes that can be brought back, or null when that is not known. Only with a connection: a deletion that still
 * waits may not hold. It says nothing when it does not get through: the next deletion looks again.
 */
export async function clearDeleted(notes: NotesRoom, note: string | null, kept: ReadonlySet<string> | null): Promise<void> {
  const c = collabApi();
  if (!c || notes.scope.kind === "personal" || notes.origin || notes.status !== "live") return;
  try {
    const room = await c.room<m.Value, unknown>(m.COMMENTS_ROOM, { validate: m.problemWith, presenceMs: 0 });
    room.subscribe("refused", () => {}); room.subscribe("conflict", () => {});
    try {
      if (room.scope.key !== notes.scope.key || room.readOnly) return;
      const known = kept ? (id: string) => !!notes.get(id) || kept.has(id) : () => true;
      const keys = m.ofDeleted(room.entries(), note, known, Date.now());
      for (let i = 0; i < keys.length; i += 40) await room.batch(keys.slice(i, i + 40).map((id) => ({ op: "del" as const, id })));
    } finally { room.close(); }
  } catch { /* the next deletion looks again */ }
}
