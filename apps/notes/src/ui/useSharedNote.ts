// The open note as one of the team's shared items (CONTRACT § 5, "Shared items"): Mini draws who else has it open, its discussion
// and "Hand to a teammate" over Notes. The key is the note's id in the team's room, the same id a Notes link carries.
//
// Named only while the team's own notes are on screen and the note is in their room. A note on this device, one in my personal
// copy, or one the room has not taken yet is nobody else's to open, so then Notes says none.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini, type MiniShared, type SharedItem } from "@mini/sdk";
import { mineId, mineKey } from "@mini/sdk/linked";
import type { NotesRoom } from "../collab";
import { titleOf } from "../core";
import { followMoved } from "../move/away";
import { partOf } from "../notices/notice";
import type { CollabRefs } from "./useCollabSession";
import { collabApi } from "./collabApi";
import type { NoteJump, Ref } from "./types";

/** What Notes says when a teammate's note cannot be opened here. */
export const SHARED_NOTE_WORDS = {
  gone: "That note is no longer in the team's notes.",
  offline: "You are offline and that note is not on this device yet. Try again when you are back online.",
  noTeam: "That note is in a team's notes. Switch to that workspace, then open it again.",
} as const;

/** `mini.shared`, when this Mini has it (a headless test and a mock may not). */
const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

/** The note Mini was told of, and a change to one it has yet to hear of: a note just started is named once the team has it. */
const SOON_MS = 5000;
let shown: string | null = null, soon: { id: string; words: string; at: number } | null = null;
function name(item: SharedItem | null): void {
  shown = item?.key ?? null;
  const api = sharedApi();
  api?.show(item);
  if (shown === null || !soon) return;
  if (soon.id === shown && Date.now() - soon.at < SOON_MS) api?.did?.(soon.words);
  soon = null;
}
/**
 * This person changed the team's note `id` by hand and it is saved: a line in the team's "What changed" list, after their name.
 * Only what was done, never the words of the note. A note that is no shared item is not told of.
 */
export function noteDid(id: string, words: string): void {
  if (id === shown) sharedApi()?.did?.(words);
  else soon = { id, words, at: Date.now() };
}

/** The note to name for `id`, or null. `taken`: the last note the room was seen to hold, so an edit on its way changes nothing. */
export function sharedNoteOf(room: NotesRoom | null, id: string | null, taken: Ref<string | null>): SharedItem | null {
  const row = room && id ? room.get(id) : undefined;
  if (!room || !row || room.status === "closed") return null;
  if (!row.pending) taken.current = row.id;
  // A new note still waiting to be sent: a teammate would not find it.
  else if (taken.current !== row.id) return null;
  return { key: row.id, title: titleOf(row.value.text) };
}

export function useSharedNote(
  { roomRef, teamRoom, scopeRef, copyRef }: Pick<CollabRefs, "roomRef" | "teamRoom" | "scopeRef" | "copyRef">,
  { id, mine, room, own, blocked, ready, connecting, backToTeam, openNote, reach, before, setError, setJump }: {
    /** The open note, if one is open. */
    id: string | null; room: NotesRoom | null; own: boolean;
    /** The open note's text, when it is one kept on this device: nobody else has it, and it can still be linked to other apps' items. */
    mine: string | null;
    /** Something else covers the notes (the project brief). */
    blocked: boolean;
    /** The notes of this scope have been read, or could not be; and their room is on its way (App.tsx `connect`). */
    ready: boolean; connecting: Ref<boolean>;
    backToTeam: () => Promise<void>; openNote: (id: string) => Promise<boolean>; reach: (id: string) => Promise<void>;
    /** Close what covers the notes. */
    before: () => void; setError: (words: string) => void;
    /** Where in the note the link leads: a comment on its text. */
    setJump: (jump: NoteJump) => void;
  },
): void {
  const taken = useRef<string | null>(null);
  // While typing is held for the workspace it belongs to, this view already works in another one: name nothing there.
  const sameScope = !!room && collabApi()?.scope().key === room.scope.key && mini.context?.workspace === room.scope.workspaceId;
  const item = !blocked && !own && sameScope && !copyRef.current && room === teamRoom.current ? sharedNoteOf(room, id, taken) : null;
  const key = item?.key, title = item?.title;
  useEffect(() => { name(key && title ? { key, title } : null); }, [key, title]);

  // What "Linked items" is offered for (developer/linked-items.md): the team's note, or this person's own, of which nobody else hears.
  const linkKey = key ?? (!blocked && id && mine !== null ? mineKey(id) : undefined), linkTitle = title ?? (linkKey ? titleOf(mine ?? "") : undefined);
  useEffect(() => { sharedApi()?.linkable?.(linkKey && linkTitle ? { key: linkKey, title: linkTitle } : null); }, [linkKey, linkTitle]);

  // A teammate's key, kept until this scope's notes are read.
  const wanted = useRef<string | null>(null);
  /** Asked Mini to show the team's notes again: the key waits until they are here. */
  const switching = useRef(false);
  const [, again] = useState(0);
  useEffect(() => sharedApi()?.onOpen((k) => { wanted.current = k; again((n) => n + 1); }), []);
  const open = async (k: string) => {
    before();
    const ownId = mineId(k), team = teamRoom.current;
    // One of this person's own, from an item it is linked to. `openNote` says so when it is gone.
    if (ownId) { if (team) await reach(ownId); await openNote(ownId); return; }
    if (!team || team.status === "closed") {
      const c = collabApi();
      // Notes was left on a personal copy of this very team's notes: the team's are one switch away.
      if (!switching.current && c?.scope().kind === "personal" && c.teamScope?.()) { switching.current = true; wanted.current = k; c.setMode("team"); return; }
      setError(SHARED_NOTE_WORDS.noTeam);
      return;
    }
    // Looked up in the team's room alone: a key a teammate sent never opens a note that is only this person's.
    const inside = team.get(k) ? null : partOf(k), id = inside?.note ?? k;
    if (!team.get(id)) {
      // Moved to another workspace of this person's: Mini opens it there and says so.
      if (await followMoved({ key: id })) return;
      setError(team.status === "offline" ? SHARED_NOTE_WORDS.offline : SHARED_NOTE_WORDS.gone);
      return;
    }
    if (copyRef.current) await backToTeam();
    else await reach(id);
    // Still elsewhere: what is typed there could not be saved, and Notes already says so.
    if (roomRef.current !== team) return;
    if (await openNote(id) && inside) setJump(inside);
  };
  useEffect(() => {
    const k = wanted.current;
    if (k === null || !ready || connecting.current || (switching.current && (scopeRef.current?.kind === "personal" || scopeRef.current?.key !== collabApi()?.scope().key))) return;
    wanted.current = null;
    void open(k).finally(() => { if (wanted.current === null) switching.current = false; });
  });
}
