// "Take notes beside this" for an app a person reads in (the Browser, the Reader): Notes opens beside the page or PDF, and the
// words selected there go into its note with one press (docs/design/sources.md, "The note beside what you read").
//
//   const notes = readingNotes(mini, () => redraw());
//   notes.open({ url, title });                          // the row "Take notes beside this"
//   const note = notes.at(reading);                      // the note chosen for it, or null; asked again when it is old
//   if (note) row(addToWords(note), () => notes.add(reading, words));
//
// The app keeps nothing: Notes holds which note belongs to which page or PDF, and does the writing (`notes.beside.*`). Notes is
// asked which places have a note, and only for one that has is its note asked for, so it never hears of the other pages a
// person selects words in. A private tab has no reading: the app refuses before it builds one.
//
// A reading table (readingTable.ts) that has a row for the page or PDF is heard of the same way: `table(reading)` names it, and
// `addToTable` opens it beside, where the person presses the column the words go in.
import * as MINI from "@mini/types/appIds";
import { parseSource, sourceKey } from "./source";

export const READING_NOTES_APP = MINI.notes;
/** The row that opens the note, in a menu. */
export const TAKE_NOTES = "Take notes beside this";
/** The actions of Notes it calls: an app that lists the actions it may invoke names these. */
export const READING_NOTE_ACTIONS = ["notes.beside.find.v1", "notes.beside.add.v1", "notes.beside.undo.v1"] as const;
const UNDO_ADD = "Undo add", OPEN_NOTE = "Open note";
/** How long the note's name is trusted before it is asked again. */
const FRESH_MS = 1500;
/** How long the toast's buttons can still be pressed. */
const HOLD_MS = 20_000;

/** A page of the web, or a PDF of the workspace. */
export type Reading = { url: string; title?: string } | { path: string; page?: number; title?: string; web?: string };
export interface ReadingNote { id: string; title: string; /** The team or project whose members read it too. */ team?: string }

/** What the host gives (`mini` has it all). */
export interface ReadingNotesHost {
  call(action: string, input: unknown): Promise<unknown>;
  on(type: "command", fn: (c: { name: string; args?: unknown }) => void): () => void;
  ui: { openView(o: { app: string; view: string; slot: "pane"; params: Record<string, unknown> }): void; toast(text: string, action?: string, second?: string): void; toastError(text: string): void };
}
export interface ReadingNotes {
  /** Notes beside it. `add`: words Notes puts in itself: a team's note, or the one the person chooses there. */
  open(r: Reading, add?: string): void;
  /** The note chosen for it, as last heard. Asks again when that is old, and calls `changed` when the answer is another. `quiet`: asks nothing. */
  at(r: Reading | null | undefined, quiet?: boolean): ReadingNote | null;
  /** The same, asked now. */
  look(r: Reading | null | undefined): Promise<ReadingNote | null>;
  /** The reading table with a row for it, as last heard: never asks by itself, `at` and `look` do. */
  table(r: Reading | null | undefined): ReadingNote | null;
  /** Open that table beside it with the words, for the person to press a column. False when there is none. */
  addToTable(r: Reading, words: string): boolean;
  /** Put the words in the chosen note, and say where they went, with Undo. */
  add(r: Reading, words: string): Promise<boolean>;
  /** Forget what was heard (another workspace). */
  forget(): void;
  stop(): void;
}

const short = (s: string, max: number): string => { const c = [...s]; return c.length <= max ? s : `${c.slice(0, max - 1).join("").trimEnd()}…`; };
/** The row that adds the words: "Add to “Harbour notes”", and that others read it before the first press. */
export const addToWords = (n: Pick<ReadingNote, "title" | "team">): string => `Add to “${short(n.title || "Untitled", 40)}”${n.team ? " (shared)" : ""}`;
/** The row that takes the words to a table: something is asked there first, which the dots say. */
export const addToTableWords = (t: Pick<ReadingNote, "title" | "team">): string => `${addToWords(t)}…`;

const keyOf = (r: Reading): string | null => {
  const s = parseSource("url" in r ? { kind: "page", url: r.url } : { kind: "document", path: r.path });
  return s ? sourceKey(s) : null;
};
const noteOf = (raw: unknown): ReadingNote | null => {
  const n = raw as { id?: unknown; title?: unknown; team?: unknown } | null | undefined;
  return n && typeof n.id === "string" && n.id && typeof n.title === "string" ? { id: n.id, title: n.title.slice(0, 300), ...(typeof n.team === "string" && n.team ? { team: n.team.slice(0, 200) } : {}) } : null;
};

export function readingNotes(m: ReadingNotesHost, changed: () => void = () => {}, now: () => number = Date.now): ReadingNotes {
  let keys: ReadonlySet<string> = new Set(), rows: ReadonlySet<string> = new Set(), era = 0, asking: Promise<void> | null = null;
  const notes = new Map<string, { note: ReadingNote | null; table: ReadingNote | null; at: number }>();
  const setOf = (raw: unknown): Set<string> => new Set((Array.isArray(raw) ? raw : []).filter((k): k is string => typeof k === "string"));
  let pressed: { undo?: string; reading: Reading; title: string; until: number } | null = null;

  const find = async (key?: string): Promise<{ note: ReadingNote | null; table: ReadingNote | null }> => {
    const mine = era, out = (await m.call("notes.beside.find.v1", key ? { key } : {})) as { keys?: unknown; note?: unknown; tables?: unknown; table?: unknown } | null;
    if (mine === era) { keys = setOf(out?.keys); rows = setOf(out?.tables); }
    return { note: noteOf(out?.note), table: noteOf(out?.table) };
  };
  const refresh = (): Promise<void> => {
    // Notes may be off or not installed: then no page has a note.
    asking ??= find().then(() => {}, () => { keys = new Set(); rows = new Set(); }).finally(() => { asking = null; });
    return asking;
  };
  const look = async (r: Reading | null | undefined): Promise<ReadingNote | null> => {
    const key = r ? keyOf(r) : null;
    if (!key) return null;
    const mine = era;
    // Being asked now: not once more for every report of the same selection.
    const had = notes.get(key);
    notes.set(key, { note: had?.note ?? null, table: had?.table ?? null, at: now() });
    await refresh();
    const { note, table } = keys.has(key) || rows.has(key) ? await find(key).catch(() => ({ note: null, table: null })) : { note: null, table: null };
    if (mine !== era) return null;
    const was = notes.get(key);
    notes.set(key, { note, table, at: now() });
    if (notes.size > 100) notes.delete(notes.keys().next().value as string);
    if (JSON.stringify([was?.note ?? null, was?.table ?? null]) !== JSON.stringify([note, table])) changed();
    return note;
  };
  const open = (r: Reading, add?: string) => {
    const s = parseSource("url" in r ? { kind: "page", ...r } : { kind: "document", ...r });
    if (!s) return;
    const place = s.kind === "page" ? { url: s.url } : s.kind === "document" && "path" in r ? { path: s.path, ...(s.page ? { page: s.page } : {}), ...(r.web ? { web: r.web } : {}) } : {};
    m.ui.openView({ app: READING_NOTES_APP, view: "beside", slot: "pane", params: { ...place, ...(s.title ? { title: s.title } : {}), at: now(), ...(add ? { add } : {}) } });
  };
  // Heard only once there is a toast to press.
  let off: (() => void) | undefined;
  const tell = (text: string, reading: Reading, title: string, undo?: string) => {
    pressed = { reading, title, until: now() + HOLD_MS, ...(undo ? { undo } : {}) };
    off ??= m.on("command", heard);
    if (undo) m.ui.toast(text, UNDO_ADD, OPEN_NOTE); else m.ui.toast(text, OPEN_NOTE);
  };
  const heard = (c: { name: string; args?: unknown }) => {
    if (c?.name !== "toast.action" || !pressed || now() > pressed.until) return;
    const action = (c.args as { action?: unknown } | undefined)?.action, p = pressed;
    if (action === OPEN_NOTE) { pressed = null; open(p.reading); return; }
    if (action !== UNDO_ADD || !p.undo) return;
    pressed = null;
    void m.call("notes.beside.undo.v1", { id: p.undo }).then(
      (out) => m.ui.toast((out as { removed?: unknown } | null)?.removed === true ? `Taken back out of “${short(p.title, 60)}”` : `“${short(p.title, 60)}” was changed since, so the words stay in it`),
      () => m.ui.toastError("The words could not be taken back. Open the note to take them out."),
    );
  };

  return {
    open, look,
    at(r, quiet = false) {
      const key = r ? keyOf(r) : null;
      if (!key) return null;
      const got = notes.get(key);
      if (!quiet && (!got || now() - got.at > FRESH_MS)) void look(r);
      return got?.note ?? null;
    },
    table(r) { const key = r ? keyOf(r) : null; return key ? notes.get(key)?.table ?? null : null; },
    addToTable(r, words) {
      const key = keyOf(r), t = key ? notes.get(key)?.table : null;
      if (!t || !words.trim()) return false;
      m.ui.openView({ app: READING_NOTES_APP, view: "beside", slot: "pane", params: { noteId: t.id, mode: "preview", table: { at: now(), add: { reading: r, words } } } });
      return true;
    },
    async add(r, words) {
      let out: { status?: unknown; note?: unknown; undo?: unknown } | null;
      try { out = (await m.call("notes.beside.add.v1", { reading: r, text: words })) as typeof out; }
      catch (e) { m.ui.toastError((e as Error)?.message || "The words could not be added. Try again."); return false; }
      const note = noteOf(out?.note), name = short(note?.title || "Untitled", 60);
      switch (out?.status) {
        case "added": tell(`Added to “${name}”`, r, note?.title || "Untitled", typeof out.undo === "string" ? out.undo : undefined); return true;
        case "there": tell(`These words are in “${name}” already`, r, name); return true;
        // A team's note: Notes adds them, and says so with its own Undo.
        case "view": open(r, words); return true;
        case "closed": m.ui.toastError(`“${name}” is marked so that other apps only read it. Choose another note, or change that in Notes.`); return false;
        // The note is gone, or the person stopped: Notes asks for another one, and the words go there.
        default: open(r, words); return true;
      }
    },
    forget() { era++; keys = new Set(); rows = new Set(); asking = null; notes.clear(); pressed = null; },
    stop() { off?.(); off = undefined; pressed = null; },
  };
}
