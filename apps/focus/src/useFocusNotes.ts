// The team room behind "Leave a note" (focusNotes.ts), followed while Focus is open: the notes to and from this person, and what they
// can do with them. When the ones to them may be shown is the page's to decide (App): never while their block runs.
//
// A note is changed on top of exactly the one its writer sees, at once or not at all, so a change never brings back a note that was
// read in the meantime. A note is cleared the same way, so nobody clears words that changed just before they pressed.
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { answerId, asking, cleanNote, newNote, noRoom, NOTES_ALL, NOTES_ROOM, notesFor, notesFrom, notesProblem, outdated, readBy, readId, readValue, sorted, type Note, type NotesValue, type NoteValue, type ReadBy, type Say } from "./focusNotes";
import { newTag, useTeamRoom } from "./useTeamRoom";

/** How often a change is tried again because the note moved on, as when another window of the same person changed it. */
const TRIES = 3;
/** `gone`: its reader has cleared it, or it was taken back in another window. */
export type Changed = "done" | "gone" | "offline" | "failed";
/** `changed`: a note is not what the person read any more, so it is still there. */
export type Cleared = "done" | "changed" | "failed";

export interface FocusNotes {
  /** To this person. */
  got: Note[];
  /** From this person, not cleared yet. */
  left: Note[];
  /** Who has read what this person left, until they clear that. */
  read: ReadBy[];
  /** False for someone who may only look here, and while the notes cannot be reached. */
  mayWrite: boolean;
  /** Why no more can be left now. */
  full: "mine" | "all" | null;
  /** Mini cannot reach the workspace: what was just left waits on this computer. */
  offline: boolean;
  /** Both answer whether it was done. */
  leave: (to: { id: string; name: string }, text: string, /** It can't wait. */ now?: boolean) => Promise<boolean>;
  remove: (ids: string[]) => Promise<boolean>;
  /** Other words for a note of the person's own that nobody has cleared yet. */
  change: (id: string, text: string) => Promise<Changed>;
  /** The person has read these: they go, and whoever wrote one can see that it was read. */
  clear: (notes: Note[]) => Promise<Cleared>;
  /** What came of a note to this person that can't wait. The first answer stands, whichever window gave it. True once it is so. */
  answer: (note: Note, say: Say) => Promise<boolean>;
}

/** Undefined in a personal workspace. */
export function useFocusNotes(team: CollabScope | undefined): FocusNotes | undefined {
  const me = team?.self?.id, name = team?.self?.name ?? "";
  const { room, rs } = useTeamRoom<NotesValue>(NOTES_ROOM, me ? team?.key : undefined, notesProblem);
  const now = Date.now();

  // Each old entry is asked away once while the room is open: a refusal is not tried round and round.
  const tried = useRef(new Set<string>());
  useEffect(() => { tried.current.clear(); }, [room]);
  useEffect(() => {
    if (!room || !me || rs.readOnly || rs.status !== "live") return;
    const old = outdated(rs.entries, me, Date.now()).filter((id) => !tried.current.has(id));
    if (!old.length) return;
    for (const id of old) tried.current.add(id);
    room.batch(old.map((id) => ({ op: "del" as const, id }))).catch(() => {});
  }, [room, me, rs.entries, rs.readOnly, rs.status]);

  if (!team || !me) return undefined;
  const { notes, reads, answers } = sorted(rs.entries);
  /** What was said of these goes with them. */
  const saidOf = (ids: string[]) => ids.map(answerId).filter((id) => room?.get(id)).map((id) => ({ op: "del" as const, id }));
  const remove = async (ids: string[]) => (room ? room.batch([...ids.map((id) => ({ op: "del" as const, id })), ...saidOf(ids)]).then(() => true, () => false) : false);
  return {
    got: notesFor(notes, me, now, answers),
    left: notesFrom(notes, me, now, answers),
    read: readBy(notes, reads, me, now),
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    full: noRoom(notes, me),
    offline: rs.status === "offline",
    leave: async (to, text, cantWait = false) => {
      if (!room) return false;
      const have = sorted(room.entries()), again = cantWait && asking(notesFrom(have.notes, me, Date.now(), have.answers), to.id);
      const note = newNote(me, name, to, text, newTag(), cantWait && !again);
      if (!note || noRoom(have.notes, me)) return false;
      return room.batch([{ op: "set", ...note }]).then(() => true, () => false);
    },
    remove,
    change: async (id, text) => {
      const line = cleanNote(text);
      if (!room || !line) return "failed";
      for (let i = 0; i < TRIES; i++) {
        const at = room.get(id);
        if (!at || at.by !== me || !("text" in at.value)) return "gone";
        const was: NoteValue = at.value;
        // Also when it was written, and only the answer to that was lost.
        if (was.text === line) return "done";
        // One that is still on its way, as while Mini cannot reach the workspace: nobody has it yet, and this goes on top of it.
        if (!at.pending && room.status !== "live") return "offline";
        const value = { ...was, text: line };
        try {
          if (at.pending || !room.writeNow) await room.update(id, value);
          else await room.writeNow({ op: "set", id, value, ifSeq: at.seq }, () => true);
          return "done";
        } catch { if (room.get(id)?.seq === at.seq) return room.status === "live" ? "failed" : "offline"; }
      }
      return room.get(id) ? "failed" : "gone";
    },
    clear: async (read) => {
      if (!room) return "failed";
      const still = () => read.filter((n) => room.get(n.id)), going = still();
      if (!going.length) return "done";
      /** What was said of one goes only once the note itself is gone. */
      const tidy = async () => { const said = saidOf(going.filter((n) => !room.get(n.id)).map((n) => n.id)); if (said.length) await room.batch(said).catch(() => { /* it is about nothing now */ }); };
      // A place where nobody clears these is no reason to keep the notes.
      const say = sorted(room.entries()).reads.length + going.length <= NOTES_ALL ? going : [];
      try {
        await room.batch([
          ...going.map((n) => ({ op: "del" as const, id: n.id, ifSeq: n.seq })),
          ...say.map((n) => ({ op: "set" as const, id: readId(n.id), value: readValue(n, name) })),
        ]);
        await tidy();
        return "done";
      } catch {
        await tidy();
        // Some may be gone. The others were not read, whatever was said of them on the way.
        const kept = still(), wrong = kept.map((n) => readId(n.id)).filter((id) => room.get(id)?.by === me);
        if (wrong.length) void remove(wrong);
        return !kept.length ? "done" : kept.some((n) => room.get(n.id)?.seq !== n.seq) ? "changed" : "failed";
      }
    },
    answer: async (note, say) => {
      const id = answerId(note.id);
      for (let i = 0; room && i < TRIES; i++) {
        if (!room.get(note.id)) return true;
        const at = room.get(id), was = at?.by === me && "answer" in at.value ? at.value.answer : undefined;
        if (was && (say === "seen" || was !== "seen")) return true;
        try {
          await room.batch([{ op: "set", id, value: { answer: say, to: note.with, name }, ...(at?.pending ? {} : { ifSeq: at?.seq ?? 0 }) }]);
          return true;
        } catch { if (room.get(id)?.seq === at?.seq) return false; }
      }
      return false;
    },
  };
}
