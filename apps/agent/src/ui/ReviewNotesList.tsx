// The queue of line review notes in the Changes pane: each note with its quoted line, whether the agent was given it,
// and sending, editing and clearing. Presentational: the pane owns the queue.
import { Button, IconButton, Pill } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { noteCounts, unsentNotes, type ReviewNote } from "./reviewNotes";

export function ReviewNotes({ notes, sendDisabled, running, onEdit, onRemove, onSend, onClearSent, onClearUnsent }: {
  notes: readonly ReviewNote[];
  /** Busy or a run is going: sending is off. Editing stays on. */
  sendDisabled: boolean;
  /** A run is going, which is why sending is off. */
  running: boolean;
  onEdit(id: string, text: string): void;
  onRemove(id: string): void;
  /** All unsent notes, or those of one file. */
  onSend(path?: string): void;
  onClearSent(): void;
  onClearUnsent(): void;
}): JSX.Element | null {
  type Edit = { id: string; text: string; original: string; token: symbol; composing?: boolean };
  const [editing, paintEditing] = useState<Edit | null>(null);
  const activeEdit = useRef<Edit | null>(null);
  const setEditing = (next: Edit | null) => { activeEdit.current = next; paintEditing(next); };
  useLayoutEffect(() => () => { activeEdit.current = null; }, []);
  if (!notes.length) return null;
  const counts = noteCounts(notes);
  const summary = [
    counts.unsent ? `${counts.unsent} pending comments` : "",
    counts.stale ? `${counts.stale} stale` : "",
    counts.sent ? `${counts.sent} sent` : "",
  ].filter(Boolean).join(" · ");
  const paths = [...new Set(notes.map((n) => n.path))];
  const pendingEdit = (edit: Edit | null) => edit && notes.find(n => n.id === edit.id && n.sentAt === undefined);
  const editingPath = pendingEdit(editing)?.path;
  const hasDraft = (edit: Edit | null) => !!edit && (edit.composing || edit.text !== edit.original) && notes.some(n => n.id === edit.id);
  const openEdit = (note: ReviewNote) => {
    if (activeEdit.current?.id === note.id || hasDraft(activeEdit.current)) return;
    setEditing({ id: note.id, text: note.text, original: note.text, token: Symbol() });
  };
  const editLocked = hasDraft(editing);
  const send = (path?: string) => {
    const edit = pendingEdit(activeEdit.current);
    if (sendDisabled || (edit && (path === undefined || edit.path === path))) return;
    if (path === undefined) onSend(); else onSend(path);
  };
  return (
    <section class="ag-notes" aria-label="Review notes">
      <div role="status">{summary}</div>
      {paths.map((path) => {
        const pending = unsentNotes(notes, path).length;
        return (
          <div key={path} class="ag-notes-file">
            <div class="ag-notes-head">
              <bdi class="ag-notes-path">{path}</bdi>
              {pending > 0 && counts.files > 1 && (
                <Button size="sm" kind="ghost" disabled={sendDisabled || editingPath === path} label={`Send ${pending} comments on ${path} to agent`} onClick={() => send(path)}>Send {pending} for this file</Button>
              )}
            </div>
            <ul class="ag-notes-list">
              {notes.filter((n) => n.path === path).map((n) => {
                const where = `${n.side === "old" ? "old " : ""}line ${n.line}`;
                const draft = editing?.id === n.id ? editing : null;
                const next = draft?.text.trim() ?? "";
                return (
                  <li key={n.id} class="ag-note">
                    <div class="ag-note-head">
                      <span class="muted">{where}</span>
                      {n.sentAt !== undefined && <Pill kind="ok">Sent</Pill>}
                      {n.stale && <Pill kind="warn">Stale</Pill>}
                      <span style={{ flex: 1 }} />
                      <IconButton icon="edit" size={12} label={`Edit comment on ${path} ${where}`} disabled={editLocked} onClick={() => openEdit(n)} />
                      <IconButton icon="trash" size={12} label={`Delete comment on ${path} ${where}`} onClick={() => { if (activeEdit.current?.id === n.id) setEditing(null); onRemove(n.id); }} />
                    </div>
                    <blockquote class="ag-note-quote">{n.excerpt}</blockquote>
                    {draft === null ? <div class="ag-note-text">{n.text}</div> : (
                      <div class="ag-note-edit">
                        <textarea class="inp" rows={2} aria-label="Edit comment" value={draft.text}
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
                        <div class="ag-notes-acts">
                          <Button size="sm" kind="ghost" onClick={() => { if (activeEdit.current?.token === draft.token) setEditing(null); }}>Cancel</Button>
                          <Button size="sm" disabled={draft.composing || !next || next === n.text} onClick={() => {
                            const edit = activeEdit.current;
                            if (edit?.token !== draft.token || edit.composing) return;
                            const text = edit.text.trim();
                            if (!text || text === n.text) return;
                            setEditing(null);
                            onEdit(n.id, text);
                          }}>Save</Button>
                        </div>
                        {editLocked && <div class="muted" role="status">Save or cancel this edit before opening another comment.</div>}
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
        {counts.unsent > 0 && <Button size="sm" kind="primary" disabled={sendDisabled || editingPath !== undefined} onClick={() => send()}>Send {counts.unsent} comments to agent</Button>}
        {counts.unsent > 0 && <Button size="sm" kind="ghost" onClick={onClearUnsent}>Cancel comments</Button>}
        {counts.sent > 0 && <Button size="sm" kind="ghost" onClick={onClearSent}>Clear sent</Button>}
      </div>
      {editingPath !== undefined && <div class="muted" role="status">Save or cancel your edit before sending that comment.</div>}
      {running && counts.unsent > 0 && <div class="muted">Wait for the run to finish before sending.</div>}
    </section>
  );
}
