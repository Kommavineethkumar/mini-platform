// "Notes that belong together" (labs): the quiet lines under the note's text, each with why it is there, a press that opens it
// and a Link that writes "[[Title]]" at the end of the note, as typing does, with Undo.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { NoteView } from "../core";
import { applyEdit } from "../insert/textEdit";
import type { Ref } from "../ui/types";
import { linkAtEnd, type Related } from "./model";
import { useRelated } from "./useRelated";
import "./related.css";

const UNDO_MS = 8000;

export interface RelatedNotesProps {
  /** The open note, once it is saved. */
  id: string | null;
  text: string; draft: string;
  notes: readonly NoteView[] | null;
  taRef: Ref<HTMLTextAreaElement | null>;
  composition: Ref<HTMLTextAreaElement | null>;
  /** The text is not the person's to change now: the notes can still be opened. */
  fixed: boolean;
  onInput: (text: string) => void;
  openNote: (id: string) => Promise<boolean>;
}

export function RelatedNotes({ id, text, draft, notes, taRef, composition, fixed, onInput, openNote }: RelatedNotesProps) {
  const found = useRelated({ on: true, id, text, notes });
  const [linked, setLinked] = useState<{ note: Related; id: string | null; before: string; after: string } | null>(null);
  const undo = useRef<HTMLSpanElement>(null);
  // Written into the text a moment ago: it goes at once, before the notes are looked at again.
  const list = found.filter((n) => !draft.includes(`[[${n.title}]]`));

  /** The text becomes `want` the way typing would make it: through the text box where there is one, so its own Undo has it too. */
  const write = (want: string, change: Parameters<typeof applyEdit>[1]): string => {
    const ta = taRef.current;
    if (!ta) { onInput(want); return want; }
    const at = [ta.selectionStart, ta.selectionEnd] as const, top = ta.scrollTop, back = document.activeElement as HTMLElement | null;
    applyEdit(ta, change);
    ta.setSelectionRange(Math.min(at[0], ta.value.length), Math.min(at[1], ta.value.length));
    ta.scrollTop = top;
    if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
    return ta.value;
  };
  const free = () => !fixed && !composition.current;
  const link = (note: Related) => {
    if (!free()) return;
    const before = taRef.current?.value ?? draft, change = linkAtEnd(before, note.title);
    const after = write(before.slice(0, change.from) + change.insert, change);
    setLinked({ note, id, before, after });
  };
  const takeBack = () => {
    if (!linked || !free()) return;
    const now = taRef.current?.value ?? draft, { before, after } = linked;
    if (now === after) {
      const { from } = linkAtEnd(before, linked.note.title);
      write(before, { from, to: after.length, insert: before.slice(from), selFrom: from, selTo: from });
    }
    setLinked(null);
  };
  // The offer to take it back is for this text of this note, and for a few seconds; never from under the keyboard.
  const stale = !!linked && (linked.id !== id || (draft !== linked.after && draft !== linked.before));
  useEffect(() => {
    if (!linked) return;
    if (stale) { setLinked(null); return; }
    const timer = setInterval(() => { if (!undo.current?.contains(document.activeElement)) setLinked(null); }, UNDO_MS);
    return () => clearInterval(timer);
  }, [linked, stale]);
  useEffect(() => { if (linked && document.activeElement === document.body) undo.current?.querySelector("button")?.focus({ preventScroll: true }); }, [linked]);

  const told = linked && !stale;
  return (
    <>
      <div class="sr-only" role="status">{told ? `Linked to ${linked.note.title} at the end of the note. Undo is under the text.` : ""}</div>
      {(list.length > 0 || told) && (
        <nav class="related" aria-label="Related notes" data-mini-region="editor/related" data-mini-region-label="Related notes">
          <span class="backlinks-label"><Icon name="note" size={11} /> Related notes</span>
          <ul>
            {told && (
              <li><span class="related-done">Linked to {linked.note.title}</span><span ref={undo}><Button size="sm" kind="ghost" onClick={takeBack}>Undo</Button></span></li>
            )}
            {list.map((n) => (
              <li key={n.id}>
                <button type="button" class="related-open" title={`Open “${n.title}”`} onClick={() => void openNote(n.id)}>{n.title}</button>
                <span class="related-why" title={n.why}>{n.why}</span>
                {!fixed && <Button size="sm" kind="ghost" label={`Link to ${n.title} at the end of this note`} onClick={() => link(n)}>Link</Button>}
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  );
}
