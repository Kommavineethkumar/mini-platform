// The board of notes (labs, `labsCards`), what stands behind it: the groups the person chose, kept on this device for each
// workspace; a note brought to another group, shown there at once and written after; a note added in one; and the one Undo.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { extractTags, type NoteView } from "../core";
import type { Todos } from "../todos/useTodos";
import type { Announce, NotesRefs } from "../ui/types";
import { boardOf, groupsOf, labelOf, movedBack, movedText, movedWords, newText, type TagBoard } from "./model";

export const GROUPS_KEY = "cards:groups";

export interface Move { notes: readonly NoteView[]; from: string; to: string; /** It stays in the first group too. */ keep: boolean }
export interface BoardActs {
  move: (move: Move) => void;
  /** Answers whether it was kept, so that the words stay in the box when it was not. */
  add: (words: string, tag: string) => Promise<NoteView | null>;
  /** The groups of the board, in their order. */
  arrange: (groups: readonly string[], said: string) => void;
}

interface Done { ws: string | undefined; from: string; to: string; keep: boolean; notes: { id: string; title: string; before: string; after: string }[] }

export function useTagBoard({ workspace, store, readOnlyRef }: NotesRefs, host: {
  /** The board is what is looked at. */
  on: boolean;
  rewrite: Todos["rewrite"]; upsert: (n: NoteView, keepNewer?: boolean) => void;
  announce: Announce; undoing: () => void;
}) {
  const ws = workspace.current;
  const [kept, setKept] = useState<{ ws: string | undefined; groups: string[] | null }>();
  const ready = kept?.ws === ws ? kept : undefined;
  useEffect(() => {
    if (!host.on || ready) return;
    let live = true;
    const take = (groups: string[] | null) => { if (live && ws === workspace.current) setKept({ ws, groups }); };
    mini.kv.get(GROUPS_KEY, ws).then((v) => take(groupsOf(v)), () => take(null));
    return () => { live = false; };
  }, [host.on, ws, !!ready]);

  /** Notes that are on their way to another group, as they will be: they stand there while they are being saved. */
  const [soon, setSoon] = useState<ReadonlyMap<string, NoteView>>(NONE);
  useEffect(() => { setSoon(NONE); }, [ws]);
  const settle = (id: string, note: NoteView) => setSoon((cur) => { if (cur.get(id) !== note) return cur; const next = new Map(cur); next.delete(id); return next.size ? next : NONE; });

  /** Nobody chose the groups yet: those that stand when a note is first moved stay for as long as the board is looked at, so the
   *  group its last note leaves is still there to bring one back to. */
  const drawn = useRef<string[] | null>(null), stood = useRef<string[] | null>(null);
  useEffect(() => { drawn.current = null; stood.current = null; }, [ws, host.on]);

  const now = useRef(host);
  now.current = host;
  const last = useRef<Done | null>(null);
  const said = (words: string) => { now.current.announce(`${words}.`); };
  const refuse = (words: string) => { now.current.announce(words, true); mini.ui.toastError(words); };

  const move = async ({ notes, from, to, keep }: Move) => {
    if (from === to || !notes.length) return;
    if (readOnlyRef.current) return refuse("View only: notes can't be changed here.");
    const at = workspace.current, going: { note: NoteView; soon: NoteView }[] = [];
    let why = "", stayed = 0;
    for (const note of notes) {
      const next = movedText(note.text, from, to, keep);
      if ("why" in next) { why ||= next.why; stayed++; }
      else if (next.text !== note.text) going.push({ note, soon: { ...note, text: next.text, updatedAt: Date.now() } });
    }
    if (!going.length) { if (why) refuse(why); return; }
    stood.current ??= drawn.current;
    setSoon((cur) => new Map([...cur, ...going.map((g) => [g.note.id, g.soon] as const)]));
    const done: Done = { ws: at, from, to, keep, notes: [] };
    for (const { note, soon: next } of going) {
      const out = await now.current.rewrite({ id: note.id, title: note.title, make: (text) => movedText(text, from, to, keep) });
      settle(note.id, next);
      if ("why" in out) { why ||= out.why; stayed++; } else if (out.before !== out.after) done.notes.push({ id: note.id, title: note.title, ...out });
    }
    if (at !== workspace.current) return;
    if (why) refuse(notes.length > 1 ? `${stayed} of ${notes.length} notes stayed where they were. ${why}` : why);
    if (!done.notes.length) return;
    const words = movedWords(done.notes.map((n) => n.title), from, to, keep);
    now.current.undoing();
    last.current = done;
    said(words);
    mini.ui.toast(words, "Undo");
  };

  const undo = async (done: Done) => {
    let why = "", back = 0;
    for (const n of done.notes) {
      const had = extractTags(n.before).includes(done.to);
      // Written on since: only its tags go back, and the new words stay.
      const out = await now.current.rewrite({ id: n.id, title: n.title, make: (text) => (text === n.after ? { text: n.before } : movedBack(text, done.from, done.to, done.keep, had)) });
      if ("why" in out) why ||= out.why; else back++;
    }
    if (done.ws !== workspace.current) return;
    if (why) refuse(why);
    if (back) { const words = back === 1 && done.notes.length === 1 ? `“${done.notes[0]?.title}” is back in ${labelOf(done.from)}` : `${back} notes are back in ${labelOf(done.from)}`; said(words); mini.ui.toast(words); }
  };

  const add = async (words: string, tag: string): Promise<NoteView | null> => {
    if (readOnlyRef.current) { refuse("View only: you can't add notes here."); return null; }
    const next = newText(words, tag), at = workspace.current, source = store.current;
    if ("why" in next) { refuse(next.why); return null; }
    try {
      const { note } = await source.create(next.text, false, at);
      if (at !== workspace.current || source !== store.current) return note;
      now.current.upsert(note);
      said(`Added “${note.title}” to ${labelOf(tag)}`);
      return note;
    } catch (e) { refuse(explain(e)); return null; }
  };

  const arrange = (groups: readonly string[], words: string) => {
    const next = groupsOf({ groups }) ?? [];
    setKept({ ws, groups: next });
    mini.kv.set(GROUPS_KEY, { groups: next }, ws).catch(() => { /* it holds until Notes is closed */ });
    if (words) said(words);
  };

  const acts = useRef<BoardActs>({ move: () => {}, add, arrange });
  acts.current = { move: (m) => void move(m), add, arrange };
  return {
    /** What is kept is read: the board can be drawn without its groups changing places after. */
    ready: !!ready, acts,
    of: (notes: readonly NoteView[], filtered: boolean): TagBoard => {
      const board = boardOf(soon.size ? notes.map((n) => soon.get(n.id) ?? n) : notes, ready?.groups ?? stood.current, filtered);
      if (!filtered) drawn.current = board.columns.map((c) => c.tag);
      return board;
    },
    /** Changes with everything `of` answers from, for a memo. */
    mark: useMemo(() => ({}), [ready, soon]),
    undo: (): boolean => {
      const done = last.current;
      last.current = null;
      if (!done || done.ws !== workspace.current || done.ws !== mini.context?.workspace || readOnlyRef.current) return false;
      void undo(done);
      return true;
    },
    forget: () => { last.current = null; },
  };
}
const NONE: ReadonlyMap<string, NoteView> = new Map();
