// The team room behind "Leave a note" (focusNotes.ts), followed while Focus is open: the notes to and from this person, and what they
// can do with them. When the ones to them may be shown is the page's to decide (App): never while their block runs.
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { newNote, noRoom, noteProblem, NOTES_ROOM, notesFor, notesFrom, outdated, type Note, type NoteValue } from "./focusNotes";
import { newTag, useTeamRoom } from "./useTeamRoom";

export interface FocusNotes {
  /** To this person. */
  got: Note[];
  /** From this person, not cleared yet. */
  left: Note[];
  /** False for someone who may only look here, and while the notes cannot be reached. */
  mayWrite: boolean;
  /** Why no more can be left now. */
  full: "mine" | "all" | null;
  /** Mini cannot reach the workspace: what was just left waits on this computer. */
  offline: boolean;
  /** Both answer whether it was done. */
  leave: (to: { id: string; name: string }, text: string) => Promise<boolean>;
  remove: (ids: string[]) => Promise<boolean>;
}

/** Undefined in a personal workspace. */
export function useFocusNotes(team: CollabScope | undefined): FocusNotes | undefined {
  const me = team?.self?.id, name = team?.self?.name ?? "";
  const { room, rs } = useTeamRoom<NoteValue>(NOTES_ROOM, me ? team?.key : undefined, noteProblem);
  const now = Date.now();

  // Each old note is asked away once while the room is open: a refusal is not tried round and round.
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
  return {
    got: notesFor(rs.entries, me, now),
    left: notesFrom(rs.entries, me, now),
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed",
    full: noRoom(rs.entries, me),
    offline: rs.status === "offline",
    leave: async (to, text) => {
      const note = newNote(me, name, to, text, newTag());
      if (!room || !note || noRoom(room.entries(), me)) return false;
      return room.batch([{ op: "set", ...note }]).then(() => true, () => false);
    },
    remove: async (ids) => (room ? room.batch(ids.map((id) => ({ op: "del" as const, id }))).then(() => true, () => false) : false),
  };
}
