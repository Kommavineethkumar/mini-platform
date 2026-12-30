// To-dos from notes in Plan today (Labs): asking Notes for them, and ticking one there. The rules are in noteTodos.ts.
// Notes is asked only while Plan today is open or a picked to-do is on the board's line, and only when it is here: when the view
// opens, when it is shown again and when it takes focus, never on a timer. Without an answer nothing is said and nothing is shown.
import { useEffect, useRef, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "./core";
import { TICK, askNotes, tickInput, tickRefused } from "./noteTodos";
import { whyNot, write } from "./write";
import { onBack } from "./onBack";
import type { NotesRead, NotesSaid, OpenTodo, PickedTodo } from "./noteTodos";
import type { Planned } from "./todayPicks";

export interface NoteTodos {
  /** What Notes said, or null until it did. */
  said: NotesSaid | null;
  canTick: boolean;
  /** Ticks the line in its note, or opens it again. Resolves with "" when that is done, else with why it is not, in words. */
  tick: (id: string, todo: PickedTodo, done: boolean, /** Mini asks the person first: says so until they answer. */ onWait: (words: string) => void) => Promise<string>;
}

const WAITS = "Waiting for your answer in Requests. The note has not changed yet.";
const NOT_TICKED = "Notes did not say that it changed the note. Open the note to check.";

export function useNoteTodos({ on, open, day, workspace, picks }: { on: boolean; /** Plan today is open: opening it reads again. */ open: boolean; day: string; workspace: string; picks: readonly Planned[] }): NoteTodos {
  const at = `${workspace}\n${day}`;
  const [read, setRead] = useState<(NotesRead & { at: string }) | null>(null);
  const now = useRef({ on, at, picks });
  now.current = { on, at, picks };
  const again = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!on) return;
    let turn = 0, live = true;
    const ask = async () => {
      const mine = ++turn, still = () => live && mine === turn;
      const got = await askNotes({ list: () => actionsHere(mini), call: (action, input) => mini.call(action, input), day, picks: () => now.current.picks, still });
      // An answer that fails does not take away what was read a moment ago.
      if (got) setRead(got === "none" ? null : { at, ...got });
    };
    again.current = ask;
    void ask();
    const off = onBack(() => void ask());
    return () => { live = false; again.current = async () => {}; off(); };
  }, [on, open, day, workspace]);

  const tick = async (id: string, todo: PickedTodo, done: boolean, onWait: (words: string) => void): Promise<string> => {
    const input = tickInput(todo, done, workspace);
    if (!input) return NOT_TICKED;
    let why = "";
    try { await write(TICK, input, () => onWait(WAITS)); }
    catch (e) { why = whyNot(e, done ? "It was not ticked." : "It was not opened again.", tickRefused(explain(e)) || NOT_TICKED); }
    // Shown at once, and then as Notes says it: a line that changed there is found out here too.
    if (!why) setRead((was) => {
      if (was?.at !== at) return was;
      const open = new Map<string, OpenTodo>(was.said.open);
      if (done) open.delete(id); else open.set(id, { id, noteId: todo.noteId, at: todo.at, title: todo.title, due: todo.due, note: "" });
      return { ...was, said: { ...was.said, open, ticked: done ? new Set([...was.said.ticked, id]) : was.said.ticked } };
    });
    void again.current();
    return why;
  };
  const here = on && read?.at === at ? read : null;
  return { said: here?.said ?? null, canTick: !!here?.canTick, tick };
}
