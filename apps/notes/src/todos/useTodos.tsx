// To-dos in one place (labs, setting `labsTodos`): the way in from the notes list, the page, and ticking a box in its note.
// With the switch off it draws nothing and reads nothing. The page takes the editor's place only while no note is open, so
// it never sits over a draft: an open note is saved and closed first, as choosing a source in the rail does.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import type { NotesRoom } from "../collab";
import { CHANGED_SINCE, LISTED, LISTED_MOST, view, type Note, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { NotesRefs, Ref, Sel } from "../ui/types";
import { countTodos, setTodo, type Todo } from "./model";
import { rewordIn } from "./move";
import { showTodo } from "./showTodo";
import { TodoPage } from "../later";
import "./todos.css";

export const TODOS_LAB = "labsTodos";
/** `make` is asked with the note's words as they are stored now, again when somebody was quicker. */
export interface Rewrite { id: string; title: string; make: (text: string) => { text: string } | { why: string } }
export type Rewritten = { before: string; after: string } | { why: string };

export interface Todos {
  /** The page is in the editor's place. */
  shown: boolean;
  /** The way in, for the notes list. */
  row: ComponentChildren;
  page: ComponentChildren;
  /** Tick (or untick) one to-do through Notes' own save; answers why not in words, or null. Works with the switch off too. */
  tick: (todo: Todo, done: boolean) => Promise<string | null>;
  /** Change the words of a note that is not open, one after another with the ticks (the board of notes, tagboard/). */
  rewrite: (change: Rewrite) => Promise<Rewritten>;
  /** Another page takes the editor's place. */
  close: () => void;
  /** Open the page. Absent while the switch is off. */
  show?: () => void;
}

export function useTodos(
  { selRef, draftRef, taRef, previewRef, workspace, store, readOnlyRef, pending }: NotesRefs,
  { sel, notes, blocked, compact, readOnly, roomRef, upsert, setDraft, openNote, leaveNote, onOpen }: {
    sel: Sel; notes: NoteView[] | null; compact: boolean; readOnly: boolean;
    /** Trash or another app's source is in view. */
    blocked: boolean;
    roomRef: Ref<NotesRoom | null>;
    upsert: (n: NoteView, keepNewer?: boolean) => void; setDraft: (text: string) => void;
    openNote: (id: string, byId?: boolean) => Promise<boolean>;
    /** Save and close the open note; false when it could not be saved and stays open. */
    leaveNote: () => Promise<boolean>;
    /** The page opens: another one in the editor's place goes. */
    onOpen?: () => void;
  },
): Todos {
  const on = useLabSwitch(TODOS_LAB);
  /** Open, and the note last opened from the page (Back from it returns here), with the to-do pressed. */
  const [open, setOpen] = useState<{ from?: string; todo?: string } | null>(null);
  const [query, setQuery] = useState("");
  const row = useRef<HTMLButtonElement>(null);
  const shown = on && !!open && sel.kind === "none" && !blocked;
  const selId = sel.kind === "note" ? sel.id : null;
  useEffect(() => {
    if (open && (!on || blocked || (sel.kind !== "none" && selId !== open.from))) setOpen(null);
  }, [open, on, blocked, sel.kind, selId]);

  // A library past the listed 200 notes: the older ones are read once here, and any that is listed again wins over that copy.
  const [older, setOlder] = useState<{ ws: string | undefined; notes: NoteView[]; more: boolean } | null>(null);
  const wide = on && !roomRef.current && (notes?.length ?? 0) >= LISTED;
  useEffect(() => {
    if (!wide) { setOlder(null); return; }
    let live = true;
    const ws = workspace.current, listed = new Set(notes?.map((n) => n.id));
    api.list(undefined, LISTED_MOST).then((all) => {
      if (live && ws === workspace.current && ws === mini.context?.workspace && !roomRef.current) setOlder({ ws, notes: all.filter((n) => !listed.has(n.id)), more: all.length >= LISTED_MOST });
    }, () => { /* the listed notes are still shown */ });
    return () => { live = false; };
  }, [wide, shown, workspace.current]);
  const all = useMemo(() => {
    if (!on || !notes) return null;
    if (!wide || !older || older.ws !== workspace.current) return notes;
    const listed = new Set(notes.map((n) => n.id));
    return [...notes, ...older.notes.filter((n) => !listed.has(n.id))];
  }, [on, notes, wide, older]);
  const count = useMemo(() => (all ? countTodos(all) : 0), [all]);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** Write one note anew from its words as they are now, through Notes' own save. */
  const write = async ({ id, title, make, readOnlyWords }: Rewrite & { readOnlyWords: string }): Promise<Rewritten> => {
    const no = (why: string): Rewritten => ({ why });
    if (readOnlyRef.current) return no(readOnlyWords);
    const ws = workspace.current, source = store.current, room = roomRef.current;
    const here = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    const name = `“${title}”`;
    for (let attempt = 0; ; attempt++) {
      let cur: Note | undefined;
      if (room) {
        const entry = room.get(id);
        if (entry?.pending) return no(`${name} still has a change on its way to the team. Try again in a moment.`);
        cur = entry?.value;
      } else {
        try { cur = await api.get(id, ws); }
        catch (e) { return no(here() && /^No note with id|in Trash/.test(String((e as Error)?.message)) ? `${name} is not in your notes any more.` : explain(e)); }
      }
      if (!here()) return no("The workspace changed, so nothing was changed.");
      if (!cur) return no(`${name} is not in these notes any more.`);
      const next = make(cur.text);
      if ("why" in next) { if (!room) upsert(view(cur), true); return next; }
      if (next.text === cur.text) return { before: cur.text, after: cur.text };
      try {
        const saved = await source.update(id, { text: next.text }, ws, room ? undefined : cur.updatedAt);
        if (saved?.id !== id || saved.text !== next.text) return no(`Notes could not confirm that change. Open ${name} to check it.`);
        const done = { before: cur.text, after: next.text };
        if (!here()) return done;
        // A note opened while this was being saved, with nothing typed in it yet, shows the change too.
        const s = selRef.current;
        if (!room && s.kind === "note" && s.id === id && pending.current === null && draftRef.current === cur.text) { draftRef.current = next.text; setDraft(next.text); }
        upsert(saved, true);
        return done;
      } catch (e) {
        // Someone wrote the note between the read and the save: read it again, once, and make the change to those words.
        const raced = (e as { collabCode?: string })?.collabCode === "collab_conflict" || String((e as Error)?.message).includes(CHANGED_SINCE);
        if (raced && attempt === 0 && here()) continue;
        return no(raced ? `${name} is being changed right now. Try again in a moment.` : explain(e));
      }
    }
  };
  const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(work);
    queue.current = run.catch(() => undefined);
    return run;
  };
  /** Tick (or untick) `todo` in its note. Answers why not in words, or null when it is saved. */
  const tick = async (todo: Todo, done: boolean): Promise<string | null> => {
    const out = await inTurn(() => write({
      id: todo.noteId, title: todo.note, readOnlyWords: "View only: to-dos can't be changed here.",
      make: (text) => setTodo(text, todo, done) ?? { why: `That line in “${todo.note}” is different now, so nothing was changed. The list now shows the note as it is.` },
    }));
    return "why" in out ? out.why : null;
  };
  /** Put a to-do off to another day: its `words` in the note become `next`, which name that day. */
  const reword = async (todo: Todo, next: string): Promise<string | null> => {
    const out = await inTurn(() => write({
      id: todo.noteId, title: todo.note, readOnlyWords: "View only: to-dos can't be changed here.",
      make: (text) => { try { return { text: rewordIn(text, { id: todo.noteId, line: todo.line, text: todo.text, words: next }) }; } catch { return { why: `That line in “${todo.note}” is different now, so nothing was changed. The list now shows the note as it is.` }; } },
    }));
    return "why" in out ? out.why : null;
  };
  /** One more to-do in this person's To-dos note, the one the widget writes in too. */
  const add = async (words: string): Promise<string | null> => {
    const ws = workspace.current, source = store.current;
    try {
      const note = await api.addTodo(words, ws);
      if (ws === workspace.current && source === store.current) upsert(note, true);
      return null;
    } catch (e) { return explain(e); }
  };
  const rewrite = (change: Rewrite): Promise<Rewritten> => inTurn(() => write({ ...change, readOnlyWords: "View only: notes can't be changed here." }));

  const openTodo = async (todo: Todo) => {
    await queue.current;
    setOpen({ from: todo.noteId, todo: todo.key });
    if (!await openNote(todo.noteId, true)) return;
    showTodo({ selRef, draftRef, taRef, previewRef }, todo.noteId, todo);
  };

  const toggle = async () => {
    if (shown) { setOpen(null); return; }
    if (selRef.current.kind !== "none" && !await leaveNote()) return;
    setQuery(""); onOpen?.(); setOpen({});
  };
  if (!on) return { shown: false, row: null, page: null, tick, rewrite, close: () => {} };
  const where = roomRef.current ? `room:${roomRef.current.scope.key}:${roomRef.current.name}` : `ws:${workspace.current}`;
  return {
    shown, tick, rewrite, close: () => setOpen(null), show: () => { if (!shown) void toggle(); },
    row: notes && (
      <div class="todo-way" data-mini-region="note-list/todos" data-mini-region-label="To-dos">
        <button ref={row} type="button" class="rail-row" aria-pressed={shown} onClick={() => void toggle()}>
          <Icon name="list" size={14} /><span class="rail-label">To-dos</span>
          {count > 0 && <span class="rail-count"><span class="sr-only">, open: </span>{count}</span>}
        </button>
      </div>
    ),
    page: shown && (
      <TodoPage key={where} notes={all} readOnly={readOnly} compact={compact} query={query} setQuery={setQuery} landing={open?.todo} more={!!older?.more}
        tick={tick} reword={reword} add={roomRef.current || readOnly ? undefined : add} openTodo={(t) => void openTodo(t)} onBack={() => { setOpen(null); setTimeout(() => row.current?.focus(), 0); }} />
    ),
  };
}
