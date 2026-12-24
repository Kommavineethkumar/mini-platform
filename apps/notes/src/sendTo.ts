// "Send to…" on the open note: what leaves Notes when a person passes a note, or the part of it they selected, to an app
// they pick in Mini's chooser (`share.text`, CONTRACT § 3.8, docs/design/cross-app-flow.md). Only the note's title, its text
// as it is written and the id that opens it here again go: never where it was captured from, its kind, tags or pin, its earlier
// versions, or what else it is linked to. The app may be one other people read, so a link to a file goes as its name (files/).
import { mini } from "@mini/sdk";
import { withoutFilePlaces } from "./files/model";

/** The longest text that is sent. A longer note is cut at the end of a line, and the person is told. */
export const SEND_MAX = 100_000;
const TITLE_MAX = 160;

export interface NoteShare { title: string; text: string; back?: { view: string; params: { noteId: string } } }

const cutTo = (text: string, n: number): string => (text.length > n ? text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") : text);

/** The note as it is sent, or null when there are no words to send. A note not saved yet has no way back. */
export function noteShare(note: { id: string | undefined; title: string; text: string }, selection = ""): { data: NoteShare; cut: boolean } | null {
  const whole = withoutFilePlaces(selection.trim() ? selection : note.text);
  if (!whole.trim()) return null;
  const cut = whole.length > SEND_MAX;
  const text = cut ? cutTo(whole, SEND_MAX).replace(/\n[^\n]{0,2000}$/, "") : whole;
  return { cut, data: { title: cutTo(note.title, TITLE_MAX), text, ...(note.id ? { back: noteBack(note.id) } : {}) } };
}

/** The way back that names a saved note, as it is sent and as Mini remembers where it went. */
export const noteBack = (noteId: string) => ({ view: "main", params: { noteId } });

/** Ask Mini which app takes it, and hand it over. Mini's chooser says what became of it; only a cut is said here. */
export async function sendNote(note: { id: string | undefined; title: string; text: string }, selection: string): Promise<void> {
  const made = noteShare(note, selection);
  if (!made) return;
  try {
    const r = await mini.intents.send({ intent: "share.text", choose: true, data: made.data });
    if (r.ok && made.cut) void mini.ui.toast(`${selection.trim() ? "The selection" : "This note"} is long, so only its first ${SEND_MAX.toLocaleString("en-US")} characters were sent.`);
  } catch (e) { void mini.ui.toastError(e instanceof Error ? e.message : "This note could not be sent."); }
}
