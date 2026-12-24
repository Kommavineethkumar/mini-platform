// To-dos from notes in Plan today (Labs): asking Notes for them, and ticking one there. The rules are in noteTodos.ts.
// Notes is asked only while Plan today is open or a picked to-do is on the board's line, and only when it is here: when the view
// opens, when it is shown again and when it takes focus, never on a timer. Without an answer nothing is said and nothing is shown.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { explain } from "./core";
import { DATED, TICK, TICKED, datedAsk, lineOf, readDated, readTicked } from "./noteTodos";
import type { NotesSaid, OpenTodo, PickedTodo } from "./noteTodos";
import type { Planned } from "./todayPicks";

export interface NoteTodos {
  /** What Notes said, or null until it did. */
  said: NotesSaid | null;
  canTick: boolean;
  /** Ticks the line in its note, or opens it again. Resolves with "" when that is done, else with why it is not, in words. */
  tick: (id: string, todo: PickedTodo, done: boolean) => Promise<string>;
}

const WAITS = "Waiting for your answer in Requests. The note has not changed yet.";
const NOT_TICKED = "Notes did not say that it changed the note. Open the note to check.";

export function useNoteTodos({ on, open, day, workspace, picks }: { on: boolean; /** Plan today is open: opening it reads again. */ open: boolean; day: string; workspace: string; picks: readonly Planned[] }): NoteTodos {
  const at = `${workspace}\n${day}`;
  const [read, setRead] = useState<{ at: string; said: NotesSaid; canTick: boolean } | null>(null);
  const now = useRef({ on, at, picks });
  now.current = { on, at, picks };
  const again = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!on) return;
    let turn = 0, live = true;
    const ask = async () => {
      const mine = ++turn, current = () => live && mine === turn;
      // An answer that fails does not take away what was read a moment ago.
      const listing = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
      if (!current() || !Array.isArray(listing?.actions)) return;
      const have = new Set(listing.actions.map((a) => String(a?.id)));
      if (!have.has(DATED)) { setRead(null); return; }
      const dated = readDated(await mini.call<unknown>(DATED, datedAsk(day)).catch(() => null), day);
      if (!current() || !dated) return;
      // Asked only when a picked one is not open any more and was not ticked from here.
      const missing = now.current.picks.filter((p) => p.todo && !p.todo.done && !dated.open.has(p.id));
      const ticked = missing.length && have.has(TICKED) ? await mini.call<unknown>(TICKED, { since: new Date(`${day}T00:00`).getTime() }).catch(() => null) : null;
      if (!current()) return;
      setRead({ at, said: { ...dated, ticked: readTicked(ticked, missing) }, canTick: have.has(TICK) });
    };
    again.current = ask;
    void ask();
    const offShown = mini.on("visibility", (visible) => { if (visible) void ask(); });
    const onFocus = () => void ask();
    window.addEventListener("focus", onFocus);
    return () => { live = false; again.current = async () => {}; offShown(); window.removeEventListener("focus", onFocus); };
  }, [on, open, day, workspace]);

  const tick = async (id: string, todo: PickedTodo, done: boolean): Promise<string> => {
    const place = lineOf(todo.at);
    if (!place) return NOT_TICKED;
    let why = "";
    try {
      const r = await mini.invoke(TICK, { id: todo.noteId, line: place.line, text: place.text, done, expectedWorkspace: workspace });
      if (r.status !== "ok") why = r.status === "pending" ? WAITS : r.error?.message || NOT_TICKED;
    } catch (e) { why = explain(e) || NOT_TICKED; }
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
