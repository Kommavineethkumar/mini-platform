// "Give a to-do to a teammate" (labs, `labsTodoWho`), the part that holds it together: who the team is, which of the note's
// to-dos are the reader's own, the notice for a person who is named (given.ts), and the place a notice's link leads to.
import type { CollabRoom } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NotesRoom } from "../collab";
import { nameOf, type Author } from "../comments/model";
import { titleOf } from "../core";
import { useLabSwitch } from "../labSwitch";
import { askBoard } from "../notices/people";
import { bodyOf, channelFor, linkTo, wordsNaming } from "../notices/notice";
import { useNotices, type Missed } from "../notices/useNotices";
import { showTodo } from "../todos/showTodo";
import type { NoteJump, NotesRefs, SaveState } from "../ui/types";
import { mini } from "@mini/sdk";
import { GivenTodos, type Given } from "./given";
import { lineFor, markOf, mineIn, namedIn, told, type Line, type Mate, type Named } from "./model";

/** The part of a link that leads to a to-do. */
const PART = "w.";

const MARK_MS = 1600;
const markOwner = new WeakMap<Element, object>();
function mark(preview: HTMLElement | null, line: number) {
  for (const old of preview?.querySelectorAll("[data-who-shown]") ?? []) old.removeAttribute("data-who-shown");
  const todo = preview?.querySelector(`.md-task[data-line="${line}"]`);
  if (!todo) return;
  const owner = {};
  markOwner.set(todo, owner);
  todo.setAttribute("data-who-shown", "");
  setTimeout(() => {
    if (markOwner.get(todo) !== owner) return;
    markOwner.delete(todo);
    todo.removeAttribute("data-who-shown");
  }, MARK_MS);
}

export interface TodoWho {
  given: GivenTodos | null;
  /** The team, the person here included; empty until it is known. */
  mates: readonly Mate[];
  named: (text: string) => Named[];
  /** The open to-dos of this note that are the reader's own. */
  mine: readonly Line[];
  show: (line: Line) => void;
  missed: Missed | null;
}

export function useTodoWho({ notes, noteId, text, save, refs, jump, onJumped }: {
  /** The team's notes; null for the person's own, which have nobody to give anything to. */
  notes: NotesRoom | null;
  noteId: string | null;
  /** The text as Preview has it: a moment behind the typing. */
  text: string;
  /** The open note's: once it is saved, the team may have the to-do. */
  save: SaveState;
  refs: Pick<NotesRefs, "selRef" | "draftRef" | "taRef" | "previewRef">;
  jump: NoteJump | null; onJumped: () => void;
}): TodoWho | null {
  const on = useLabSwitch("labsTodoWho"), room = on ? notes : null;
  const self = notes?.scope.self;

  // ---- who the team is: asked once a shared note with a to-do is open, or a link leads to one
  const linked = !!notes && !!jump?.part.startsWith(PART);
  const wanted = !!noteId && (linked || (!!room && text.includes("[ ]")));
  const [board, setBoard] = useState<{ notes: NotesRoom; people: Author[] } | null>(null);
  const asked = useRef<NotesRoom | null>(null), met = useRef(new Map<string, Author>());
  useEffect(() => {
    if (!wanted || !notes || asked.current === notes) return;
    asked.current = notes; met.current = new Map();
    void askBoard().then((people) => { if (asked.current === notes) setBoard({ notes, people: people ?? [] }); });
  }, [wanted, notes]);
  const known = board && board.notes === notes ? board.people : null;
  if (known) for (const p of notes?.presence() ?? []) if (p.id && p.name.trim()) met.current.set(p.id, { id: p.id, name: p.name });
  const list = known ? [...new Map([...met.current.values(), ...known, ...(self ? [{ id: self.id, name: self.name }] : [])].map((p) => [p.id, { id: p.id, name: nameOf(p), me: p.id === self?.id }])).values()] : [];
  const key = JSON.stringify(list);
  const mates = useMemo((): Mate[] => (JSON.parse(key) as Mate[]).sort((a, b) => a.name.localeCompare(b.name)), [key]);
  const named = useCallback((words: string) => namedIn(words, mates), [mates]);
  const mine = useMemo(() => (room && noteId ? mineIn(text, mates) : []), [room, noteId, text, mates]);

  // ---- telling them
  const given = useMemo(() => (room && self ? new GivenTodos(room) : null), [room]);
  useEffect(() => {
    if (!given || !room) return;
    const look = () => given.look();
    const offs = [room.subscribe("change", look), room.subscribe("status", look)];
    void given.load();
    return () => { for (const off of offs) off(); given.close(); };
  }, [given, room]);
  useEffect(() => { given?.look(); }, [given, save]);
  const missed = useNotices<Given>({
    room: given as unknown as CollabRoom<Given, unknown> | null,
    seedOf: (e) => e.id,
    notice: ({ value: v }, seed, scope) => ({
      seed, people: [v.who], channel: channelFor("a to-do in the note", titleOf(room?.get(v.note)?.value.text ?? "")),
      body: bodyOf("", wordsNaming(told(v.text, v.who, mates.length ? mates : [{ ...v.who, me: false }]), [v.who]), linkTo(scope, v.note, PART + markOf(v.text))),
    }),
    one: "Your to-do", several: "to-dos",
  });

  // ---- the place a notice leads to, with the switch off too
  const show = useCallback((l: Line) => {
    if (!noteId) return;
    showTodo(refs, noteId, l);
    // In Preview there is no caret to see, and a short note does not scroll: the to-do is marked for a moment.
    setTimeout(() => { if (!refs.taRef.current?.isConnected) mark(refs.previewRef.current, l.line); }, 0);
  }, [noteId]);
  useEffect(() => {
    if (!jump?.part.startsWith(PART) || jump.note !== noteId || !notes || !known) return;
    const now = notes.get(jump.note)?.value.text ?? text, line = lineFor(now, jump.part.slice(PART.length), mates);
    if (line) show(line);
    else mini.ui.toast("That to-do is done, changed or taken out.");
    onJumped();
  }, [jump, noteId, notes, known]);

  return room ? { given, mates, named, mine, show, missed } : null;
}
