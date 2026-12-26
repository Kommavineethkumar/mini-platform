// Speaker notes (Labs, speakerNotes.ts): the small panel where a slide's notes are written, docked at the board's
// bottom right while it is open. It writes for the slide the selection is on (the frame itself, or the frame the
// selected shape sits in), says how long the notes take to say and what the whole deck comes to, and keeps the field's
// text as typed until it is done: the notes reach the board as one undo step when the field loses focus, the slide
// changes or the panel closes. On a board this person can only view, the notes are shown but not changed.
import { frameHidden, Icon, useLeaving } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { aboutWords, NOTES_MAX, sayingSeconds } from "./speakerNotes";
import "./speakerNotes.css";

export interface NotesPanelProps {
  /** The slide written for, by id and name; null when the selection is on no slide. */
  frame: string | null;
  frameName: string;
  /** Its notes as the board has them now. */
  notes: string;
  /** What the whole deck comes to (`deckWords`). */
  deck: string;
  /** Whether any slide has notes, so there is something to copy. */
  copyable: boolean;
  readOnly: boolean;
  /** Keep these notes for `frame`: the owner writes one undo step, or nothing when they are unchanged. */
  onSave(frame: string, text: string): void;
  onCopy(): void;
  onClose(source: HTMLElement | null): void;
  /** Changes each time the panel is asked for again while open: the field takes the focus. */
  ask: number;
}

export function NotesPanel({ frame, frameName, notes, deck, copyable, readOnly, onSave, onCopy, onClose, ask }: NotesPanelProps) {
  const field = useRef<HTMLTextAreaElement>(null), leaves = useLeaving<HTMLElement>();
  // What is typed, for the slide it was typed for: a teammate's change to the notes shows only while this person is
  // not mid-sentence in them.
  const [draft, setDraft] = useState<{ frame: string | null; text: string; dirty: boolean }>({ frame, text: notes, dirty: false });
  const live = useRef({ draft, onSave });
  live.current = { draft, onSave };
  const flush = () => {
    const { draft, onSave } = live.current;
    if (draft.frame && draft.dirty) onSave(draft.frame, draft.text);
  };
  // Another slide: keep what was typed for the last one, then show this one's.
  useLayoutEffect(() => {
    if (draft.frame === frame) { if (!draft.dirty && draft.text !== notes) setDraft({ frame, text: notes, dirty: false }); return; }
    flush();
    setDraft({ frame, text: notes, dirty: false });
  }, [frame, notes]);
  // Closing keeps what was typed.
  useEffect(() => () => flush(), []);
  useEffect(() => {
    const el = field.current, doc = el?.ownerDocument;
    if (!el || !doc || frameHidden(doc)) return;
    el.focus({ preventScroll: true });
  }, [ask, frame !== null]);
  const close = (source: EventTarget | null) => { flush(); onClose(source instanceof HTMLElement ? source : null); };
  const onKey = (e: KeyboardEvent) => {
    // The board's keys never see a letter typed here.
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(e.target); }
  };
  const said = sayingSeconds(draft.text);
  return (
    <aside ref={leaves} class="notes-panel" aria-label="Speaker notes" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(e.target); } }}>
      <header class="notes-panel-head">
        <span class="notes-panel-title"><Icon name="note" size={14} /><span>{frame ? frameName : "Speaker notes"}</span></span>
        <button type="button" class="ib notes-panel-close" aria-label="Close speaker notes" title="Close (Escape)" onClick={(e) => close(e.currentTarget)}><Icon name="x" size={14} /></button>
      </header>
      {frame ? (
        <textarea
          ref={field} class="notes-panel-field" value={draft.text} maxLength={NOTES_MAX} readOnly={readOnly} rows={5}
          aria-label={`Speaker notes for ${frameName}`} aria-describedby="canvas-notes-said"
          placeholder={readOnly ? "No notes for this slide." : "What to say over this slide"}
          onInput={(e) => setDraft({ frame, text: (e.currentTarget as HTMLTextAreaElement).value, dirty: true })}
          onBlur={flush} onKeyDown={onKey}
        />
      ) : <p class="notes-panel-empty">Select a frame to write what to say over it.</p>}
      <footer class="notes-panel-foot">
        <span id="canvas-notes-said" class="notes-panel-said" role="status">{frame ? (said ? `${aboutWords(said).replace(/^a/, "A")} to say` : "No notes yet") : deck}</span>
        <button type="button" class="notes-panel-copy" disabled={!copyable && !draft.text.trim()} title={copyable || draft.text.trim() ? "Copy every slide's notes, in order" : "No slide has notes to copy yet"} onClick={onCopy}>Copy all</button>
      </footer>
      {frame && <p class="notes-panel-deck">{deck}</p>}
    </aside>
  );
}
