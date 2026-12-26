import { Button, Chip, ChipGroup, Dialog, Field, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { MAX_NOTE_CHARS, MAX_NOTES, NOTE_STARTERS, type TypedNotes, cleanNotes, goOnTyping, hasNote } from "../core/appnotes";

// App notes (Labs): the few lines Builder keeps in mind on every change to this app. One field per note, a remove button beside
// each, and while there is room a few starters to begin from. Nothing is kept until Save. Closed by Escape or a press outside, the
// lines wait for the next time; Cancel lets them go.

export interface NotesDialogProps {
  /** The open app's name. */
  name: string;
  notes: readonly string[];
  /** Where lines typed and not saved wait while the dialog is closed. Absent: they go with it. */
  typed?: { get: () => TypedNotes | undefined; set: (typed: TypedNotes | undefined) => void };
  onSave: (notes: string[]) => void;
  onClose: () => void;
}

export function NotesDialog({ name, notes, typed, onSave, onClose }: NotesDialogProps) {
  const [before] = useState(() => typed?.get());
  // An empty list opens with one empty field, so there is somewhere to type at once.
  const [rows, setRows] = useState<string[]>(() => (before ? goOnTyping(before, notes) : notes.length > 0 ? [...notes] : [""]));
  const typedRef = useRef(typed);
  typedRef.current = typed;
  const from = useRef(notes).current;
  // Before the next key can close the dialog, not after the paint.
  useLayoutEffect(() => {
    typedRef.current?.set(cleanNotes(rows).join("\n") === from.join("\n") ? undefined : { rows, from });
  }, [rows, from]);
  const full = rows.length >= MAX_NOTES;
  const set = (i: number, text: string) => setRows((now) => now.map((r, j) => (j === i ? text.slice(0, MAX_NOTE_CHARS) : r)));
  const list = useRef<HTMLUListElement>(null);
  const goTo = useRef<(rows: string[]) => number>();
  const remove = (i: number) => { goTo.current = (now) => Math.min(i, now.length - 1); setRows((now) => (now.length === 1 ? [""] : now.filter((_, j) => j !== i))); };
  const add = (text = "") => { if (!full) goTo.current = (now) => (text ? now.lastIndexOf(text) : now.length - 1); setRows((now) => {
    if (now.length >= MAX_NOTES) return now;
    // A starter fills the first empty field before it adds one.
    const empty = now.findIndex((r) => !r.trim());
    if (text && empty >= 0) return now.map((r, j) => (j === empty ? text : r));
    return [...now, text];
  }); };
  // Enter, Add a note and an idea go on in the new line; a removed line hands the keyboard to the one that took its place.
  useLayoutEffect(() => {
    const i = goTo.current?.(rows);
    goTo.current = undefined;
    if (i !== undefined) list.current?.querySelectorAll<HTMLInputElement>("input")[i]?.focus();
  }, [rows]);
  const starters = NOTE_STARTERS.filter((s) => !hasNote(rows, s));
  const kept = cleanNotes(rows);
  return (
    <Dialog title="Notes for this app" width={460} onClose={onClose}
      sub={`Builder keeps these in mind every time it changes ${name || "this app"}. They stay with this app only.`}
      footer={(
        <>
          <Button onClick={() => { typed?.set(undefined); onClose(); }}>Cancel</Button>
          <Button kind="primary" onClick={() => { typed?.set(undefined); onSave(kept); }}>{kept.length === 0 && notes.length > 0 ? "Remove all notes" : "Save notes"}</Button>
        </>
      )}>
      {before && <p class="bd-notes-before muted small">These changes are from last time and are not saved yet.</p>}
      <ul ref={list} class="bd-notes-list" aria-label="Notes">
        {rows.map((row, i) => (
          <li key={i}>
            <Field ariaLabel={`Note ${i + 1}`} value={row} onInput={(v) => set(i, v)} autoFocus={i === rows.length - 1 && !row}
              placeholder={i === 0 ? "For example: it's for my team of nurses" : "Another thing to keep in mind"}
              onEnter={() => { if (row.trim()) add(); }}
              trailing={<IconButton icon="x" size={12} label={`Remove note ${i + 1}`} onClick={() => remove(i)} />} />
          </li>
        ))}
      </ul>
      <div class="bd-notes-more">
        <Button kind="ghost" size="sm" icon="plus" disabled={full} onClick={() => add()}>Add a note</Button>
        {full && <span class="muted small">{MAX_NOTES} notes is the most an app keeps.</span>}
      </div>
      {!full && starters.length > 0 && (
        <ChipGroup class="bd-notes-starters" label="Ideas to start from">
          {starters.map((s) => <Chip key={s} size="sm" onClick={() => add(s)}>{s}</Chip>)}
        </ChipGroup>
      )}
    </Dialog>
  );
}
