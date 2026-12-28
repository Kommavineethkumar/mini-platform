// The project brief screen (handoff Prompt 31): one shared document of sections, a section editor that shows who
// else is editing, and a panel to compare and recover drafts kept when a write could not land. Everything here is
// keyboard-reachable: ↑/↓ choose a section, Enter edits it, Ctrl/⌘+Enter saves, Escape cancels.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, PresenceStack, Spinner, useCollabRoom, formatShortcut } from "@mini/kit";
import { titleList } from "./titleList";
import { briefSession, briefShareProblem, diffLines, draftStore, editorsOf, MAX_HEADING, orderedSections, splitSections, BriefShareRefused, type BriefArrangement, type BriefPublisher, type BriefRoom, type BriefSession, type Draft, type DraftKv, type Section } from "./brief";

export interface BriefPanelProps {
  /** Opens the brief room for the current team scope. The panel closes the room when it goes away. */
  open: () => Promise<BriefRoom>;
  /** Device-local storage for drafts (never sent anywhere). */
  kv: DraftKv;
  /** A personal note the person asked to share as the brief: the panel asks them to confirm before anything is sent. */
  share?: { title: string; text: string; /** Titles of the notes a part of which is shown in this one: their words are in `text` too. */ also?: string[] } | null;
  publishShare?: BriefPublisher;
  onShareDone?: (outcome: "cancelled" | "shared" | "pending" | "unconfirmed") => void;
  onClose?: () => void;
  initialEdit?: BriefEdit;
  onEditChange?(previous: BriefEdit, next: BriefEdit | null): void;
}

export { initializeSharedBrief } from "./brief";

export type BriefEdit = { id: string; base: Section | undefined; heading: string; body: string };
type DeleteReview = { section: Section; seq: number; open: BriefPanelProps["open"]; scopeKey: string };

const OFFLINE = "Offline: edits wait and are sent when you reconnect.", ENDED = "This brief is no longer available here.", UNCONFIRMED = "Sharing is not confirmed yet. Check the project brief before trying again.";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const names = (peers: { name: string }[]) => peers.map((p) => p.name).join(", ");

export function BriefPanel({ open, kv, share, publishShare, onShareDone, onClose, initialEdit, onEditChange }: BriefPanelProps) {
  const [room, setRoom] = useState<BriefRoom | null>(null);
  const [session, setSession] = useState<BriefSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localDraftError, setLocalDraftError] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const retryOpen = useRef<() => void>(() => {});
  const [draftReadFailure, setDraftReadFailure] = useState<{ open: typeof open; kv: typeof kv } | null>(null);
  const retryDraftRead = useRef<() => void>(() => {});
  useLayoutEffect(() => () => { retryDraftRead.current = () => {}; }, [open, kv]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<BriefEdit | null>(null);
  const currentEdit = useRef<BriefEdit | null>(null);
  const composition = useRef(false);
  const [unfinished, setUnfinished] = useState(false);
  const compose = (next: boolean) => { composition.current = next; setUnfinished(next); };
  const writeEdit = (next: BriefEdit | null) => {
    if (!next || next.id !== currentEdit.current?.id) setLocalDraftError(null);
    currentEdit.current = next;
    setEdit(next);
  };
  const restoringEdit = useRef(initialEdit);
  const [busy, setBusy] = useState(false);
  const sharing = useRef(false);
  const adding = useRef(false);
  const savingEdit = useRef(false);
  const closed = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    onClose?.();
  };
  const recovering = useRef(false);
  const [sharePending, setSharePending] = useState(false);
  const [shareRefusal, setShareRefusal] = useState<{ review: BriefPanelProps["share"]; message: string } | null>(null);
  const [deletion, setDeletion] = useState<DeleteReview | null>(null);
  const activeDelete = useRef<DeleteReview | null>(null);
  const deleting = useRef(false);
  const clearDelete = () => { activeDelete.current = null; setDeletion(null); };
  const cancelDelete = () => { if (!deleting.current) clearDelete(); };
  useLayoutEffect(() => () => { activeDelete.current = null; }, [open, kv]);
  const [comparing, showComparison] = useState<{ sectionId: string } | null>(null);
  const activeComparison = useRef<typeof comparing>(null);
  const setComparison = (next: typeof comparing) => {
    activeComparison.current = next;
    showComparison(next);
  };
  useLayoutEffect(() => () => { activeComparison.current = null; }, [open, kv]);
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  /** A Retry goes with its own press: the keyboard waits on the title. */
  const title = useRef<HTMLHeadingElement>(null);
  const moving = useRef(false);
  const lastEditIndex = useRef(0);
  const state = useCollabRoom<Section, BriefArrangement, BriefRoom>(room);

  useEffect(() => {
    clearDelete();
    setComparison(null);
    setSharePending(false);
    setDraftReadFailure(null);
    let r: BriefRoom | null = null, s: BriefSession | null = null, gone = false, off = () => {};
    let opening = false, failed = false;
    const load = async () => {
      if (gone || closed.current || opening) return;
      opening = true;
      failed = false;
      setOpenFailed(false);
      setError(null);
      try {
        const opened = await open();
        if (gone || closed.current) { opened.close(); return; }
        r = opened; const live = briefSession(opened, draftStore(kv, opened.scope.key)); s = live;
        let draftRead = 0, draftFailed = false;
        const read = () => {
          if (gone || closed.current) return;
          const request = ++draftRead;
          draftFailed = false;
          setDraftReadFailure(null);
          void live.drafts().then(d => {
            if (!gone && !closed.current && request === draftRead) setDrafts(d);
          }, () => {
            if (gone || closed.current || request !== draftRead) return;
            draftFailed = true;
            setDraftReadFailure({ open, kv });
          });
        };
        retryDraftRead.current = () => { if (draftFailed && opened.capabilities.canRead) read(); };
        off = s.onDraftsChanged(read); read();
        setRoom(opened); setSession(s);
      } catch (e) {
        if (!gone && !closed.current) { failed = true; setOpenFailed(true); setError(msg(e)); }
      } finally { opening = false; }
    };
    const retry = () => { if (failed) void load(); };
    retryOpen.current = retry;
    void load();
    return () => {
      gone = true;
      if (retryOpen.current === retry) retryOpen.current = () => {};
      off(); s?.close(); r?.close();
    };
  }, [open, kv]);

  // The rendered list follows the room; `state` changes whenever entries, order, presence or access change.
  const sections = useMemo(() => (room ? orderedSections(room) : []), [room, state.entries, state.arrangement]);
  // A deleted shared row is no longer a section, but the keyed editor still belongs to this author.
  const editIndex = edit ? sections.findIndex(s => s.id === edit.id) : -1;
  useLayoutEffect(() => { if (editIndex >= 0) lastEditIndex.current = editIndex; }, [editIndex]);
  const deletedEdit = editIndex < 0 ? edit?.base : undefined;
  const displayedSections = deletedEdit
    ? [...sections.slice(0, lastEditIndex.current), deletedEdit, ...sections.slice(lastEditIndex.current)]
    : sections;
  const readable = () => !!room?.capabilities.canRead && (room.status === "live" || room.status === "offline");
  const roomReadable = readable();
  const accessEnded = state.status === "closed" || state.status === "access-removed";
  const readOnly = !roomReadable || !room?.capabilities.canWrite;
  const others = room ? room.presence().filter((p) => p.id !== room.scope.self?.id) : [];
  void state.peers; // re-rendered by the hook when presence changes
  const announce = (text: string) => setSaid(text);

  const previousReadScope = useRef<{ room: BriefRoom | null; open: typeof open; kv: typeof kv }>();
  const previous = previousReadScope.current;
  const oldList = listRef.current;
  const active = oldList?.ownerDocument.activeElement;
  const oldRow = active?.closest<HTMLElement>(".brief-read[data-section]");
  const removedReadRow = roomReadable && !edit && previous?.room === room && previous.open === open && previous.kv === kv &&
    oldRow && oldList?.contains(oldRow) && !sections.some(s => s.id === oldRow.dataset.section) ? oldRow : null;
  const removedIndex = removedReadRow && oldList
    ? [...oldList.querySelectorAll(".brief-read[data-section]")].indexOf(removedReadRow) : -1;
  useLayoutEffect(() => {
    previousReadScope.current = { room, open, kv };
    const list = listRef.current;
    if (!list || !removedReadRow || removedReadRow.isConnected || removedIndex < 0 || closed.current) return;
    const { activeElement, body } = list.ownerDocument;
    if (activeElement && activeElement !== body && activeElement !== active) return;
    const rows = list.querySelectorAll<HTMLElement>(".brief-read[data-section]");
    rows[Math.min(removedIndex, rows.length - 1)]?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!edit && !sections.some(s => s.id === sel)) {
      setSel(current => sections.some(s => s.id === current) ? current : sections[0]?.id ?? null);
    }
  }, [sections, sel, edit]);

  useEffect(() => {
    const saved = restoringEdit.current;
    if (!saved || !room?.capabilities.canRead || !session || state.status === "loading") return;
    restoringEdit.current = undefined;
    setSel(saved.id);
    writeEdit(saved);
  }, [room, session, state.status]);

  const updateEdit = (patch: Partial<Pick<BriefEdit, "heading" | "body">>) => {
    const previous = currentEdit.current;
    if (closed.current || !previous || busy || savingEdit.current) return;
    const next = { ...previous, ...patch };
    writeEdit(next);
    onEditChange?.(previous, next);
  };

  const startEdit = (s: Section) => {
    if (closed.current || adding.current || activeDelete.current || deleting.current || readOnly || !session || currentEdit.current || busy) return;
    setSel(s.id);
    writeEdit({ id: s.id, base: s, heading: s.heading, body: s.body });
    session.focus(s.id);
  };
  const stopEdit = (focusId?: string, savedFrom?: HTMLElement | null) => {
    const previous = currentEdit.current;
    writeEdit(null);
    if (previous) onEditChange?.(previous, null);
    session?.focus(null);
    const id = focusId ?? sel;
    if (savedFrom === null) return;
    const listAtEdit = listRef.current;
    requestAnimationFrame(() => {
      const list = listRef.current;
      const doc = list?.ownerDocument;
      if (savedFrom && (!doc || list !== listAtEdit || closed.current || currentEdit.current ||
          (doc.activeElement !== savedFrom && doc.activeElement !== doc.body))) return;
      (list?.querySelector<HTMLElement>(`[data-section="${CSS.escape(id ?? "")}"]`)
        ?? list?.querySelector<HTMLElement>("[data-section]"))?.focus();
    });
  };

  async function save() {
    const edit = currentEdit.current;
    if (closed.current || !session || !edit || !readable() || busy || savingEdit.current || composition.current) return;
    savingEdit.current = true;
    if (deletedEdit) setLocalDraftError(null);
    setBusy(true);
    try {
      if (deletedEdit) {
        await session.keepLocal(edit.id, edit);
        announce("Draft kept on this device. Nothing was restored to the brief.");
      } else {
        const r = await session.save(edit.id, edit, edit.base);
        if (r.ok) announce(r.pending ? "Queued for sync." : r.merged ? "Saved. A teammate's edit to other lines was merged in." : "Saved.");
        else if (r.draft.reason === "denied") announce("Not saved: you can no longer edit this brief. Your text is kept as a draft on this device.");
        else if (!r.draft.theirs) announce("The section is gone. Your text is kept as a draft on this device.");
        else announce("Could not confirm the shared edit. Your text is kept on this device; compare it below.");
      }
      const editor = listRef.current?.querySelector(".brief-editor");
      const focused = editor?.ownerDocument.activeElement;
      stopEdit(edit.id, focused instanceof HTMLElement && editor?.contains(focused) ? focused : null);
    } catch (e) {
      if (!deletedEdit) setError(msg(e));
      else if (!closed.current && currentEdit.current === edit) setLocalDraftError(msg(e));
    } finally { savingEdit.current = false; setBusy(false); }
  }

  async function add() {
    if (closed.current || !session || readOnly || currentEdit.current || busy || adding.current) return;
    adding.current = true;
    setBusy(true);
    try {
      const id = await session.add("New section", sel ?? undefined);
      if (closed.current) return;
      adding.current = false;
      setSel(id);
      const s = room?.get(id)?.value;
      if (s) startEdit(s);
    }
    catch (e) { setError(msg(e)); } finally { adding.current = false; setBusy(false); }
  }

  const review = roomReadable && deletion?.open === open && deletion.scopeKey === room?.scope.key ? deletion : null;
  const canDelete = !readOnly && room?.status === "live";

  function reviewDelete(s: Section) {
    if (closed.current || !canDelete || !room || currentEdit.current || activeDelete.current || busy || adding.current || deleting.current) return;
    const entry = room.get(s.id);
    if (!entry || entry.pending) return;
    setError(null);
    const reviewed = { section: { ...entry.value }, seq: entry.seq, open, scopeKey: room.scope.key };
    activeDelete.current = reviewed;
    setDeletion(reviewed);
  }

  async function deleteReviewed() {
    if (closed.current || !session || !review || activeDelete.current !== review || currentEdit.current || !canDelete || busy || deleting.current) return;
    activeDelete.current = null;
    deleting.current = true;
    setBusy(true);
    try {
      if (!await session.remove(review.section.id, review.seq)) {
        setError("The shared section changed. Review the section again before deleting it.");
      } else announce(`Deleted ${review.section.heading || "the section"}.`);
    } catch (e) {
      setError(`Delete not confirmed. Review the section again before retrying. ${msg(e)}`);
    } finally {
      deleting.current = false;
      setDeletion((current) => current === review ? null : current);
      setBusy(false);
    }
  }

  async function recover(draft: Draft, choice: "mine" | "both" | "theirs") {
    if (closed.current || !readable() || !session || busy || recovering.current || !comparing || activeComparison.current !== comparing || comparing.sectionId !== draft.sectionId) return;
    if (choice !== "theirs" && room?.status !== "live") return;
    recovering.current = true;
    setBusy(true);
    try {
      const r = await session.recover(draft.sectionId, choice, draft);
      if (r.ok) { setComparison(null); announce(choice === "theirs" ? "Draft discarded; the shared text is kept." : "Draft recovered into the brief."); }
      else if (choice !== "theirs" && room?.status !== "live") announce("Reconnect to recover this draft into the shared brief.");
      else announce("The brief or your draft changed. Your draft is still kept; compare again.");
    } catch (e) { setError(msg(e)); } finally { recovering.current = false; setBusy(false); }
  }

  const shareProblem = useMemo(() => share ? briefShareProblem(splitSections(share.text)) : null, [share]);
  const activeShare = useRef(share);
  const shareReviewGeneration = useRef(0);
  useLayoutEffect(() => {
    activeShare.current = share;
    return () => { activeShare.current = null; shareReviewGeneration.current++; };
  }, [share, open]);
  const keepPersonal = () => {
    if (!share || activeShare.current !== share || sharing.current) return;
    activeShare.current = null;
    onShareDone?.("cancelled");
  };
  async function confirmShare() {
    if (closed.current || !room || room.status !== "live" || !share || shareProblem || activeShare.current !== share || busy || sharing.current) return;
    const generation = shareReviewGeneration.current;
    const reviewedHere = () => !closed.current && activeShare.current === share && shareReviewGeneration.current === generation;
    sharing.current = true;
    setBusy(true);
    setError(null);
    setSharePending(false);
    setShareRefusal(null);
    announce("");
    try {
      if (!publishShare) throw new BriefShareRefused("First-brief sharing is unavailable. Nothing was shared.");
      const { count, confirmed } = await publishShare(room, share.text);
      if (!reviewedHere()) return;
      if (confirmed) announce(`Shared as the project brief: ${count} section${count === 1 ? "" : "s"}.`);
      else setSharePending(true);
      onShareDone?.(confirmed ? "shared" : "pending");
    } catch (e) {
      if (!reviewedHere()) return;
      if (e instanceof BriefShareRefused) { setShareRefusal({ review: share, message: e.message }); return; }
      setError(`Could not confirm sharing. Check the project brief before trying again. ${msg(e)}`);
      onShareDone?.("unconfirmed");
    }
    finally { sharing.current = false; if (!closed.current) setBusy(false); }
  }

  function onListKey(e: KeyboardEvent) {
    if (closed.current || currentEdit.current || e.isComposing || e.keyCode === 229 || !(e.target instanceof HTMLElement)) return;
    const sectionId = e.target.dataset.section;
    const i = sections.findIndex((s) => s.id === sectionId);
    if (i < 0) return;
    let next = i;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && session && room?.capabilities.canArrange) {
      e.preventDefault();
      if (e.repeat || moving.current || adding.current || deleting.current || activeDelete.current) return;
      const by = e.key === "ArrowUp" ? -1 : 1;
      const section = sections[i];
      moving.current = true;
      announce("Moving section…");
      void session.move(section.id, by).then((result) => {
        if (closed.current) return;
        if (result === "moved") {
          announce(`Moved ${section.heading || "section"} ${by < 0 ? "up" : "down"}.`);
          // A row that is drawn in another place can lose the keyboard on the way.
          requestAnimationFrame(() => { const list = listRef.current, at = list?.ownerDocument.activeElement; if (!at || at === list?.ownerDocument.body) list?.querySelector<HTMLElement>(`[data-section="${CSS.escape(section.id)}"]`)?.focus(); });
        }
        else if (result === "boundary") announce(`Section is already ${by < 0 ? "first" : "last"}.`);
        else announce("Section is no longer in the brief.");
      }, (err) => {
        if (!closed.current) { announce(""); setError(msg(err)); }
      }).finally(() => { moving.current = false; });
      return;
    }
    if (e.key === "ArrowDown") next = Math.min(sections.length - 1, i + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, i - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = sections.length - 1;
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); if (!e.repeat) startEdit(sections[i]); return; }
    else return;
    e.preventDefault();
    setSel(sections[next].id);
    listRef.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(sections[next].id)}"]`)?.focus();
  }

  function onEditorKey(e: KeyboardEvent) {
    if (composition.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && !busy && !savingEdit.current) { e.preventDefault(); if (e.repeat) return; announce("Edit cancelled; nothing was saved."); stopEdit(); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (!e.repeat) void save(); }
  }

  const draft = roomReadable && comparing ? drafts.find((d) => d.sectionId === comparing.sectionId) : undefined;
  const headingNote = useId();
  const headingsDiffer = !!draft?.theirs && draft.heading !== draft.theirs.heading;
  const reviewedDraftRetry = retryDraftRead.current;
  const scopeLabel = room ? (room.scope.label?.project ?? room.scope.label?.workspace ?? "this project") : "";

  return (
    <section class="brief" aria-label="Project brief" data-mini-region="brief">
      <header class="brief-head">
        <h2 ref={title} tabIndex={-1} class="brief-title">Project brief{scopeLabel ? <span class="muted"> · {scopeLabel}</span> : null}</h2>
        <PresenceStack peers={others} />
        {room?.status === "offline" ? <span class="muted">{OFFLINE}</span> : null}
        {onClose ? <Button size="sm" kind="ghost" onClick={close}>Back to notes</Button> : null}
      </header>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {/* What stands above the sections. It is said from here: a line that comes with its words in it is not read out. */}
      <div class="sr-only" role="status" aria-live="polite">{accessEnded ? ENDED : sharePending ? UNCONFIRMED : room?.status === "offline" ? OFFLINE : ""}</div>
      <ErrorNote error={error} />
      {openFailed && <Button size="sm" onClick={() => { title.current?.focus(); retryOpen.current(); }}>Retry opening brief</Button>}
      {roomReadable && draftReadFailure?.open === open && draftReadFailure.kv === kv && <div>
        <p class="brief-note" role="alert">Couldn't read kept drafts on this device.</p>
        <Button size="sm" onClick={() => { title.current?.focus(); if (retryDraftRead.current === reviewedDraftRetry) reviewedDraftRetry(); }}>Retry kept drafts</Button>
      </div>}
      {sharePending && <p class="brief-note">{UNCONFIRMED}</p>}
      {roomReadable && room && readOnly ? <p class="brief-note" role="note">You can read this brief but not edit it ({room.scope.role}).</p> : null}

      {roomReadable && drafts.length ? (
        <section class="brief-drafts" aria-label="Kept drafts">
          <h3>Kept drafts <span class="muted">(only on this device)</span></h3>
          <ul>
            {drafts.map((d) => (
              <li key={d.sectionId}>
                <span>{d.heading || "Untitled section"}: {d.reason === "denied" ? "not saved because your edit access ended" : d.theirs ? "the shared edit could not be confirmed" : "the section was deleted"}</span>
                <Button size="sm" disabled={busy} onClick={() => { if (!recovering.current) setComparison({ sectionId: d.sectionId }); }}>Compare…</Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!room && !error ? <p class="muted" role="status"><Spinner color="currentColor" /> Opening the brief…</p> : null}
      {accessEnded && <p class="brief-note">{ENDED}</p>}
      {room && state.status === "loading" && <p class="muted" role="status"><Spinner color="currentColor" /> Opening the brief…</p>}
      {roomReadable && !displayedSections.length ? (state.status === "offline"
        ? <p class="brief-note" role="status">No sections are available offline. Reconnect to check the brief.</p>
        : <Empty icon="note" title="No brief yet" sub={readOnly ? "Nobody has written one yet." : "Share a personal note as the brief, or add the first section."} />) : null}

      <ul class="brief-sections" ref={listRef} aria-label="Sections" onKeyDown={onListKey}>
        {(roomReadable ? displayedSections : []).map((s) => {
          const editing = editorsOf(others, s.id);
          const mine = edit?.id === s.id;
          return (
            <li key={s.id} class={`brief-section${sel === s.id ? " sel" : ""}`}>
              {mine && edit ? (
                <div class="brief-editor" role="group" aria-label={`Editing ${s.heading || "section"}`} onKeyDown={onEditorKey} onCompositionStart={() => compose(true)} onCompositionEnd={e => {
                  const field = e.target;
                  if (field instanceof HTMLInputElement) updateEdit({ heading: field.value });
                  if (field instanceof HTMLTextAreaElement) updateEdit({ body: field.value });
                  compose(false);
                }}>
                  <label>Heading <input value={edit.heading} maxLength={MAX_HEADING} autoFocus readOnly={busy} onInput={(e) => { updateEdit({ heading: (e.target as HTMLInputElement).value }); }} /></label>
                  <label>Text <textarea rows={6} value={edit.body} readOnly={busy} onInput={(e) => { updateEdit({ body: (e.target as HTMLTextAreaElement).value }); }} /></label>
                  {busy ? <p class="brief-note" role="status">{deletedEdit ? "Keeping your draft on this device…" : "Saving this version…"}</p> : null}
                  {deletedEdit && <ErrorNote error={localDraftError} />}
                  {deletedEdit ? <p class="brief-note" role="status">This section was deleted from the shared brief. You can keep your text as a draft on this device.</p> : null}
                  {!deletedEdit && editing.length ? <p class="brief-note" role="note">{names(editing)} {editing.length === 1 ? "is" : "are"} editing this section too. Edits to the same lines will not overwrite each other: the later one is kept as a draft.</p> : null}
                  <div class="brief-actions">
                    <Button size="sm" kind="primary" disabled={busy || unfinished} onClick={() => void save()} title={formatShortcut("Mod+Enter")}>{deletedEdit ? "Keep local draft" : "Save"}</Button>
                    <Button size="sm" disabled={busy || unfinished} onClick={() => { if (!closed.current && !savingEdit.current && !composition.current) stopEdit(); }} title="Escape">Cancel</Button>
                  </div>
                </div>
              ) : (
                <div class="brief-read" tabIndex={sel === s.id ? 0 : -1} data-section={s.id} aria-current={sel === s.id ? "true" : undefined}
                  aria-label={`${s.heading || "Untitled section"}${editing.length ? `, ${names(editing)} editing` : ""}`}
                  onFocus={() => setSel(s.id)}>
                  <h3>{s.heading || <span class="muted">Untitled section</span>}</h3>
                  {editing.length ? <p class="brief-editing">{names(editing)} {editing.length === 1 ? "is" : "are"} editing</p> : null}
                  <p class="brief-body">{s.body || <span class="muted">No text yet</span>}</p>
                  {!readOnly ? (
                    <div class="brief-actions">
                      <Button size="sm" disabled={!!edit || busy} onClick={() => startEdit(s)} label={`Edit ${s.heading || "section"}`}>Edit</Button>
                      <Button size="sm" kind="ghost" class="brief-del" disabled={!canDelete || !!edit || busy || !!room?.get(s.id)?.pending} onClick={() => reviewDelete(s)} label={`Delete ${s.heading || "section"}`}>Delete</Button>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {room && !readOnly ? <Button size="sm" icon="plus" class={`brief-add${displayedSections.length ? "" : " first"}`} disabled={!!edit || busy} onClick={() => void add()}>Add section</Button> : null}

      {review ? (
        <Dialog alert title="Delete this shared section?" sub={review.section.heading || "Untitled section"}
          onClose={busy ? undefined : cancelDelete}
          footer={<>
            <Button disabled={busy} onClick={cancelDelete}>Cancel</Button>
            <Button kind="danger" disabled={!canDelete || busy} onClick={() => void deleteReviewed()}>Delete section</Button>
          </>}>
          <p>This will remove this version of the section for everyone in the project.</p>
          <p class="brief-body">{review.section.body}</p>
          {!canDelete ? <p role="status">This section can only be deleted while connected and able to edit.</p> : null}
        </Dialog>
      ) : null}

      {draft ? (
        <Dialog title={`Compare: ${draft.heading || "Untitled section"}`} label="Compare draft" onClose={() => { if (!recovering.current) setComparison(null); }} width={640}
          sub={draft.theirs ? "Lines marked “Yours” are only in your draft; lines marked “Shared” are only in the brief." : "This section was deleted from the brief after you started editing."}
          footer={<>
            <Button onClick={() => void recover(draft, "theirs")} disabled={busy}>{draft.theirs ? "Keep theirs" : "Discard my draft"}</Button>
            {!readOnly && draft.theirs ? <Button onClick={() => void recover(draft, "both")} disabled={busy || room?.status !== "live"} describedBy={headingsDiffer ? headingNote : undefined}>{headingsDiffer ? "Keep both texts" : "Keep both"}</Button> : null}
            {!readOnly ? <Button kind="primary" onClick={() => void recover(draft, "mine")} disabled={busy || room?.status !== "live"}>{draft.theirs ? "Keep mine" : "Restore as shared section"}</Button> : null}
          </>}>
          {readOnly ? <p class="brief-note">You cannot write to this brief now, so your draft can only be read or discarded. Copy what you need first.</p> : null}
          {!readOnly && room?.status !== "live" && <p class="brief-note" role="status">Reconnect to recover this draft into the shared brief.</p>}
          {draft.theirs && draft.heading !== draft.theirs.heading && (
            <dl aria-label="Heading differences">
              <dt>Your heading</dt><dd>{draft.heading || "Untitled section"}</dd>
              <dt>Shared heading</dt><dd>{draft.theirs.heading || "Untitled section"}</dd>
            </dl>
          )}
          {!readOnly && headingsDiffer && <p id={headingNote} class="brief-note">Keep both texts combines the two bodies and keeps only the shared heading.</p>}
          <ol class="brief-diff" aria-label="Differences">
            {diffLines(draft.body, draft.theirs?.body ?? "").map((l, i) => (
              <li key={i} class={`d-${l.kind}`}><span class="d-tag">{l.kind === "mine" ? "Yours: " : l.kind === "theirs" ? "Shared: " : ""}</span>{l.text}</li>
            ))}
          </ol>
        </Dialog>
      ) : null}

      {share && room && roomReadable ? (
        <Dialog title="Share this note as the project brief?" label="Share as brief" onClose={keepPersonal} width={480}
          footer={<>
            <Button disabled={sharing.current} onClick={keepPersonal}>Keep it personal</Button>
            <Button kind="primary" disabled={!!shareProblem || busy || room.status !== "live" || readOnly || sections.length > 0} onClick={() => void confirmShare()}>Share with {scopeLabel}</Button>
          </>}>
          <p>“{share.title}” is a personal note: only you can see it. Sharing copies it into the brief, where everyone in {scopeLabel} can read it{readOnly ? "" : " and members can edit it"}. Your personal note stays as it is.</p>
          {!!share.also?.length && <p>The brief also gets the words shown here from {titleList(share.also)}.</p>}
          {shareProblem && <p role="alert">{shareProblem}</p>}
          {shareRefusal?.review === share && <p role="alert">{shareRefusal.message}</p>}
          {sharing.current && <p role="status">Sharing this note. Wait for the result before closing.</p>}
          {!sharing.current && room.status === "offline" && <p role="status">Go online to share the first brief. This note won’t be sent automatically.</p>}
          {sections.length && !sharing.current ? <p class="brief-note" role="note">This project already has a brief, so nothing will be overwritten. Copy what you need into a section instead.</p> : null}
          {readOnly ? <p class="brief-note" role="note">You have view-only access here, so you cannot share into this brief.</p> : null}
        </Dialog>
      ) : null}
    </section>
  );
}
