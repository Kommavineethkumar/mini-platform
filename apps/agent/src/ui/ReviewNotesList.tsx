// The queue of line review notes in the Changes pane: each note with its quoted line, whether the agent was given it,
// and sending, editing and clearing. Presentational: the pane owns the queue.
import { Button, IconButton, Pill, useListMotion } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { matchesNoteVersion, noteCounts, noteVersion, unsentNotes, type ReviewNote, type SentSnapshot } from "./reviewNotes";

const comments = (n: number) => (n === 1 ? "1 comment" : `${n} comments`);

export function ReviewNotes({ notes, sendDisabled, running, onEdit, onRemove, onSend, onClearSent, onClearUnsent }: {
  notes: readonly ReviewNote[];
  /** Busy or a run is going: sending is off. Editing stays on. */
  sendDisabled: boolean;
  /** A run is going, which is why sending is off. */
  running: boolean;
  onEdit(original: SentSnapshot, text: string): boolean;
  onRemove(id: string): void;
  /** All unsent notes, or those of one file. */
  onSend(path?: string): void;
  onClearSent(): void;
  onClearUnsent(): void;
}): JSX.Element | null {
  type Edit = { id: string; text: string; original: SentSnapshot; token: symbol; composing?: boolean };
  const [editing, paintEditing] = useState<Edit | null>(null);
  const activeEdit = useRef<Edit | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const recovered = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>();
  const focusChange = useRef<{ from: Element; to: "editor" } | { from: Element; to: "edit"; target: HTMLButtonElement }>();
  useLayoutEffect(() => {
    const change = focusChange.current;
    focusChange.current = undefined;
    if (!change) return;
    const focused = document.activeElement;
    if (focused !== change.from && !(change.to === "edit" && !change.from.isConnected && focused === document.body)) return;
    const target = change.to === "editor" ? editor.current : change.target;
    if (target?.isConnected && !target.disabled) target.focus();
  }, [editing?.id]);
  const setEditing = (next: Edit | null) => { activeEdit.current = next; paintEditing(next); };
  const closeEdit = (control: EventTarget | null) => {
    const focused = document.activeElement;
    const target = editButton.current;
    focusChange.current = target && focused && (focused === control || focused === editor.current)
      ? { from: focused, to: "edit", target } : undefined;
    setEditing(null);
  };
  const resolveConflict = (draft: Edit, note: ReviewNote, useSaved: boolean, from: EventTarget | null) => {
    const edit = activeEdit.current;
    if (edit?.token !== draft.token || edit.composing) return;
    const target = editor.current;
    setEditing({ ...edit, ...(useSaved ? { text: note.text } : {}), original: noteVersion(note), token: Symbol() });
    if (target?.isConnected && from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from) {
      target.focus({ preventScroll: true });
    }
  };
  useLayoutEffect(() => () => { activeEdit.current = null; }, []);
  const removedDraft = (edit: Edit | null) => edit && edit.text !== edit.original.text && !notes.some(note => note.id === edit.id) ? edit : null;
  const orphan = removedDraft(editing);
  const from = orphan ? editor.current : null;
  // The removed row will unmount this textarea. Carry only its currently owned focus to the copyable draft.
  const owned = from && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from ? from : null;
  useLayoutEffect(() => {
    const target = recovered.current;
    if (!owned || owned.isConnected || !target?.isConnected || !orphan || activeEdit.current?.token !== orphan.token) return;
    const doc = owned.ownerDocument;
    if (target.ownerDocument === doc && doc.hasFocus() && doc.activeElement === doc.body) target.focus({ preventScroll: true });
  }, [orphan, owned]);
  const list = useRef<HTMLElement>(null);
  useListMotion(list, notes.map((n) => n.id), { layout: editing?.id ?? "" });
  if (!notes.length && !orphan) return null;
  const counts = noteCounts(notes);
  const summary = [
    counts.unsent ? `${counts.unsent} pending ${counts.unsent === 1 ? "comment" : "comments"}` : "",
    counts.stale ? `${counts.stale} stale` : "",
    counts.sent ? `${counts.sent} sent` : "",
  ].filter(Boolean).join(" · ");
  const paths = [...new Set(notes.map((n) => n.path))];
  const pendingEdit = (edit: Edit | null) => edit && notes.find(n => n.id === edit.id && n.sentAt === undefined);
  const editingPath = pendingEdit(editing)?.path;
  type Group = "pending" | "sent";
  const hasDraft = (edit: Edit | null, group?: Group) => !!edit
    && (edit.composing || edit.text !== edit.original.text)
    && notes.some(n => n.id === edit.id && (!group || group === (n.sentAt === undefined ? "pending" : "sent")));
  const openEdit = (note: ReviewNote, target: EventTarget | null) => {
    if (activeEdit.current?.id === note.id || hasDraft(activeEdit.current) || removedDraft(activeEdit.current)) return;
    const trigger = target instanceof HTMLButtonElement ? target : undefined;
    editButton.current = trigger;
    if (trigger && document.activeElement === trigger) focusChange.current = { from: trigger, to: "editor" };
    setEditing({ id: note.id, text: note.text, original: noteVersion(note), token: Symbol() });
  };
  const remove = (id: string) => {
    const edit = activeEdit.current;
    if (edit?.id === id) {
      if (hasDraft(edit)) return;
      setEditing(null);
    }
    onRemove(id);
  };
  const editLocked = hasDraft(editing) || !!orphan;
  const protectPending = hasDraft(editing, "pending");
  const protectSent = hasDraft(editing, "sent");
  const clear = (group: Group) => {
    if (hasDraft(activeEdit.current, group)) return;
    if (group === "pending") onClearUnsent(); else onClearSent();
  };
  const send = (path?: string) => {
    const edit = pendingEdit(activeEdit.current);
    if (sendDisabled || (edit && (path === undefined || edit.path === path))) return;
    if (path === undefined) onSend(); else onSend(path);
  };
  return (
    <section ref={list} class="ag-notes" aria-label="Review notes">
      {summary && <div role="status">{summary}</div>}
      {orphan && <div class="ag-notes-file">
        <p role="status">The saved comment was removed. You can copy your unsent wording here; it cannot be saved to that comment.</p>
        <textarea ref={recovered} class="inp" readOnly aria-label="Unsaved edit to the removed comment" value={orphan.text} />
        <Button size="sm" kind="ghost" onClick={() => {
          if (activeEdit.current?.token === orphan.token) setEditing(null);
        }}>Discard local draft</Button>
      </div>}
      {paths.map((path) => {
        const pending = unsentNotes(notes, path).length;
        return (
          <div key={path} class="ag-notes-file">
            <div class="ag-notes-head">
              <bdi class="ag-notes-path">{path}</bdi>
              {pending > 0 && counts.files > 1 && (
                <Button size="sm" kind="ghost" disabled={sendDisabled || editingPath === path} label={`Send ${comments(pending)} on ${path} to agent`} onClick={() => send(path)}>Send {pending} for this file</Button>
              )}
            </div>
            <ul class="ag-notes-list">
              {notes.filter((n) => n.path === path).map((n) => {
                const where = `${n.side === "old" ? "old " : ""}line ${n.line}`;
                const draft = editing?.id === n.id ? editing : null;
                const protectDelete = hasDraft(draft);
                const next = draft?.text.trim() ?? "";
                const changed = draft !== null && !matchesNoteVersion(n, draft.original);
                return (
                  <li key={n.id} data-flip-key={n.id} class="ag-note">
                    <div class="ag-note-head">
                      <span class="muted">{where}</span>
                      {n.sentAt !== undefined && <Pill kind="ok">Sent</Pill>}
                      {n.stale && <Pill kind="warn">Stale</Pill>}
                      <span style={{ flex: 1 }} />
                      <IconButton icon="edit" size={12} label={`Edit comment on ${path} ${where}`} disabled={editLocked} onClick={(e) => openEdit(n, e.currentTarget)} />
                      <IconButton icon="trash" size={12} label={`Delete comment on ${path} ${where}`} disabled={protectDelete}
                        title={protectDelete ? "Save or cancel this edit before deleting the comment." : undefined} onClick={() => remove(n.id)} />
                    </div>
                    <blockquote class="ag-note-quote">{n.excerpt}</blockquote>
                    {draft === null ? <div class="ag-note-text">{n.text}</div> : (
                      <div class="ag-note-edit">
                        <textarea ref={editor} class="inp" rows={2} aria-label="Edit comment" value={draft.text}
                          onInput={(e) => {
                            const edit = activeEdit.current;
                            if (edit?.token === draft.token) setEditing({ ...edit, text: e.currentTarget.value });
                          }}
                          onCompositionStart={() => {
                            const edit = activeEdit.current;
                            if (edit?.token === draft.token) setEditing({ ...edit, composing: true });
                          }}
                          onCompositionEnd={(e) => {
                            const edit = activeEdit.current;
                            if (edit?.token === draft.token) setEditing({ ...edit, composing: false, text: e.currentTarget.value });
                          }} />
                        {changed && <div>
                          <div role="alert">The saved comment changed. Compare it with your draft before saving.</div>
                          <div style={{ whiteSpace: "pre-wrap" }}>Latest saved wording: {n.text}</div>
                          <Button size="sm" disabled={draft.composing}
                            onClick={(e) => resolveConflict(draft, n, false, e.currentTarget)}>Keep my draft</Button>
                          <Button size="sm" kind="ghost" disabled={draft.composing}
                            onClick={(e) => resolveConflict(draft, n, true, e.currentTarget)}>Use saved wording instead</Button>
                        </div>}
                        <div class="ag-notes-acts">
                          <Button size="sm" kind="ghost" onClick={(e) => {
                            if (activeEdit.current?.token !== draft.token) return;
                            closeEdit(e.currentTarget);
                          }}>Cancel</Button>
                          <Button size="sm" disabled={changed || draft.composing || !next || next === n.text} onClick={(e) => {
                            const edit = activeEdit.current;
                            if (edit?.token !== draft.token || edit.composing || !matchesNoteVersion(n, edit.original)) return;
                            const text = edit.text.trim();
                            if (!text || text === n.text) return;
                            if (onEdit(edit.original, text)) closeEdit(e.currentTarget);
                          }}>Save</Button>
                        </div>
                        {editLocked && <div class="muted" role="status">Save or cancel this edit before opening another comment. {protectDelete && "This also lets you delete this comment."}</div>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <div class="ag-notes-acts">
        {counts.unsent > 0 && <Button size="sm" kind="primary" disabled={sendDisabled || editingPath !== undefined} onClick={() => send()}>Send {comments(counts.unsent)} to agent</Button>}
        {counts.unsent > 0 && <Button size="sm" kind="ghost" disabled={protectPending} onClick={() => clear("pending")}>Delete unsent comments</Button>}
        {counts.sent > 0 && <Button size="sm" kind="ghost" disabled={protectSent} onClick={() => clear("sent")}>Clear sent</Button>}
      </div>
      {editingPath !== undefined && <div class="muted" role="status">Save or cancel your edit before sending that comment.</div>}
      {(protectPending || protectSent) && <div class="muted" role="status">Save or cancel your edit before clearing these comments.</div>}
      {running && counts.unsent > 0 && <div class="muted">Wait for the run to finish before sending.</div>}
    </section>
  );
}
