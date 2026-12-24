// History: earlier versions of the open note (kept by the worker on save), stepped through with the RewindScrubber.
// A team's notes keep theirs beside the notes (past/): the same panel steps through them, and each says whose it is.
// `useNoteHistory` holds the panel's state and its reads; `HistoryPanel` is the panel under the editor's toolbar.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, EmptyPanel, ErrorNote, RewindScrubber, Spinner, useMakesRoom } from "@mini/kit";
import { api, explain } from "../api";
import { CURRENT_REVISION, revisionTimeline, type NoteView, type RevisionView } from "../core";
import type { NotePast } from "../past/useNotePast";
import type { NotesRefs, SaveState, Sel } from "./types";

/** The button after a restore. Not "Undo": the message comes back by its button's words, and "Undo" there takes back a delete. */
export const UNDO_RESTORE = "Undo restore";

export function useNoteHistory(
  { selRef, workspace, navigation, pending }: NotesRefs,
  { sel, selId, current, draft, save, heldNamed, flush, upsert, batonSaved, setDraft, setSave, setSaveErr, setError, shared }: {
    sel: Sel; selId: string | null; current: NoteView | undefined; draft: string; save: SaveState;
    /** Baton (labs): the texts of the Agent's writes still held, so a version that is one says so. */
    heldNamed: Parameters<typeof revisionTimeline>[2];
    flush: () => Promise<boolean>; upsert: (n: NoteView, keepNewer?: boolean) => void; batonSaved: (id: string, text: string) => void;
    setDraft: (text: string) => void; setSave: (s: SaveState) => void; setSaveErr: (e: string | null) => void; setError: (e: string | null) => void;
    /** A team's note: what is kept of it, and how a version is written over the note as it is now. */
    shared?: { past: NonNullable<NotePast["past"]>; versions: NonNullable<NotePast["versions"]>; place: string; fixed: boolean; write: (text: string) => void };
  },
) {
  const [historyOpen, paintHistoryOpen] = useState(false);
  const historyView = useRef<{ open: boolean }>({ open: false });
  const setHistoryOpen = (open: boolean) => {
    historyView.current = { open };
    paintHistoryOpen(open);
  };
  const historyRequest = useRef(0);
  const [read, setRevisions] = useState<RevisionView[] | null>(null);
  const sharedRef = useRef(shared);
  sharedRef.current = shared;
  const [historyError, setHistoryError] = useState<{ message: string; request: number; id: string; workspace?: string }>();
  const [revSel, paintRevSel] = useState(CURRENT_REVISION);
  const currentRevision = useRef(revSel);
  const setRevSel = (id: string) => { currentRevision.current = id; paintRevSel(id); };
  const [restoring, setRestoring] = useState(false);
  const restoringRevision = useRef(false);
  /** The last restore, as long as it can be taken back: the words it replaced, and when the note was written with the restored ones. */
  const lastRestore = useRef<{ id: string; ws: string | undefined; before: string; at: number }>();
  const loadRevisions = useCallback(async (id: string) => {
    const ws = workspace.current;
    if (ws !== mini.context?.workspace || selRef.current.kind !== "note" || selRef.current.id !== id) return;
    const request = ++historyRequest.current;
    setHistoryError(undefined);
    const currentRequest = () => request === historyRequest.current && ws === workspace.current &&
      ws === mini.context?.workspace && selRef.current.kind === "note" && selRef.current.id === id;
    try {
      const from = sharedRef.current;
      if (from && !await from.past.open()) throw new Error("What is kept of this note could not be read.");
      const list = from ? [] : await api.revisions(id);
      if (!currentRequest()) return;
      if (!Array.isArray(list)) throw new Error("Notes received an incomplete history list.");
      setRevisions(list);
    } catch (e) { if (currentRequest()) setHistoryError({ message: explain(e), request, id, workspace: ws }); }
  }, []);
  useEffect(() => {
    setHistoryOpen(false); setRevisions(null); setHistoryError(undefined); setRevSel(CURRENT_REVISION);
    return () => { historyRequest.current++; };
  }, [selId, sel.kind]);
  // a save while the panel is open may have set a version aside: show it
  useEffect(() => { if (historyOpen && save === "saved" && selId) void loadRevisions(selId); }, [save, historyOpen, selId]);
  // A team's versions are read from their room each time: a teammate may leave one while History is open.
  const team = shared && selId && historyOpen && read ? shared.versions(selId, draft) : undefined;
  const revisions = team ? team.revisions : read;
  const toggleHistory = async () => {
    const request = ++historyRequest.current;
    if (historyView.current.open) { setHistoryOpen(false); setRevSel(CURRENT_REVISION); return; }
    if (!selId) return;
    const ws = workspace.current;
    setHistoryOpen(true); setRevSel(CURRENT_REVISION);
    if (!await flush() || request !== historyRequest.current || ws !== workspace.current) return;
    await loadRevisions(selId);
  };
  const restoreRevision = async (revisionId: string) => {
    const view = historyView.current;
    const currentOffer = () => historyView.current === view && view.open && currentRevision.current === revisionId;
    const reviewed = revisions?.find(r => r.id === revisionId);
    if (!current || !reviewed || revisionId === CURRENT_REVISION || restoringRevision.current || !currentOffer()) return;
    const ws = workspace.current;
    const nav = navigation.current;
    const id = current.id;
    const sameWorkspace = () => ws === workspace.current && ws === mini.context?.workspace;
    const sameNote = () => sameWorkspace() && nav === navigation.current && selRef.current.kind === "note" && selRef.current.id === id;
    restoringRevision.current = true;
    setRestoring(true);
    setError(null);
    try {
      // unsaved typing is saved first, so it becomes a version that can be brought back too
      if (!sameNote() || !await flush() || !sameNote() || !currentOffer()) return;
      const at = sharedRef.current;
      if (at) {
        if (at.fixed) return;
        // Written like typing: it is merged with what a teammate types meanwhile, Undo takes it out, and the text it replaces is a version of its own.
        await at.past.mark(id);
        if (!sameNote() || !currentOffer()) return;
        setRevSel(CURRENT_REVISION);
        at.write(reviewed.text);
        if (await flush() && sameNote()) mini.ui.toast("Earlier version restored");
        return;
      }
      const note = await api.restoreRevision(id, revisionId, ws);
      if (!sameWorkspace()) return;
      if (note?.id !== id || note.text !== reviewed.text) {
        throw new Error("Notes could not confirm this restore. Check the note before trying again.");
      }
      lastRestore.current = draft === note.text ? undefined : { id, ws, before: draft, at: note.updatedAt };
      upsert(note, true); // a more recent save may have finished while the restore reply was pending
      if (!sameNote()) return;
      batonSaved(id, note.text);
      if (pending.current === null) {
        setDraft(note.text); setSave("saved"); setSaveErr(null);
      }
      if (currentOffer()) setRevSel(CURRENT_REVISION);
      await loadRevisions(id);
      if (sameNote()) mini.ui.toast("Earlier version restored", lastRestore.current && UNDO_RESTORE);
    } catch (e) { if (sameNote()) setError(explain(e)); }
    finally { restoringRevision.current = false; setRestoring(false); }
  };
  /** The words a restore replaced are a version of their own, so they are brought back like one. A note changed since is left alone. */
  const undoRestore = async () => {
    const last = lastRestore.current;
    if (!last || restoringRevision.current || last.ws !== workspace.current || last.ws !== mini.context?.workspace) return;
    lastRestore.current = undefined;
    const open = () => last.ws === workspace.current && selRef.current.kind === "note" && selRef.current.id === last.id;
    restoringRevision.current = true;
    setRestoring(true);
    setError(null);
    try {
      if (open() && !await flush()) return;
      const kept = (await api.revisions(last.id)).find((r) => r.text === last.before);
      if (!kept) throw new Error("The words from before are no longer kept.");
      const note = await api.restoreRevision(last.id, kept.id, last.ws, last.at);
      if (last.ws !== workspace.current || last.ws !== mini.context?.workspace) return;
      upsert(note, true);
      if (!open()) return;
      batonSaved(last.id, note.text);
      if (pending.current === null) { setDraft(note.text); setSave("saved"); setSaveErr(null); }
      if (historyView.current.open) { setRevSel(CURRENT_REVISION); await loadRevisions(last.id); }
      mini.ui.toast("Your version is back");
    } catch (e) { if (last.ws === workspace.current) setError(explain(e)); }
    finally { restoringRevision.current = false; setRestoring(false); }
  };
  // Worked out only while History is open: the list is not drawn otherwise.
  const timeline = useMemo(
    () => (historyOpen ? revisionTimeline(revisions ?? [], { text: draft, updatedAt: current?.updatedAt ?? Date.now(), who: team?.by }, heldNamed) : []),
    [historyOpen, team ? team.revisions.map((r) => r.id).join() + (team.by ?? "") : revisions, draft, current?.updatedAt, heldNamed],
  );
  const previewing = historyOpen ? revisions?.find((r) => r.id === revSel) : undefined;
  return { shared, noteId: selId, historyOpen, historyView, historyRequest, revisions, historyError, waitingForSave: save === "error" && revisions === null, revSel: previewing ? revSel : CURRENT_REVISION, setRevSel, restoring, loadRevisions, toggleHistory, restoreRevision, undoRestore, timeline, previewing };
}
export type NoteHistory = ReturnType<typeof useNoteHistory>;

export function HistoryPanel({ history: { shared, noteId, historyOpen, historyView, historyRequest, revisions, historyError, waitingForSave, revSel, setRevSel, restoring, loadRevisions, restoreRevision, timeline }, workspace }: { history: NoteHistory; workspace: NotesRefs["workspace"] }) {
  // The panel makes its own room above the text, and another size of it when the versions are read.
  const room = useRef<HTMLDivElement>(null);
  const holds = !historyOpen ? "" : historyError ? "error" : waitingForSave ? "unsaved" : revisions === null ? "loading" : revisions.length === 0 ? "none" : "versions";
  useMakesRoom(room, holds);
  return (
    <div ref={room} class="history-room">{historyOpen &&
    <section class="history" id="note-history" tabIndex={-1} aria-label="Note history" data-mini-region="editor/history" data-mini-region-label="Note history">
      {historyError ? <EmptyPanel size="compact" kind="error" title="Could not read earlier versions" body={historyError.message}
        actions={<Button size="sm" kind="primary" icon="refresh" onClick={event => {
          const { request, id, workspace: ws } = historyError;
          if (!historyView.current.open || request !== historyRequest.current || ws !== workspace.current ||
              ws !== mini.context?.workspace) return;
          // Retry is replaced by the loading state. Keep an owned keyboard activation in this History.
          const from = event.currentTarget;
          if (event.detail === 0 && from instanceof HTMLButtonElement && from.isConnected && from.ownerDocument.hasFocus() &&
              from.ownerDocument.activeElement === from) from.closest<HTMLElement>("#note-history")?.focus({ preventScroll: true });
          void loadRevisions(id);
        }}>Retry history</Button>} />
        : waitingForSave ? <EmptyPanel size="compact" kind="error" title="Save your edits to see earlier versions"
          body="Your unsaved edits are still open. Resolve the save error to load history." />
        : revisions === null ? <div class="history-load" role="status"><Spinner color="currentColor" /> Loading earlier versions…</div>
        : revisions.length === 0 ? <EmptyPanel size="compact" icon="history" title="No earlier versions yet." body={shared ? `Notes keeps one each time someone in ${shared.place} comes back and changes this note.` : "Notes keeps one each time you come back and change this note, up to 10."} />
        : <RewindScrubber items={timeline} value={revSel} onChange={setRevSel} onRestore={shared?.fixed ? undefined : (id) => void restoreRevision(id)} label="Note versions" restoreLabel={restoring ? "Restoring…" : "Restore"} />}
      {shared && noteId && !historyError && !!revisions?.length && <SharedFoot shared={shared} noteId={noteId} count={revisions.length} />}
    </section>}</div>
  );
}

/** Who else sees the versions, and how to be rid of them: something written by mistake stays in them after it is out of the note. */
function SharedFoot({ shared, noteId, count }: { shared: NonNullable<NoteHistory["shared"]>; noteId: string; count: number }) {
  const [ask, setAsk] = useState(false), [error, setError] = useState("");
  const clear = async () => {
    try { await shared.past.forget(noteId); setAsk(false); } catch (e) { setError(explain(e)); }
  };
  return (
    <div class="history-note">
      <span>Everyone in {shared.place} can see these.</span>
      {shared.past.canWrite && <Button size="sm" kind="ghost" onClick={() => { setError(""); setAsk(true); }}>Clear versions</Button>}
      {ask && <Dialog title="Clear the earlier versions?" sub={count === 1 ? "1 version" : `${count} versions`} width={380} onClose={() => setAsk(false)}
        footer={<><Button onClick={() => setAsk(false)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void clear()}>Clear versions</Button></>}>
        <span class="muted">They are removed for everyone in {shared.place} and cannot be recovered. The note stays as it is now.</span>
        <ErrorNote error={error} />
      </Dialog>}
    </div>
  );
}
