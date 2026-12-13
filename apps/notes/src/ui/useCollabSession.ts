// Collaboration, after the room is open (App.tsx opens it): follow the scope, the room and the people in it; work in a
// personal copy of the team's notes and come back; and who has which note open. Moved out of App.tsx as it was: each hook
// is given the refs and helpers it used there.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Dispatch, StateUpdater } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { CollabRoomState } from "@mini/kit";
import { explain } from "../api";
import { COPY_ROOM, NOTES_ROOM, modeSentence, type NotesArrangement, type NotesRoom } from "../collab";
import { conflictSentence, detect, type Base, type Remote } from "../conflict";
import type { Note, NoteView } from "../core";
import { ROOM_OPTS, collabApi } from "./collabApi";
import type { Announce, NoteConflict, NotesRefs, Ref, SaveState, Sel } from "./types";

/** What App.tsx keeps about the room it opened, as these hooks need it. */
export interface CollabRefs {
  roomRef: Ref<NotesRoom | null>;
  teamRoom: Ref<NotesRoom | null>;
  scopeRef: Ref<CollabScope | null>;
  copyRef: Ref<boolean>;
  connectGen: Ref<number>;
  lastBy: Ref<string | undefined>;
}

/** Follow the scope, the room and the people in it. */
export function useRoomSync(
  { selRef, draftRef, taRef, workspace, conflictRef, pending, saving, timer, listVersion }: NotesRefs,
  { roomRef, teamRoom, scopeRef, copyRef, connectGen, lastBy }: CollabRefs,
  { room, selId, focused, readOnly, connect, load, flush, resetView, announce, unsynced, showConflict, baseFor, rebase, order, setScope, setNoteHidden, setNotes, setSel, setDraft, setSave, setSaveErr }: {
    room: NotesRoom | null; selId: string | null; focused: boolean; readOnly: boolean;
    connect: () => Promise<void>; load: () => Promise<void>; flush: () => Promise<boolean>; resetView: () => void; announce: Announce;
    unsynced: (id: string) => boolean; showConflict: (c: NoteConflict) => void;
    baseFor: (id: string) => Base | undefined; rebase: (id: string, text: string, saved?: string) => void;
    order: <T extends Note>(list: T[]) => T[];
    setScope: (s: CollabScope | null) => void; setNoteHidden: (hidden: boolean) => void; setNotes: Dispatch<StateUpdater<NoteView[] | null>>;
    setSel: (sel: Sel) => void; setDraft: (text: string) => void; setSave: (s: SaveState) => void; setSaveErr: (e: string | null) => void;
  },
) {
  useEffect(() => {
    const c = collabApi();
    if (!c) return;
    return c.onScope((s) => {
      const cur = scopeRef.current;
      // My personal copy stays open while the shell shows this workspace as personal; only the team's access may change under it.
      if (copyRef.current && cur && s.workspaceId === cur.workspaceId && (s.kind === "personal" || s.key === cur.key)) {
        if (s.kind !== "personal") { scopeRef.current = s; setScope(s); }
        return;
      }
      // Same scope: only the access changed, and the room says so itself.
      if (cur && s.key === cur.key) {
        scopeRef.current = s; setScope(s);
        // Back in the scope whose room closed while typing was held: open it again so the held text can be saved.
        if (s.kind !== "personal" && (!teamRoom.current || teamRoom.current.status === "closed")) void connect();
        return;
      }
      // Unsaved typing is being held for the workspace it belongs to (see the context listener).
      if (workspace.current !== mini.context?.workspace && (pending.current !== null || saving.current)) return;
      const go = () => {
        // The scope and the context change together; whichever arrives first, the list follows the new workspace.
        workspace.current = mini.context?.workspace;
        resetView();
        void connect().then(() => { if (scopeRef.current) announce(modeSentence(scopeRef.current)); });
      };
      // Another workspace with nothing unsaved: there is nothing to flush (a save there would be refused anyway).
      if (workspace.current !== mini.context?.workspace) go();
      else void flush().then((ok) => { if (ok) go(); });
    });
  }, [connect]);

  useEffect(() => {
    if (!room) return;
    let wasOffline = room.status === "offline";
    const offs = [
      room.subscribe("change", (e) => {
        if (e.origin === "local") return;
        void load();
        const s = selRef.current;
        const open = s.kind === "note" ? s.id : null;
        if (e.by?.name) lastBy.current = e.by.name;
        if (open && e.removed.includes(open) && unsynced(open)) {
          showConflict({ id: open, mine: draftRef.current, theirs: "", deleted: true, sentence: conflictSentence(lastBy.current, true, false) });
          return;
        }
        if (open && e.removed.includes(open)) {
          pending.current = null; window.clearTimeout(timer.current);
          selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setSave("idle"); setSaveErr(null);
          announce(e.by ? `${e.by.name} deleted the note you had open.` : "The note you had open was deleted.");
          return;
        }
        const mine = open ? e.entries.find((x) => x.id === open) : undefined;
        // What a teammate typed replaces the text only while nothing of mine is waiting to be saved.
        if (mine) {
          const remote: Remote = { seq: mine.seq, text: mine.value.text, ...(mine.pending ? { pending: true } : {}), ...(lastBy.current ? { by: lastBy.current } : {}) };
          if (conflictRef.current?.id === mine.id && !remote.pending) {
            showConflict({ id: mine.id, mine: pending.current ?? draftRef.current, theirs: remote.text, deleted: false,
              sentence: conflictSentence(remote.by, false, wasOffline), theirsSeq: remote.seq });
            return;
          }
          const v = detect({ base: baseFor(mine.id), remote, mine: draftRef.current, unsynced: unsynced(mine.id) });
          if (v.kind === "adopt") { setDraft(v.text); rebase(mine.id, v.text); }
          else if (v.kind === "conflict") showConflict({ id: mine.id, mine: v.mine, theirs: v.theirs, deleted: false, sentence: conflictSentence(v.by, false, wasOffline), theirsSeq: mine.seq });
          else if (!unsynced(mine.id) && !conflictRef.current) rebase(mine.id, mine.value.text);
          return;
        }
        const n = e.entries.length + e.removed.length;
        if (e.by && n) announce(`${e.by.name} changed ${n} ${n === 1 ? "note" : "notes"}.`);
      }),
      // The room refused a write made on an older version (a queued offline edit that reconnect found outdated).
      room.subscribe("conflict", (c) => {
        const theirs = c.theirs.value?.text;
        if (selRef.current.kind !== "note" || selRef.current.id !== c.id || conflictRef.current) return;
        if (theirs === undefined) { if (unsynced(c.id) || draftRef.current === c.mine.text) showConflict({ id: c.id, mine: draftRef.current, theirs: "", deleted: true, sentence: conflictSentence(lastBy.current, true, false) }); return; }
        const v = detect({ base: baseFor(c.id), remote: { seq: c.theirs.seq, text: theirs }, mine: draftRef.current, unsynced: true });
        if (v.kind === "conflict") showConflict({ id: c.id, mine: v.mine, theirs: v.theirs, deleted: false, sentence: conflictSentence(lastBy.current, false, true), theirsSeq: c.theirs.seq });
      }),
      room.subscribe("arrange", () => { listVersion.current++; setNotes((c) => (c ? order(c) : c)); }),
      room.subscribe("access", (e) => {
        if (copyRef.current) return;
        scopeRef.current = room.scope; setScope(room.scope);
        if (e.readOnly) setNoteHidden(false);
        // Assertive only when edit access is lost while the editor has focus (design § 6.3).
        announce(e.readOnly ? "Your access changed to view only." : `Your access changed. You can edit as ${e.role}.`, e.readOnly && !!taRef.current && document.activeElement === taRef.current);
      }),
      room.subscribe("status", (e) => {
        if (e.status === "offline") { wasOffline = true; announce("Offline. Changes will sync when you reconnect."); }
        else if (e.status === "live" && wasOffline) { wasOffline = false; announce("Back online."); }
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room, load]);

  // Which note I have open, and whether I am typing in it, for teammates to see.
  useEffect(() => {
    if (!room || room.status === "closed") return;
    room.setPresence({ selection: selId ? [selId] : [], editing: focused && selId && !readOnly ? selId : null });
  }, [room, selId, focused, readOnly]);

  useEffect(() => () => { connectGen.current++; teamRoom.current?.close(); if (roomRef.current !== teamRoom.current) roomRef.current?.close(); }, []);
}

/** My personal copy of the team's notes, the way back to the team's, and my own sort of the list. */
export function useCopyActions(
  { roomRef, teamRoom, scopeRef, copyRef, connectGen }: CollabRefs,
  { flush, load, connect, resetView, use, sortBy, announce, setPersonalCopy, setError, workspace }: {
    /** The workspace the list is of: a copy that arrives after it changed is closed, not opened. */
    workspace: Ref<string | undefined>;
    flush: () => Promise<boolean>; load: () => Promise<void>; connect: () => Promise<void>; resetView: () => void;
    /** Make `r` the room the list and the saves go through (null: the worker actions). */
    use: (r: NotesRoom | null) => void; sortBy: () => "recent" | "title"; announce: Announce;
    setPersonalCopy: (on: boolean) => void; setError: (e: string | null) => void;
  },
) {
  const [switching, setSwitching] = useState(false);
  /** Work in my personal copy of the team's notes: the one kept from last time, or (`fresh`) a new copy of what the team has now. */
  const openCopy = async (fresh: boolean) => {
    const c = collabApi(), from = teamRoom.current, s = scopeRef.current;
    if (!c || !from || !s || switching) return;
    const gen = connectGen.current, ws = workspace.current, account = mini.context?.account;
    const sameWorkspace = () => connectGen.current === gen && workspace.current === ws &&
      mini.context?.workspace === ws && mini.context?.account === account && teamRoom.current === from;
    setSwitching(true);
    try {
      if (!await flush() || !sameWorkspace() || scopeRef.current?.key !== s.key) return;
      let copy: NotesRoom | null = null;
      if (!fresh) {
        const kept = await c.room<Note, NotesArrangement>(COPY_ROOM, { ...ROOM_OPTS, scope: "personal" });
        if (!sameWorkspace() || scopeRef.current?.key !== s.key) { kept.close(); return; }
        if (kept.origin?.scopeKey === s.key && kept.origin.room === NOTES_ROOM) copy = kept; else kept.close();
      }
      copy ??= await from.fork(COPY_ROOM);
      if (!sameWorkspace() || scopeRef.current?.key !== s.key) { copy.close(); return; }
      copyRef.current = true; setPersonalCopy(true);
      resetView(); use(copy);
      try { c.setMode("personal"); } catch { /* an older shell: the copy still works */ }
      await load();
      if (sameWorkspace()) announce(modeSentence(s, true));
    } catch (e) { if (sameWorkspace()) setError(explain(e)); }
    finally { setSwitching(false); }
  };
  const backToTeam = async () => {
    const c = collabApi(), copy = roomRef.current;
    if (!c || !copy || !copyRef.current || switching) return;
    const generation = connectGen.current, ws = workspace.current, account = mini.context?.account;
    const sameContext = () => workspace.current === ws && mini.context?.workspace === ws && mini.context?.account === account;
    const sameCopy = () => sameContext() && generation === connectGen.current && copyRef.current && roomRef.current === copy;
    if (!sameCopy()) return;
    setSwitching(true);
    try {
      if (!await flush() || !sameCopy()) return;
      copy.close();
      copyRef.current = false; setPersonalCopy(false);
      resetView();
      try { c.setMode("team"); } catch { /* an older shell */ }
      if (!sameContext() || generation !== connectGen.current) return;
      const t = teamRoom.current;
      if (t && t.status !== "closed") use(t);
      const opened = t && t.status !== "closed" ? load() : connect();
      const openedGeneration = connectGen.current;
      await opened;
      if (sameContext() && openedGeneration === connectGen.current && !copyRef.current && scopeRef.current) {
        announce(modeSentence(scopeRef.current));
      }
    } finally { setSwitching(false); }
  };
  /** My own sort of the list: kept in `room.personal`, so it works for every role and is never shared. */
  const toggleSort = async () => {
    const r = roomRef.current;
    if (!r) return;
    const next = sortBy() === "title" ? "recent" : "title";
    try { await r.personal.arrange({ sort: next }); announce(next === "title" ? "Sorted by title, for you only." : "Sorted by most recent, for you only."); } catch (e) { setError(explain(e)); }
  };
  return { openCopy, backToTeam, toggleSort };
}

type Peers = CollabRoomState<Note, NotesArrangement, NotesRoom>["peers"];
/** Per note, the teammate who has it open (`peerByNote`) and the one typing in it (`editingByNote`). Only in the team's notes, not my copy. */
export function usePeersByNote(peers: Peers, team: boolean, personalCopy: boolean) {
  return useMemo(() => {
    const byNote = new Map<string, Peers[number]>();
    const editing = new Map<string, Peers[number]>();
    if (team && !personalCopy) {
      for (const p of peers) {
        if (p.selection) {
          for (const id of p.selection) if (!byNote.has(id)) byNote.set(id, p);
        }
      }
      for (const p of peers) {
        if (p.editing) {
          if (!editing.has(p.editing)) editing.set(p.editing, p);
          // Editing peer takes priority over mere selection, matching the earlier scan order.
          if (editing.get(p.editing) === p) byNote.set(p.editing, p);
        }
      }
    }
    return { peerByNote: byNote, editingByNote: editing };
  }, [team, personalCopy, peers]);
}
