// Notes, as Canvas asks it (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): make a note, read one, change one, through Notes'
// own actions and each time only because a person pressed something or came back to a board that has a note. Every write names the
// workspace, and a change names the note as it was read, so a note someone wrote in since is refused by Notes and never written over.
// What comes back is another app's answer: only the fields named here are read.
import { mini } from "@mini/sdk";
import { APP_ID, APP_NAME, APPS_PATH, notInstalled, turnedOff } from "./handoff";

export const NOTE_CREATE = "notes.create.v1", NOTE_GET = "notes.get.v1", NOTE_UPDATE = "notes.update.v1";
const NOTE_MS = 15_000;

export interface NoteNow { id: string; title: string; text: string; updatedAt: number }
/** How Notes says a change can be taken back: one of its own actions. */
export interface NoteUndo { action: string; input: Record<string, unknown> }
export type NoteLook = { is: "read"; note: NoteNow } | { is: "gone"; trash: boolean } | { is: "away"; why: string } | { is: "unknown"; why: string };
export type NoteWrite = { is: "written"; note: NoteNow; undo: NoteUndo | null } | { is: "changed" } | { is: "failed"; why: string };

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim(); return !s ? "" : /[.?!]$/.test(s) ? s : `${s}.`; };
function readNoteNow(v: unknown): NoteNow | null {
  const n = rec(v);
  return n && typeof n.id === "string" && n.id && typeof n.text === "string" && typeof n.updatedAt === "number" && Number.isFinite(n.updatedAt)
    ? { id: n.id, title: typeof n.title === "string" ? n.title.trim().slice(0, 200) : "", text: n.text, updatedAt: n.updatedAt } : null;
}
function readUndo(v: unknown): NoteUndo | null {
  const u = rec(v), input = rec(u?.input);
  return u && input && typeof u.action === "string" && /^notes\.[a-z.]+\.v\d+$/.test(u.action) ? { action: u.action, input } : null;
}
const STRANGE = "Notes answered something Canvas cannot read.";

/** Why Notes cannot be asked at all, or null when it can, or when that cannot be told. */
export async function notesAway(): Promise<string | null> {
  try {
    const apps = await mini.request("GET", APPS_PATH);
    if (!Array.isArray(apps)) return null;
    const app = apps.find((a) => rec(a)?.id === APP_ID.notes) as { enabled?: unknown } | undefined;
    return !app ? notInstalled(APP_NAME.notes) : app.enabled === false ? turnedOff(APP_NAME.notes) : null;
  } catch { return null; }
}

/** The note as it is now. A note that is gone is told apart from a Notes that cannot be asked, which says nothing about the note. */
export async function lookAtNote(id: string, workspace: string): Promise<NoteLook> {
  try {
    const note = readNoteNow(rec(await mini.call<unknown>(NOTE_GET, { id, expectedWorkspace: workspace }, { timeoutMs: NOTE_MS }))?.note);
    return note ? { is: "read", note } : { is: "unknown", why: STRANGE };
  } catch (e) {
    const why = words(e);
    if (/in Trash/i.test(why)) return { is: "gone", trash: true };
    if (/No note with id/i.test(why)) return { is: "gone", trash: false };
    const away = await notesAway();
    return away ? { is: "away", why: away } : { is: "unknown", why };
  }
}

export async function makeNote(text: string, workspace: string): Promise<NoteWrite> {
  const away = await notesAway();
  if (away) return { is: "failed", why: away };
  try {
    const answer = rec(await mini.call<unknown>(NOTE_CREATE, { text, kind: "note", expectedWorkspace: workspace }, { timeoutMs: NOTE_MS })), note = readNoteNow(answer?.note);
    return note ? { is: "written", note, undo: readUndo(answer?.undo) } : { is: "failed", why: `${STRANGE} Look in Notes before you try again.` };
  } catch (e) { return { is: "failed", why: `No note was made. ${words(e)}`.trim() }; }
}

/** Writes the note only if nobody changed it since `was` was read. */
export async function changeNote(was: NoteNow, text: string, workspace: string): Promise<NoteWrite> {
  try {
    const answer = rec(await mini.call<unknown>(NOTE_UPDATE, { id: was.id, text, expectedWorkspace: workspace, expectedUpdatedAt: was.updatedAt }, { timeoutMs: NOTE_MS })), note = readNoteNow(answer?.note);
    if (note) return { is: "written", note, undo: readUndo(answer?.undo) };
  } catch (e) {
    const why = words(e);
    if (/changed since/i.test(why)) return { is: "changed" };
    // The answer can be lost after the note was written: it says itself whether it was.
    const now = await lookAtNote(was.id, workspace);
    return now.is === "read" && now.note.text === text ? { is: "written", note: now.note, undo: null } : { is: "failed", why: `The note was not changed. ${why}`.trim() };
  }
  return { is: "failed", why: STRANGE };
}

/** Takes a change back: the way Notes named, else the words it had, and only while nobody wrote in it since. */
export async function undoNote(now: NoteNow, before: NoteNow, undo: NoteUndo | null, workspace: string): Promise<boolean> {
  if (undo) { try { await mini.call(undo.action, undo.input, { timeoutMs: NOTE_MS }); return true; } catch { /* that version may be gone: the words are still known here */ } }
  return (await changeNote(now, before.text, workspace)).is === "written";
}
