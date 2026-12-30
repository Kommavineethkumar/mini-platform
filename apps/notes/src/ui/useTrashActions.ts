// Trash: deleted notes wait here until they are restored or deleted for good (a personal workspace only; a room has none).
// These are the actions on it; the lists themselves (`trash`, `trashError`) and their reads stay with App.tsx's other lists.
import { useCallback, useRef, useState } from "preact/hooks";
import type { Dispatch, StateUpdater } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import type { NotesRoom } from "../collab";
import type { NoteView } from "../core";
import { WS_CHANGED, type NotesRefs, type PurgeChoice, type Ref, type SaveState, type Sel } from "./types";

export function useTrashActions(
  { selRef, workspace, navigation, pending }: NotesRefs,
  { roomRef, connectGen, connecting, trashRequest, lastTrashed, purgeReview, trash, trashError, loadTrash, flush, upsert, setViewScope, setTag, setSel, setDraft, setSave, setSaveErr, setError, setTrash, setTrashError, setConfirmPurge }: {
    roomRef: Ref<NotesRoom | null>; connectGen: Ref<number>; connecting: Ref<boolean>; trashRequest: Ref<number>;
    /** The notes the "Undo" of each delete toast brings back, the last deleted at the end. */
    lastTrashed: Ref<{ id: string; ws: string | undefined }[]>;
    purgeReview: Ref<PurgeChoice | null>; trash: NoteView[] | null; trashError: string | null;
    loadTrash: () => Promise<void>; flush: () => Promise<boolean>; upsert: (n: NoteView) => void;
    setViewScope: (scope: "notes" | "trash") => void; setTag: (tag: string | null) => void; setSel: (sel: Sel) => void;
    setDraft: (text: string) => void; setSave: (s: SaveState) => void; setSaveErr: (e: string | null) => void; setError: (e: string | null) => void;
    setTrash: Dispatch<StateUpdater<NoteView[] | null>>; setTrashError: (e: string | null) => void; setConfirmPurge: (choice: PurgeChoice | null) => void;
  },
) {
  const [purging, setPurging] = useState(false);
  const purgeFlight = useRef(false);
  const restoringTrash = useRef(new Set<string>());
  const openTrash = useCallback(async () => { if (roomRef.current) return; setViewScope("trash"); setTag(null); await loadTrash(); }, [loadTrash]);
  const closeTrash = () => {
    navigation.current++;
    setViewScope("notes");
    if (selRef.current.kind === "trash") { selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); }
  };
  const openTrashed = async (n: NoteView) => {
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return;
    pending.current = null; setSave("idle"); setSaveErr(null); setDraft("");
    const s: Sel = { kind: "trash", id: n.id }; selRef.current = s; setSel(s);
  };
  const restoreNote = async (id: string) => {
    const ws = workspace.current;
    const account = mini.context?.account;
    const generation = connectGen.current;
    const stillPersonal = () => generation === connectGen.current && !connecting.current && !roomRef.current
      && ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account;
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    if (!stillPersonal()) return;
    const key = JSON.stringify([account, ws, id]);
    if (restoringTrash.current.has(key)) return;
    restoringTrash.current.add(key);
    setError(null);
    const nav = navigation.current;
    try {
      const note = await api.restore(id, ws);
      if (!stillPersonal()) return;
      if (note?.id !== id || typeof note.text !== "string") {
        setError("Notes could not confirm this restore. Check Notes and Trash before trying again.");
        return;
      }
      upsert(note);
      trashRequest.current++;
      setTrash((c) => (c ? c.filter((n) => n.id !== id) : c));
      lastTrashed.current = lastTrashed.current.filter((x) => x.id !== id);
      // Restore the list even after navigation, but open the note only if the user is still in the original view.
      const s = selRef.current;
      if (nav === navigation.current && (s.kind === "none" || (s.kind === "trash" && s.id === id))) {
        navigation.current++;
        pending.current = null; setSave("idle"); setSaveErr(null); setDraft(note.text);
        const next: Sel = { kind: "note", id }; selRef.current = next; setSel(next); setViewScope("notes");
      }
      mini.ui.toast("Note restored");
    } catch (e) {
      if (stillPersonal()) setError(explain(e));
    } finally { restoringTrash.current.delete(key); }
  };
  const undoDelete = async () => {
    const last = lastTrashed.current.at(-1);
    if (!last || last.ws !== workspace.current || last.ws !== mini.context?.workspace) return;
    lastTrashed.current = lastTrashed.current.slice(0, -1);
    await restoreNote(last.id);
  };
  const purge = async (target: PurgeChoice) => {
    if (purgeFlight.current || purgeReview.current !== target) return;
    const ws = workspace.current;
    setConfirmPurge(null);
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    if (target.kind === "all") {
      const current = new Map((trash ?? []).map(note => [note.id, note.trashedAt]));
      if (trashError !== null || !target.reviewed.length || current.size !== target.reviewed.length ||
          target.reviewed.some(note => !current.has(note.id) || current.get(note.id) !== note.trashedAt)) {
        setError("Trash changed. Review the updated list before emptying it.");
        return;
      }
    }
    const reviewed = target.kind === "all" ? target.reviewed : [target];
    const gone: string[] = [];
    purgeFlight.current = true;
    setError(null);
    setPurging(true);
    try {
      for (const { id, trashedAt } of reviewed) {
        if (ws !== workspace.current || ws !== mini.context?.workspace) return;
        if (typeof trashedAt !== "number" || !Number.isSafeInteger(trashedAt) || trashedAt < 0) {
          throw new Error("Could not tell when this note was deleted. Open Trash again, then delete it.");
        }
        const deleted = await api.remove(id, ws, true, trashedAt);
        if (deleted !== true) throw new Error("Check Trash before trying again.");
        gone.push(id);
      }
      if (ws === workspace.current && ws === mini.context?.workspace) {
        mini.ui.toast(target.kind === "all"
          ? `${gone.length} ${gone.length === 1 ? "note" : "notes"} deleted permanently`
          : "Note deleted permanently");
      }
    } catch (e) {
      if (ws === workspace.current && ws === mini.context?.workspace) {
        trashRequest.current++;
        setTrashError(`Confirmed ${gone.length} of ${reviewed.length} permanent deletions. ${explain(e)}`);
      }
    }
    finally {
      purgeFlight.current = false;
      setPurging(false);
      if (gone.length && ws === workspace.current && ws === mini.context?.workspace) {
        trashRequest.current++;
        setTrash((c) => (c ? c.filter((n) => !gone.includes(n.id)) : c));
        lastTrashed.current = lastTrashed.current.filter((x) => !gone.includes(x.id));
        const s = selRef.current;
        if (s.kind === "trash" && gone.includes(s.id)) { selRef.current = { kind: "none" }; setSel({ kind: "none" }); }
        // Trash can hold more than its list did: what was behind these comes up now, so that it never reads as empty while it is not.
        if (target.kind === "all" && gone.length === reviewed.length) void loadTrash();
      }
    }
  };
  return { purging, openTrash, closeTrash, openTrashed, restoreNote, undoDelete, purge };
}
