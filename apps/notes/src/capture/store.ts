// Where a capture is kept. Two places, behind one small interface:
//
//   Mine     the worker actions (`notes.create.v1`, `notes.update.v1`), the same path an agent or another app uses. The notes
//            stay on this device. Appending goes through `notes.update.v1` with `expectedUpdatedAt`, so a note that changed
//            since the picker listed it is left alone. Undo is the `undo` hint the action answered.
//   A team   the room "notes" of the team workspace or project the person is in (collab.ts), the store the Notes view itself
//            uses there. Appending names the version it was made on (`ifSeq`), so a newer one is not overwritten.
import type { NotesRoom } from "../collab";
import { captureText, newId, searchNotes, titleOf, withKind, type Note, type NoteView, type SearchHit } from "../core";
import { addedText } from "./add";
import { appLabel, createInput, kindFor, undoOf, type Capture, type CaptureMode } from "./capture";

/** A note the capture can be added to. */
export interface Target { id: string; title: string; text: string; updatedAt: number }
/** What a save answers: the note, and how to take the save back when that is known. */
export interface Saved { id: string; title: string; appended: boolean; undo?: () => Promise<void> }

export interface CaptureStore {
  /** The notes edited last, newest first. */
  recent(limit?: number): Promise<Target[]>;
  search(query: string, limit?: number): Promise<Target[]>;
  create(c: Capture, mode: CaptureMode, line: string): Promise<Saved>;
  /** `under`: where the heading to add under starts in the target's text (add.ts); left out, at the end. */
  append(target: Target, c: Capture, mode: CaptureMode, line: string, under?: number): Promise<Saved>;
}

type Call = (action: string, input: unknown) => Promise<unknown>;
const target = (n: Pick<NoteView, "id" | "text" | "updatedAt"> & { title?: string }): Target => ({ id: n.id, title: n.title ?? titleOf(n.text), text: n.text, updatedAt: n.updatedAt });
const rows = (v: unknown): Target[] => {
  const notes = (v as { notes?: unknown } | null)?.notes;
  return Array.isArray(notes) ? notes.filter((n): n is NoteView => !!n && typeof n.id === "string" && typeof n.text === "string" && typeof n.updatedAt === "number").map(target) : [];
};

/** Mine: the worker actions. `workspace` is the one the sheet opened in; a write after a switch is refused by the worker. */
export function workerStore(call: Call, workspace?: string): CaptureStore {
  const ws = workspace ? { expectedWorkspace: workspace } : {};
  const undoWith = (hint: unknown) => {
    const undo = undoOf(hint);
    return undo ? { undo: async () => { await call(undo.action, { ...undo.input, ...ws }); } } : {};
  };
  return {
    // The list is pinned first; the picker wants what was edited last.
    recent: async (limit = 30) => rows(await call("notes.list.v1", { limit: 200 })).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit),
    search: async (query, limit = 20) => rows(await call("notes.search.v1", { query, limit })),
    async create(c, mode, line) {
      const r = (await call("notes.create.v1", createInput(c, mode, line, workspace))) as { id: string; note?: { title?: string; text?: string }; undo?: unknown };
      return { id: r.id, title: r.note?.title ?? titleOf(r.note?.text ?? ""), appended: false, ...undoWith(r.undo) };
    },
    async append(t, c, mode, line, under) {
      const text = addedText(t.text, c, mode, line, under);
      const r = (await call("notes.update.v1", { id: t.id, text, expectedUpdatedAt: t.updatedAt, ...ws })) as { note?: { title?: string }; undo?: unknown };
      return { id: t.id, title: r.note?.title ?? t.title, appended: true, ...undoWith(r.undo) };
    },
  };
}

export const CHANGED_IN_ROOM = "That note changed since, so it was left as it is. Choose it again to add to the newer version.";

/** A team: the room "notes". The same notes the Notes view lists there, written the way `roomStore` writes them. */
export function teamStore(room: NotesRoom): CaptureStore {
  const all = (): Note[] => room.entries().map((e) => e.value);
  return {
    recent: async (limit = 30) => all().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit).map(target),
    search: async (query, limit = 20) => searchNotes(all(), query, limit).map((h: SearchHit) => target(h)),
    async create(c, mode, line) {
      const now = Date.now(), id = newId(now);
      const input = createInput(c, mode, line);
      // The citation the worker would add, by the same rule.
      const text = c.code ? input.text : captureText(input.text, { url: c.url, title: c.title, app: appLabel(c) });
      const note = withKind<Note>({ id, text, pinned: false, createdAt: now, updatedAt: now }, kindFor(c, mode));
      await room.batch([{ op: "set", id, value: note }]);
      return {
        id, title: titleOf(text), appended: false,
        // Taken back only while the note is as it was made.
        undo: async () => { const cur = room.get(id); if (cur && cur.value.updatedAt === now) await room.remove(id, { ifSeq: cur.seq }); else throw new Error(CHANGED_IN_ROOM); },
      };
    },
    async append(t, c, mode, line, under) {
      const entry = room.get(t.id);
      if (!entry) throw new Error("That note no longer exists.");
      if (entry.value.updatedAt !== t.updatedAt || entry.value.text !== t.text) throw new Error(CHANGED_IN_ROOM);
      const before = entry.value;
      const next: Note = { ...before, text: addedText(before.text, c, mode, line, under), updatedAt: Date.now() };
      await room.batch([{ op: "set", id: t.id, value: next, ifSeq: entry.seq }]);
      return {
        id: t.id, title: titleOf(next.text), appended: true,
        undo: async () => {
          const cur = room.get(t.id);
          if (!cur || cur.value.text !== next.text) throw new Error(CHANGED_IN_ROOM);
          await room.batch([{ op: "set", id: t.id, value: { ...cur.value, text: before.text, updatedAt: Date.now() }, ifSeq: cur.seq }]);
        },
      };
    },
  };
}
