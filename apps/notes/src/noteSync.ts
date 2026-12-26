// Keeping the open note of a shared space together with the room's version of it while two people write in it.
//
// The editor's text and the room's are measured from the text both started from (`Base`, conflict.ts). Every time either
// side moves (a teammate's version arrives, a save finds a newer one, the room refuses a write, an offline edit goes out)
// `follow` decides: nothing to do, show theirs, lay both together and save that, or ask the person (ConflictBanner.tsx).
//
// An offline edit of a note that is no longer open is laid together the same way when it goes out. If it cannot be, or
// where it started from is not known (Mini was closed since), the person's version is put aside on this device, in the
// room's own personal layer, and shown the next time that note is opened. Nothing typed is dropped.
import { newId, titleOf, type Note } from "./core";
import type { NotesRoom } from "./collab";
import { conflictSentence, detect, fitsNote, landed, tryText, type Base, type Remote } from "./conflict";
import { mergeNotes } from "./mergeNotes";
import type { NoteConflict } from "./ui/types";

export interface NoteSyncDeps {
  /** The note in the editor, if it is one of the room's. */
  open(): string | null;
  /** The text in the editor, the latest typed. */
  mine(): string;
  /** Edits of mine the room does not have: typed, on their way, or queued offline. */
  unsynced(id: string): boolean;
  /** An input method is in the middle of a word: the text box must not be changed under it. */
  composing(): boolean;
  conflict(): NoteConflict | null;
  showConflict(c: NoteConflict): void;
  /** Put a text in the editor, the caret and the scroll staying with the words they were at. */
  show(text: string): void;
  /** `null`: nothing is left to save. Otherwise the text to save; not `soon`, only when the person or a save asks. */
  queue(text: string | null, soon: boolean): void;
  /** Who made the last change that named someone. */
  by(): string | undefined;
  /** Say something about a note that is not open, above the list. */
  notice(text: string): void;
}

export type Followed = "none" | "wait" | "adopt" | "merge" | "conflict" | "stuck";
export interface FollowOptions {
  /** The text to measure, when it is not the one in the editor (a save in progress). */
  mine?: string;
  by?: string;
  offline?: boolean;
  /** The room refused my write of this note. */
  refused?: boolean;
}

export type NoteSync = ReturnType<typeof createNoteSync>;

export function createNoteSync(deps: NoteSyncDeps) {
  let room: NotesRoom | null = null;
  let off: (() => void)[] = [];
  let base: (Base & { id: string }) | null = null;
  /** What the offline edits of notes that are not open were made on. */
  const queued = new Map<string, Base>();
  /** The room refused a write of this note, and what to do about it is settled: the save that failed has nothing to report. */
  let again: string | null = null;

  const baseFor = (id: string): Base | undefined => (base?.id === id ? base : undefined);
  const setBase = (id: string, b: Base) => { base = { ...b, id }; };
  const remoteOf = (id: string): Remote | null => {
    const e = room?.get(id);
    return e ? { seq: e.seq, text: e.value.text, ...(e.pending ? { pending: true } : {}) } : null;
  };
  /** The open note now matches the room: later edits of either side are measured from here. */
  const agree = (id: string, remote: Remote) => setBase(id, { text: remote.text, ...(remote.seq !== undefined ? { seq: remote.seq } : {}) });

  /** Bring the open note and the room's version of it together. Safe to call at any time, and again. */
  function follow(id: string, { mine = deps.mine(), by, offline = false, refused = false }: FollowOptions = {}): Followed {
    if (!room || deps.open() !== id) return "none";
    const remote = remoteOf(id);
    if (remote?.pending) return "none";
    const held = deps.conflict();
    if (held?.id === id) {
      // Already asking: the question shows what is there now, and my latest text.
      if (remote) deps.showConflict({ id, mine, theirs: remote.text, deleted: false, sentence: conflictSentence(by, false, offline), theirsSeq: remote.seq });
      return "conflict";
    }
    let from = baseFor(id), resend = refused;
    if (from && remote) {
      // Refused although it was made on this very version: sending it again by itself would only be refused again.
      const stuck = refused && remote.text !== from.sent && from.seq !== undefined && remote.seq === from.seq;
      const now = landed(from, remote, refused);
      from = now.base; setBase(id, from);
      if (now.lost) resend = true;
      if (stuck) { deps.queue(mine, false); return "stuck"; }
    }
    const v = detect({ base: from, remote, mine, unsynced: resend || deps.unsynced(id), refused: resend });
    if (v.kind === "conflict") {
      deps.showConflict({ id, mine: v.mine, theirs: v.theirs, deleted: v.deleted, sentence: conflictSentence(by, v.deleted, offline), ...(remote?.seq !== undefined ? { theirsSeq: remote.seq } : {}) });
      return "conflict";
    }
    if (!remote) return "none";
    if (v.kind === "none") {
      // The same text, whoever wrote it, or a change of something else (a pin, the kind).
      if (remote.text === mine || remote.text === from?.text || remote.text === from?.saved || !deps.unsynced(id)) agree(id, remote);
      if (refused) again = id;
      return "none";
    }
    if (refused) again = id;
    if (deps.composing()) {
      // The word being written is finished first; its save finds this version and lays the two together then.
      if (v.kind === "merge") deps.queue(mine, false);
      return "wait";
    }
    agree(id, remote);
    if (v.text !== mine) deps.show(v.text);
    if (v.kind === "adopt") return "adopt";
    deps.queue(v.text === remote.text ? null : v.text, true);
    return "merge";
  }

  /** My version of a note that is not open could not be laid together with theirs: keep it for when it is opened. */
  async function putAside(r: NotesRoom, mine: Note, theirs: Note | undefined) {
    const title = titleOf(mine.text);
    try {
      if (theirs) {
        await r.personal.set(mine.id, mine);
        if (r === room) deps.notice(`“${title}” was changed here and by someone else while you were offline. Open it to choose which version to keep.`);
      } else {
        const now = Date.now(), id = newId(now);
        await r.update(id, { ...mine, id, pinned: false, createdAt: now, updatedAt: now });
        if (r === room) deps.notice(`“${title}” was deleted while you were offline. Your version was kept as a new note.`);
      }
    } catch { if (r === room) deps.notice(`Your offline change to “${title}” could not be kept.`); }
  }

  /** The room refused an offline edit of a note that is not open. */
  function refusedElsewhere(r: NotesRoom, mine: Note | undefined, theirs: { value: Note | undefined; seq: number }, id: string) {
    const from = queued.get(id);
    // Only the notes whose text was changed offline: a refused pin or kind says nothing about the words.
    if (!from || mine?.text !== from.sent || !mine || r.get(id)?.pending) return;
    const text = theirs.value?.text;
    if (text === mine.text || (!from.unsure && mine.text === from.text)) { queued.delete(id); return; }
    const both = text === undefined || from.unsure ? null : mergeNotes(from.text, mine.text, text);
    if (!theirs.value || text === undefined || both === null || !fitsNote(both)) { queued.delete(id); void putAside(r, mine, theirs.value); return; }
    if (both === text) { queued.delete(id); return; }
    queued.set(id, { text, seq: theirs.seq, sent: both });
    // Refused once more, it comes back here with their newer version.
    void r.update(id, { ...theirs.value, text: both, updatedAt: Date.now() }, { ifSeq: theirs.seq }).then(
      () => { if (!r.get(id)?.pending) queued.delete(id); },
      () => { if (queued.get(id)?.sent === both) { queued.delete(id); void putAside(r, { ...mine, text: both }, theirs.value); } },
    );
  }

  return {
    follow, baseFor, remoteOf,
    /**
     * Work through `r` from now on (null: the notes of this device, which nobody else changes). The open note keeps what it
     * is measured from: a room that closed and opened again under typing goes on where it was.
     */
    attach(r: NotesRoom | null) {
      for (const stop of off) stop();
      room = r; again = null; queued.clear();
      off = !r ? [] : [
        // The room refused a write made on an older version (a save that raced a teammate's, or a queued offline edit).
        r.subscribe("conflict", (c) => {
          // A delete made offline. One that is refused at once leaves the note open, and says so there.
          if (!c.mine && c.theirs.value && deps.open() !== c.id) deps.notice(`“${titleOf(c.theirs.value.text)}” was not deleted, because it was changed after you deleted it. Look at it, and delete it again if you still want to.`);
          else if (deps.open() === c.id) follow(c.id, { refused: true, by: deps.by(), offline: r.status !== "live" });
          else refusedElsewhere(r, c.mine, c.theirs, c.id);
        }),
        // Another room under the same name: nothing here was made on what it holds.
        r.subscribe("replaced", () => {
          queued.clear();
          if (base?.sent !== undefined) deps.queue(deps.mine(), false);
          base = null;
        }),
      ];
      // Offline edits from before this was opened: they are the person's, and what they were made on is not known.
      for (const e of r?.entries() ?? []) if (e.pending) queued.set(e.id, { text: e.value.text, sent: e.value.text, unsure: true });
    },
    /** Note `id` was opened showing `text`. Answers the person's own version of it that was put aside, if there is one. */
    opened(id: string, text: string): string | undefined {
      again = null;
      const e = room?.get(id);
      if (e?.pending) { setBase(id, queued.get(id) ?? { text, sent: text, unsure: true }); return undefined; }
      queued.delete(id);
      setBase(id, { text, ...(e ? { seq: e.seq } : {}) });
      if (!room?.personal.has(id)) return undefined;
      const mine = room.view().entries.find((x) => x.id === id)?.value.text;
      if (mine === undefined || mine === text) { void room.personal.clear(id).catch(() => {}); return undefined; }
      return mine;
    },
    /** `text` is about to be handed to the room. */
    sending(id: string, text: string) {
      again = null;
      const b = baseFor(id) ?? { text, unsure: true as const };
      setBase(id, { ...b, sent: text, tried: tryText(b.tried, text) });
    },
    /** The room took `text`: stored, or queued on this device. A version that landed on top meanwhile is followed. */
    sent(id: string, text: string) {
      const b = baseFor(id), e = room?.get(id);
      if (!b || b.sent !== text) return;
      // Queued offline: what it was made on is kept for when it goes out, whichever note is open then.
      if (e?.pending) { queued.set(id, b); return; }
      setBase(id, { text, saved: text, ...(e && e.value.text === text ? { seq: e.seq } : {}) });
      if (e && e.value.text !== text) follow(id, { by: deps.by() });
    },
    /** Handing `text` over failed. Whether the save goes again by itself: the room had a newer version, now laid in. */
    failed(id: string, text: string): boolean {
      if (again === id) { again = null; return true; }
      const b = baseFor(id);
      if (b?.sent === text) { const { sent: _, ...rest } = b; setBase(id, rest); }
      return false;
    },
    /** The person chose between the two versions: from here the note is measured from theirs. */
    settled(id: string, theirs: string, seq: number | undefined) {
      setBase(id, { text: theirs, ...(seq !== undefined ? { seq } : {}) });
      if (room?.personal.has(id)) void room.personal.clear(id).catch(() => {});
    },
    forget() { base = null; again = null; },
  };
}
