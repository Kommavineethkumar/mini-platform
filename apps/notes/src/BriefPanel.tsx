// The project brief screen (handoff Prompt 31): one shared document of sections, a section editor that shows who
// else is editing, and a panel to compare and recover drafts kept when a write could not land. Everything here is
// keyboard-reachable: ↑/↓ choose a section, Enter edits it, Ctrl/⌘+Enter saves, Escape cancels.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, PresenceStack, Spinner, useCollabRoom } from "@mini/kit";
import { briefSession, diffLines, draftStore, editorsOf, MAX_HEADING, orderedSections, shareAsBrief, type BriefArrangement, type BriefRoom, type BriefSession, type Draft, type DraftKv, type Section } from "./brief";

export interface BriefPanelProps {
  /** Opens the brief room for the current team scope. The panel closes the room when it goes away. */
  open: () => Promise<BriefRoom>;
  /** Device-local storage for drafts (never sent anywhere). */
  kv: DraftKv;
  /** A personal note the person asked to share as the brief: the panel asks them to confirm before anything is sent. */
  share?: { title: string; text: string } | null;
  onShareDone?: (shared: boolean) => void;
  onClose?: () => void;
}

type Editing = { id: string; base: Section | undefined; heading: string; body: string };

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const names = (peers: { name: string }[]) => peers.map((p) => p.name).join(", ");

export function BriefPanel({ open, kv, share, onShareDone, onClose }: BriefPanelProps) {
  const [room, setRoom] = useState<BriefRoom | null>(null);
  const [session, setSession] = useState<BriefSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [comparing, setComparing] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const state = useCollabRoom<Section, BriefArrangement, BriefRoom>(room);

  useEffect(() => {
    let r: BriefRoom | null = null, s: BriefSession | null = null, gone = false, off = () => {};
    open().then((opened) => {
      if (gone) { opened.close(); return; }
      r = opened; s = briefSession(opened, draftStore(kv, opened.scope.key));
      const read = () => { void s!.drafts().then((d) => { if (!gone) setDrafts(d); }); };
      off = s.onDraftsChanged(read); read();
      setRoom(opened); setSession(s);
    }, (e) => { if (!gone) setError(msg(e)); });
    return () => { gone = true; off(); s?.close(); r?.close(); };
  }, [open, kv]);

  // The rendered list follows the room; `state` changes whenever entries, order, presence or access change.
  const sections = useMemo(() => (room ? orderedSections(room) : []), [room, state.entries, state.arrangement]);
  const readOnly = !room || !room.capabilities.canWrite;
  const others = room ? room.presence().filter((p) => p.id !== room.scope.self?.id) : [];
  void state.peers; // re-rendered by the hook when presence changes
  const announce = (text: string) => setSaid(text);

  useEffect(() => { if (sel === null && sections.length) setSel(sections[0].id); }, [sections, sel]);

  const startEdit = (s: Section) => {
    if (readOnly || !session) return;
    setEdit({ id: s.id, base: s, heading: s.heading, body: s.body });
    session.focus(s.id);
  };
  const stopEdit = (focusId?: string) => {
    setEdit(null); session?.focus(null);
    const id = focusId ?? sel;
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(id ?? "")}"]`)?.focus());
  };

  async function save() {
    if (!session || !edit) return;
    setBusy(true);
    try {
      const r = await session.save(edit.id, { heading: edit.heading, body: edit.body }, edit.base);
      if (r.ok) { announce(r.merged ? "Saved. A teammate's edit to other lines was merged in." : "Saved."); stopEdit(edit.id); }
      else { announce(r.draft.reason === "denied" ? "Not saved: you can no longer edit this brief. Your text is kept as a draft on this device." : "Not saved: someone changed the same lines. Your text is kept as a draft; compare it below."); stopEdit(edit.id); }
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }

  async function add() {
    if (!session) return;
    try { const id = await session.add("New section", sel ?? undefined); setSel(id); const s = room?.get(id)?.value; if (s) startEdit(s); }
    catch (e) { setError(msg(e)); }
  }

  async function recover(id: string, choice: "mine" | "both" | "theirs") {
    if (!session) return;
    setBusy(true);
    try {
      const r = await session.recover(id, choice);
      if (r.ok) { setComparing(null); announce(choice === "theirs" ? "Draft discarded; the shared text is kept." : "Draft recovered into the brief."); }
      else announce("The shared text changed again. Your draft is still kept; compare again.");
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }

  async function confirmShare() {
    if (!room || !share) return;
    setBusy(true);
    try { const n = await shareAsBrief(room, share.text); announce(`Shared as the project brief: ${n} section${n === 1 ? "" : "s"}.`); onShareDone?.(true); }
    catch (e) { setError(msg(e)); onShareDone?.(false); } finally { setBusy(false); }
  }

  function onListKey(e: KeyboardEvent) {
    if (edit || !sections.length) return;
    const i = Math.max(0, sections.findIndex((s) => s.id === sel));
    let next = i;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && session && room?.capabilities.canArrange) {
      e.preventDefault();
      const by = e.key === "ArrowUp" ? -1 : 1;
      void session.move(sections[i].id, by).then(() => announce(`Moved ${sections[i].heading || "section"} ${by < 0 ? "up" : "down"}.`), (err) => setError(msg(err)));
      return;
    }
    if (e.key === "ArrowDown") next = Math.min(sections.length - 1, i + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, i - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = sections.length - 1;
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); startEdit(sections[i]); return; }
    else return;
    e.preventDefault();
    setSel(sections[next].id);
    listRef.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(sections[next].id)}"]`)?.focus();
  }

  function onEditorKey(e: KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); announce("Edit cancelled; nothing was saved."); stopEdit(); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); }
  }

  const draft = comparing ? drafts.find((d) => d.sectionId === comparing) : undefined;
  const scopeLabel = room ? (room.scope.label?.project ?? room.scope.label?.workspace ?? "this project") : "";

  return (
    <section class="brief" aria-label="Project brief" data-mini-region="brief">
      <header class="brief-head">
        <h2 class="brief-title">Project brief{scopeLabel ? <span class="muted"> · {scopeLabel}</span> : null}</h2>
        <PresenceStack peers={others} />
        {room?.status === "offline" ? <span class="muted" role="status">Offline: edits wait and are sent when you reconnect.</span> : null}
        {onClose ? <Button size="sm" kind="ghost" onClick={onClose}>Back to notes</Button> : null}
      </header>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      <ErrorNote error={error} />
      {room && readOnly ? <p class="brief-note" role="note">You can read this brief but not edit it ({room.scope.role}).</p> : null}

      {drafts.length ? (
        <section class="brief-drafts" aria-label="Kept drafts">
          <h3>Kept drafts <span class="muted">(only on this device)</span></h3>
          <ul>
            {drafts.map((d) => (
              <li key={d.sectionId}>
                <span>{d.heading || "Untitled section"}: {d.reason === "denied" ? "not saved because your edit access ended" : d.theirs ? `${d.theirs.by === room?.scope.self?.id ? "you" : "someone"} changed the same lines` : "the section was deleted"}</span>
                <Button size="sm" onClick={() => setComparing(d.sectionId)}>Compare…</Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!room && !error ? <p class="muted" role="status"><Spinner /> Opening the brief…</p> : null}
      {room && !sections.length ? <Empty icon="note" title="No brief yet" sub={readOnly ? "Nobody has written one yet." : "Share a personal note as the brief, or add the first section."} /> : null}

      <ul class="brief-sections" ref={listRef} aria-label="Sections" onKeyDown={onListKey}>
        {sections.map((s) => {
          const editing = editorsOf(others, s.id);
          const mine = edit?.id === s.id;
          return (
            <li key={s.id} class={`brief-section${sel === s.id ? " sel" : ""}`}>
              {mine && edit ? (
                <div class="brief-editor" role="group" aria-label={`Editing ${s.heading || "section"}`} onKeyDown={onEditorKey}>
                  <label>Heading <input value={edit.heading} maxLength={MAX_HEADING} autoFocus onInput={(e) => setEdit({ ...edit, heading: (e.target as HTMLInputElement).value })} /></label>
                  <label>Text <textarea rows={6} value={edit.body} onInput={(e) => setEdit({ ...edit, body: (e.target as HTMLTextAreaElement).value })} /></label>
                  {editing.length ? <p class="brief-note" role="note">{names(editing)} {editing.length === 1 ? "is" : "are"} editing this section too. Edits to the same lines will not overwrite each other: the later one is kept as a draft.</p> : null}
                  <div class="brief-actions">
                    <Button size="sm" kind="primary" disabled={busy} onClick={() => void save()} title="Ctrl/⌘+Enter">Save</Button>
                    <Button size="sm" onClick={() => stopEdit()} title="Escape">Cancel</Button>
                  </div>
                </div>
              ) : (
                <div class="brief-read" tabIndex={sel === s.id ? 0 : -1} data-section={s.id} aria-current={sel === s.id ? "true" : undefined}
                  aria-label={`${s.heading || "Untitled section"}${editing.length ? `, ${names(editing)} editing` : ""}`}
                  onFocus={() => setSel(s.id)}>
                  <h3>{s.heading || <span class="muted">Untitled section</span>}</h3>
                  {editing.length ? <p class="brief-editing">{names(editing)} {editing.length === 1 ? "is" : "are"} editing</p> : null}
                  <p class="brief-body">{s.body}</p>
                  {!readOnly ? (
                    <div class="brief-actions">
                      <Button size="sm" onClick={() => { setSel(s.id); startEdit(s); }} label={`Edit ${s.heading || "section"}`}>Edit</Button>
                      <Button size="sm" kind="ghost" onClick={() => session?.remove(s.id).catch((e) => setError(msg(e)))} label={`Delete ${s.heading || "section"}`}>Delete</Button>
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {room && !readOnly ? <Button size="sm" icon="plus" onClick={() => void add()}>Add section</Button> : null}

      {draft ? (
        <Dialog title={`Compare: ${draft.heading || "Untitled section"}`} label="Compare draft" onClose={() => setComparing(null)} width={640}
          sub={draft.theirs ? "Lines marked “Yours” are only in your draft; lines marked “Shared” are only in the brief." : "This section was deleted from the brief after you started editing."}
          footer={<>
            <Button onClick={() => void recover(draft.sectionId, "theirs")} disabled={busy}>{draft.theirs ? "Keep theirs" : "Discard my draft"}</Button>
            {!readOnly ? <Button onClick={() => void recover(draft.sectionId, "both")} disabled={busy}>Keep both</Button> : null}
            {!readOnly ? <Button kind="primary" onClick={() => void recover(draft.sectionId, "mine")} disabled={busy}>Keep mine</Button> : null}
          </>}>
          {readOnly ? <p class="brief-note">You cannot write to this brief now, so your draft can only be read or discarded. Copy what you need first.</p> : null}
          <ol class="brief-diff" aria-label="Differences">
            {diffLines(draft.body, draft.theirs?.body ?? "").map((l, i) => (
              <li key={i} class={`d-${l.kind}`}><span class="d-tag">{l.kind === "mine" ? "Yours: " : l.kind === "theirs" ? "Shared: " : ""}</span>{l.text}</li>
            ))}
          </ol>
        </Dialog>
      ) : null}

      {share && room ? (
        <Dialog title="Share this note as the project brief?" label="Share as brief" onClose={() => onShareDone?.(false)} width={480}
          footer={<>
            <Button onClick={() => onShareDone?.(false)}>Keep it personal</Button>
            <Button kind="primary" disabled={busy || readOnly || sections.length > 0} onClick={() => void confirmShare()}>Share with {scopeLabel}</Button>
          </>}>
          <p>“{share.title}” is a personal note: only you can see it. Sharing copies it into the brief, where everyone in {scopeLabel} can read it{readOnly ? "" : " and members can edit it"}. Your personal note stays as it is.</p>
          {sections.length ? <p class="brief-note" role="note">This project already has a brief, so nothing will be overwritten. Copy what you need into a section instead.</p> : null}
          {readOnly ? <p class="brief-note" role="note">You have view-only access here, so you cannot share into this brief.</p> : null}
        </Dialog>
      ) : null}
    </section>
  );
}
