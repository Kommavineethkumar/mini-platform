// Saving the open note of this device while another window, or the Agent, writes in it too. A shared note has its room for this
// (noteSync.ts); a note of this device has one stored text, and a save that never saw a newer one used to go over it.
//
// Each save names the version the text was made on, and the worker refuses it when the note is another by now. Both changes are then
// laid together (mergeNotes.ts) and saved. When both changed the same words, what is typed here is saved and the other version is
// kept in History, however recently one was kept.
import { landed, tryText } from "./conflict";
import { MAX_TEXT, type NoteView } from "./core";
import { mergeNotes } from "./mergeNotes";

export interface OwnNoteDeps {
  get(id: string, workspace?: string): Promise<NoteView>;
  update(id: string, patch: { text: string; keepVersion?: boolean }, workspace?: string, expectedUpdatedAt?: number): Promise<NoteView>;
  /** The words typed since this save set out, and none once taken. */
  typed(): string | null;
  /** An input method is in the middle of a word: the text box must not be changed under it. */
  composing(): boolean;
  show(text: string): void;
  /** Baton (labs) holds this version for the person to look at, so it is not laid into the note. */
  heldBack(now: NoteView): boolean;
  /** The other version went to History. */
  keptBoth(): void;
}
/** `wait`: a word is being written; the save after it lays the two together. */
export type OwnSaved = { saved: NoteView; text: string } | "wait";

/** More changes than this under one save is something writing in a loop: the save says it failed, and the words stay. */
const TRIES = 5;
const isConflict = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "conflict";

export function createOwnNote(d: OwnNoteDeps) {
  /** The version the text in the editor was made on, and the texts sent since: one may be stored although its answer was lost. */
  let on: { id: string; text: string; updatedAt: number; tried?: string[] } | null = null;
  const stand = (n: Pick<NoteView, "id" | "text" | "updatedAt">): void => { on = { id: n.id, text: n.text, updatedAt: n.updatedAt }; };
  return {
    stand,
    /** The first letter typed into note `id`, which showed `was`: the row with that text is what the edit is made on. */
    typing(id: string, was: string, rows: readonly NoteView[] | null): void {
      if (on?.id === id && on.text === was) return;
      const row = rows?.find((n) => n.id === id && n.text === was);
      if (row) stand(row);
    },
    /** `current`: whether the note is still the one open, in the same place. `taking`: the text being saved is another by now; it is what is not saved if this fails. */
    async save(id: string, words: string, workspace: string | undefined, current: () => boolean, taking: (text: string) => void): Promise<OwnSaved> {
      let text = words, keepVersion = false, tell = false;
      for (let tries = 1; ; tries++) {
        const from = on?.id === id ? on : null;
        if (from) from.tried = tryText(from.tried, text);
        try {
          const saved = await d.update(id, { text, ...(keepVersion ? { keepVersion } : {}) }, workspace, from?.updatedAt);
          if (saved?.id === id && saved.text === text) { stand(saved); if (tell) d.keptBoth(); }
          return { saved, text };
        } catch (e) {
          if (!from || !isConflict(e) || tries >= TRIES || !current()) throw e;
          const now = await d.get(id, workspace);
          if (!current() || now?.id !== id || on !== from) throw e;
          const was = landed({ text: from.text, sent: text, tried: from.tried }, { text: now.text }, true).base.text;
          if (now.text === was) { stand(now); continue; } // a pin or the kind changed, or an earlier save landed after all
          if (d.composing()) return "wait";
          const mine = d.typed() ?? text, held = d.heldBack(now);
          const both = held ? null : mergeNotes(was, mine, now.text);
          stand(now);
          keepVersion = both === null || both.length > MAX_TEXT;
          tell = keepVersion && !held;
          text = keepVersion || both === null ? mine : both;
          taking(text);
          if (text !== mine) d.show(text);
        }
      }
    },
  };
}
