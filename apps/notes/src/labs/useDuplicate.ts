// Passing paper's Copy (src/duplicate.ts): only on the person's press of Copy in Mini does the shell ask for a duplicate of the
// note open here; only on their second press after Undo does it ask to delete that copy (to Trash, and only while unchanged).
// Only notes on this device: a team note would reach the team, so a Copy there opens the same note.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import type { NoteView } from "../core";
import { makeNotesDuplicate, type DuplicateDeps } from "../duplicate";
import type { NotesRefs } from "../ui/types";

export function useDuplicate(
  { selRef, draftRef, workspace, store, readOnlyRef, conflictRef, listVersion }: NotesRefs,
  { flush, upsert, removeFromList, loadTrash, unlinkTrashed, stillOn }: {
    flush: () => Promise<boolean>; upsert: (n: NoteView) => void;
    /** Take note `id` out of the list shown (it went to Trash). */
    removeFromList: (id: string) => void; loadTrash: () => Promise<void>;
    unlinkTrashed: (ws: string, id: string) => string[] | null; stillOn: (stays: string[], done: string) => string;
  },
) {
  const dupDeps = useRef<DuplicateDeps | null>(null);
  dupDeps.current = {
    refusal: () => (store.current !== api ? "Copies are made only for notes on this device." : readOnlyRef.current ? "This note is view only." : conflictRef.current ? "Choose which version to keep first." : null),
    open: async () => {
      const s = selRef.current;
      if (s.kind !== "note" || !await flush()) return null;
      const now = selRef.current;
      return now.kind === "note" && now.id === s.id ? { id: s.id, text: draftRef.current } : null;
    },
    create: async (text, forkOf) => {
      const ws = workspace.current;
      const r = await store.current.create(text, false, ws, forkOf);
      if (ws === workspace.current) upsert(r.note);
      return { id: r.id };
    },
    read: async (id) => (await store.current.list()).find((n) => n.id === id)?.text ?? null,
    trash: async (id) => {
      const source = store.current, ws = workspace.current, account = mini.context?.account;
      if (await source.remove(id, ws) !== true) return false;
      // The original copy may really have moved, but only the still-current Notes instance should repaint its local list.
      if (source !== store.current || ws !== workspace.current || ws !== mini.context?.workspace || account !== mini.context?.account) return true;
      listVersion.current++;
      removeFromList(id);
      void loadTrash();
      const stays = unlinkTrashed(ws ?? "", id);
      if (stays) mini.ui.toast(stillOn(stays, "Note moved to Trash"));
      return true;
    },
  };
  const dupActs = useMemo(() => makeNotesDuplicate(() => dupDeps.current as DuplicateDeps), []);
  useEffect(() => {
    // Optional: a test double of the SDK may have no `duplicate`.
    const offDup = mini.duplicate?.handle((req) => dupActs.duplicate(req)) ?? (() => {});
    const offDiscard = mini.duplicate?.onDiscard((req) => dupActs.discard(req)) ?? (() => {});
    return () => { offDup(); offDiscard(); };
  }, [dupActs]);
}
