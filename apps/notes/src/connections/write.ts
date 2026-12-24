// "How your notes connect" (labs): changing a note's links from outside its editor, through Notes' own save. Always made on
// the note's newest text and refused when a newer one landed meanwhile; the note open in the editor is changed there, as typing is.
import { useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import type { NotesRoom } from "../collab";
import { CHANGED_SINCE, view, type Note, type NoteView } from "../core";
import type { NotesRefs, Ref } from "../ui/types";

/** A text that was changed, as it was before and after: what Undo needs. `why`: nothing was changed, in words. */
export type Changed = { id: string; before: string; after: string } | { id: string; why: string };

export interface Writer {
  /** Give the note `make(its text)`; null from it leaves the note alone. `title` names it in words. */
  change: (id: string, title: string, make: (text: string) => string | null) => Promise<Changed>;
  create: (text: string) => Promise<NoteView | { why: string }>;
  /** A note's newest text, to look before a change; `why` when it can't be read or changed now. */
  read: (id: string, title: string) => Promise<{ text: string } | { why: string }>;
  /** Take back a note made here, while it is as it was made. Answers why not, or null. */
  unmake: (id: string, title: string, text: string) => Promise<string | null>;
}

export function useWriter(
  { selRef, draftRef, taRef, workspace, store, readOnlyRef, conflictRef, deletingRef }: NotesRefs,
  { roomRef, composing, upsert, onInput, flush, leaveNote, dropped }: {
    roomRef: Ref<NotesRoom | null>; composing: () => boolean;
    upsert: (n: NoteView, keepNewer?: boolean) => void; onInput: (text: string) => void; flush: () => Promise<boolean>;
    leaveNote: () => Promise<boolean>;
    /** The note went to Trash (or out of the room): take it off the list. */
    dropped: (id: string) => void;
  },
): Writer {
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const p = queue.current.then(run); queue.current = p.catch(() => undefined); return p; };
  const from = () => {
    const ws = workspace.current, source = store.current, room = roomRef.current;
    return { ws, source, room, here: () => ws === workspace.current && ws === mini.context?.workspace && source === store.current };
  };
  const VIEW_ONLY = "View only: notes can't be changed here.", MOVED = "The workspace changed, so nothing was changed.";

  const newest = async (id: string, name: string, at: ReturnType<typeof from>): Promise<Note | string> => {
    if (at.room) {
      const entry = at.room.get(id);
      if (entry?.pending) return `${name} still has a change on its way to the team. Try again in a moment.`;
      return entry?.value ?? `${name} is not in these notes any more.`;
    }
    try { return await api.get(id, at.ws); }
    catch (e) { return /^No note with id|in Trash/.test(String((e as Error)?.message)) ? `${name} is not in your notes any more.` : explain(e); }
  };

  /** The note is open: through its text box and its own save, so a conflict or a failed save is met there. */
  const inEditor = async (id: string, name: string, make: (text: string) => string | null): Promise<Changed> => {
    if (conflictRef.current || deletingRef.current?.id === id || composing()) return { id, why: `${name} is being changed right now. Try again in a moment.` };
    const before = draftRef.current, after = make(before);
    if (after === null) return { id, why: `${name} has no such link any more.` };
    const ta = taRef.current, at = ta && ([ta.selectionStart, ta.selectionEnd, ta.scrollTop] as const);
    draftRef.current = after;
    onInput(after);
    if (ta && at) setTimeout(() => { if (ta.isConnected && ta.value === after) { ta.setSelectionRange(at[0], at[1]); ta.scrollTop = at[2]; } }, 0);
    return await flush() ? { id, before, after } : { id, why: `${name} could not be saved. The words are still in the note.` };
  };

  const change: Writer["change"] = (id, title, make) => inTurn(async () => {
    const at = from(), name = `“${title}”`;
    if (readOnlyRef.current) return { id, why: VIEW_ONLY };
    if (selRef.current.kind === "note" && selRef.current.id === id) return inEditor(id, name, make);
    for (let attempt = 0; ; attempt++) {
      const cur = await newest(id, name, at);
      if (!at.here()) return { id, why: MOVED };
      if (typeof cur === "string") return { id, why: cur };
      const after = make(cur.text);
      if (after === null) { if (!at.room) upsert(view(cur), true); return { id, why: `${name} is different now, so it was left as it is.` }; }
      try {
        const saved = await at.source.update(id, { text: after }, at.ws, at.room ? undefined : cur.updatedAt);
        if (saved?.id !== id || saved.text !== after) return { id, why: `Notes could not confirm that change. Open ${name} to check it.` };
        if (at.here()) upsert(saved, true);
        return { id, before: cur.text, after };
      } catch (e) {
        // Someone wrote the note between the read and the save: read it again, once.
        const raced = (e as { collabCode?: string })?.collabCode === "collab_conflict" || String((e as Error)?.message).includes(CHANGED_SINCE);
        if (raced && attempt === 0 && at.here()) continue;
        return { id, why: raced ? `${name} is being changed right now. Try again in a moment.` : explain(e) };
      }
    }
  });

  const read: Writer["read"] = (id, title) => inTurn(async () => {
    const at = from();
    if (selRef.current.kind === "note" && selRef.current.id === id) return { text: draftRef.current };
    const cur = await newest(id, `“${title}”`, at);
    return !at.here() ? { why: MOVED } : typeof cur === "string" ? { why: cur } : { text: cur.text };
  });

  const create: Writer["create"] = (text) => inTurn(async () => {
    const at = from();
    if (readOnlyRef.current) return { why: VIEW_ONLY };
    if (!at.here()) return { why: MOVED };
    try {
      const { note } = await at.source.create(text, false, at.ws);
      if (at.here()) upsert(note);
      return note;
    } catch (e) { return { why: explain(e) }; }
  });

  const unmake: Writer["unmake"] = (id, title, text) => inTurn(async () => {
    const at = from(), name = `“${title}”`;
    if (readOnlyRef.current) return VIEW_ONLY;
    if (selRef.current.kind === "note" && selRef.current.id === id && !await leaveNote()) return `${name} is open and could not be saved.`;
    const cur = await newest(id, name, at);
    if (!at.here()) return MOVED;
    if (typeof cur === "string") return cur;
    if (cur.text !== text) return `${name} changed since, so it was kept.`;
    try {
      if (!await at.source.remove(id, at.ws)) return `Notes could not confirm that ${name} was taken away.`;
      if (at.here()) dropped(id);
      return null;
    } catch (e) { return explain(e); }
  });
  return { change, read, create, unmake };
}
