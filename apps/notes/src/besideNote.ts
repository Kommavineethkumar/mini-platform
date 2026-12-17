// What sits beside the Agent (docs/CONTRACT.md § 5, `beside.note`). A person with a chat open beside a note expects the Agent to
// know which note it is. Notes tells the shell only the open note's id and title, so the Agent's "What's beside this" can offer it
// (the Agent then reads the note itself through `notes.get.v1`, with the same approval as any other read). It says none when no
// note is open or the view goes away. Never the note's words, and it is not behind any lab: it is read only by the shell's own
// answer to the Agent (ui/shell/src/state/besideViews.ts).
import { useEffect, useRef } from "preact/hooks";

/** The message posted (ui/shell/src/state/besideViews.ts). */
export const BESIDE_NOTE = "beside.note";

export interface BesideNoteInfo { id: string; title: string }

type Post = (msg: { type: string; note: BesideNoteInfo | null }) => void;
const postToShell: Post = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/** A new title is told after the person pauses typing, so a title that changes with each key is not one message per key. */
export const BESIDE_NOTE_WAIT_MS = 400;

/** Tells the shell only a change in the open note (it starts out knowing of none). */
export function besideTeller(post: Post = postToShell): (note: BesideNoteInfo | null) => void {
  let last: BesideNoteInfo | null = null;
  return (note) => {
    const next = note ? { id: note.id, title: note.title } : null;
    if (next?.id === last?.id && next?.title === last?.title) return;
    last = next;
    post({ type: BESIDE_NOTE, note: next });
  };
}

/** Keep the shell told which note this view has open (null for none): a new note at once, a new title after a pause. */
export function useBesideNote(note: BesideNoteInfo | null, post?: Post): void {
  const tell = useRef<ReturnType<typeof besideTeller> | null>(null);
  const told = useRef<string | null>(null);
  tell.current ??= besideTeller(post);
  const id = note?.id ?? null;
  const title = note?.title ?? "";
  useEffect(() => {
    const send = () => { told.current = id; tell.current?.(id === null ? null : { id, title }); };
    // A different note (or none) is told at once; the same note's new title waits for a pause.
    if (id !== told.current) { send(); return; }
    const t = setTimeout(send, BESIDE_NOTE_WAIT_MS);
    return () => clearTimeout(t);
  }, [id, title]);
  useEffect(() => () => { tell.current?.(null); }, []);
}
