// Notes, as Canvas asks it (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): make a note, read one, change one, through Notes'
// own actions and each time only because a person pressed something or came back to a board that has a note. Every write names the
// workspace, and a change names the note as it was read, so a note someone wrote in since is refused by Notes and never written over.
// What comes back is another app's answer: only the fields named here are read.
import { mini } from "@mini/sdk";
import { editNote, noteSide, NOTE_MAX, readNote, sameInNote, writeNote, type NoteRead } from "./copyNote";
import { appAway, rec, sentence as words, type CopyWay, type OtherNow, type OtherWrite } from "./copyWay";
import { NOTE_WORDS } from "./copyWords";
import { APP_ID, APP_NAME } from "./handoff";
import { compare, nextBase, otherEdits } from "./inStep";
import { inPart } from "./noteToBoard";

export const NOTE_CREATE = "notes.create.v1", NOTE_GET = "notes.get.v1", NOTE_UPDATE = "notes.update.v1";
const NOTE_MS = 15_000;

export interface NoteNow { id: string; title: string; text: string; updatedAt: number }
/** How Notes says a change can be taken back: one of its own actions. */
export interface NoteUndo { action: string; input: Record<string, unknown> }
export type NoteLook = { is: "read"; note: NoteNow } | { is: "gone"; trash: boolean } | { is: "away"; why: string } | { is: "unknown"; why: string };
export type NoteWrite = { is: "written"; note: NoteNow; undo: NoteUndo | null } | { is: "changed" } | { is: "failed"; why: string };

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
export const notesAway = (): Promise<string | null> => appAway(APP_ID.notes, APP_NAME.notes);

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

// ------------------------------------------------------------------ as useCopies.tsx uses it

const nowOf = (n: NoteNow): OtherNow => ({ ref: n.id, title: n.title, text: n.text, stamp: String(n.updatedAt) });
const noteOf = (n: OtherNow): NoteNow => ({ id: n.ref, title: n.title, text: n.text, updatedAt: Number(n.stamp) });
const written = (w: NoteWrite, undo: (note: NoteNow, way: NoteUndo | null) => Promise<boolean>): OtherWrite => (w.is === "written" ? { is: "written", now: nowOf(w.note), undo: () => undo(w.note, w.undo) } : w);
/** A note is read into lines once for each time it was fetched, not on every change to the board. */
const parsed = new WeakMap<OtherNow, { title: string; read: NoteRead }>();
function linesOf(now: OtherNow, title: string): NoteRead {
  const was = parsed.get(now);
  if (was?.title === title) return was.read;
  const read = readNote(now.text, { title });
  parsed.set(now, { title, read });
  return read;
}

export const noteWay: CopyWay = {
  words: NOTE_WORDS,
  fits: (text) => text.length <= NOTE_MAX,
  write: (read, title, frame) => writeNote(title, read.groups, frame),
  beside(copy, now, read, holds) {
    const note = linesOf(now, copy.frame ? copy.lines.find((l) => l.shape === copy.frame)?.words ?? copy.title : copy.title);
    const step = inPart(compare({ base: copy.lines, board: read.lines, other: noteSide(note), top: copy.frame, same: sameInNote, holds }), copy.part);
    return {
      step, words: note.blocks.filter((b) => b.kind !== "apart").map((b) => b.words), after: (picks, made) => nextBase(step, picks, made),
      edit: (picks, items) => ({ text: editNote(note, otherEdits(step, picks), (id) => items.get(id) ?? null) }),
    };
  },
  async look(ref, workspace) { const look = await lookAtNote(ref, workspace); return look.is === "read" ? { is: "read", now: nowOf(look.note) } : look; },
  async make(_title, text, workspace) { const out = await makeNote(text, workspace); return out.is === "written" ? { is: "made", now: nowOf(out.note) } : { is: "failed", why: out.is === "failed" ? out.why : "No note was made. Try again." }; },
  change: async (was, text, workspace) => written(await changeNote(noteOf(was), text, workspace), (note, way) => undoNote(note, noteOf(was), way, workspace)),
  async open(ref) {
    try { mini.ui.openView({ app: APP_ID.notes, view: "main", slot: "pane", params: { noteId: ref } }); return null; }
    catch (e) { return `Notes could not be opened: ${words(e)}`; }
  },
};
