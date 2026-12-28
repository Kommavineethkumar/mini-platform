// What a team's notes were before, on screen: the versions History steps through, "Recently deleted", and the undo of a delete.
import { useEffect, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini } from "@mini/sdk";
import { DeletedShared, usePast, type Past } from "@mini/past";
import { scopeName, validNote, type NotesRoom, type NotesStore } from "../collab";
import { titleOf, wordCount, type Note } from "../core";
import { explain } from "../api";
import { clearDeleted } from "../comments/ofDeleted";
import { canKeep, keepingStore, noteVersions, sameNote } from "./model";

const words = (n: number) => `${n} ${n === 1 ? "word" : "words"}`;

export function useNotePast(room: NotesRoom | null, { noteId, asked, announce, setError, reload }: {
  /** The note that is open: what was written in it is kept when it is left. */
  noteId: string | null;
  /** The note a delete is asked about: what is kept is read meanwhile. */
  asked: Note | null | undefined; announce: (text: string) => void; setError: (e: string) => void;
  /** Read the list again: this window's own writes are not told to it. */
  reload: () => unknown;
}) {
  const past = usePast<Note>(room, { valid: validNote, same: sameNote });
  const now = useRef<Past<Note> | null>(null);
  now.current = past;
  /** The note just deleted, while its toast offers Undo. */
  const last = useRef<{ note: Note; room: NotesRoom } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); last.current = null; }, [past]);
  useEffect(() => { if (asked && past) void past.open(); }, [asked?.id, past]);

  useEffect(() => () => void past?.settle(), [noteId, past]);

  /** Put a deleted note back where it is still gone; one that is there again is left as it is. */
  const putBack = async (note: Note, r: NotesRoom) => {
    if (r.get(note.id)) return;
    // No version is named: while the delete still waits here, only the room knows which one it was made on, and "none" would be refused.
    try { await r.update(note.id, note); } catch (e) { if (!(e instanceof CollabConflictError)) throw new Error(explain(e)); }
    reload();
  };
  return {
    /** Null on this device's own notes, in a personal copy, and where Mini can't say who is writing. */
    past,
    keeping: (store: NotesStore, r: NotesRoom): NotesStore => (r.origin ? store : keepingStore(store, r, () => now.current, (note) => { last.current = { note, room: r }; })),
    versions: past && ((id: string, text: string) => noteVersions(past, id, text)),
    /** The words of the delete question can promise a way back. */
    keeps: !!past && !!asked && canKeep(past, asked),
    /** The last delete can be taken back from its toast. */
    canUndo: (id: string) => last.current?.note.id === id,
    /** Note `id` was just deleted: what was said about its words goes too, unless it can be brought back. */
    deleted: (id: string, r: NotesRoom): void => {
      const back = last.current?.note.id === id, p = now.current;
      void clearDeleted(r, back ? null : id, !p ? new Set() : p.state === "ready" ? new Set(p.deleted(() => false).map((g) => g.of)) : null);
    },
    /** Take the last delete back; false when there is none of this room. */
    undo: (r: NotesRoom | null): boolean => {
      const l = last.current;
      last.current = null;
      if (!l || l.room !== r) return false;
      void putBack(l.note, l.room).then(() => { announce(`Brought back: ${titleOf(l.note.text)}`); return now.current?.back(l.note.id); }).catch((e) => setError(explain(e)));
      return true;
    },
    showDeleted: past && room ? () => setOpen(true) : undefined,
    dialog: open && past && room && (
      <DeletedShared past={past} what="notes" place={scopeName(room.scope)} there={(id) => !!room.get(id)}
        describe={(n) => ({ title: titleOf(n.text), line: words(wordCount(n.text)) })}
        onBack={async (g) => { await putBack(g.value, room); void mini.ui.toast("Note brought back"); }} onForgot={(id) => clearDeleted(room, id, null)} onClose={() => setOpen(false)} />
    ),
  };
}
export type NotePast = ReturnType<typeof useNotePast>;
