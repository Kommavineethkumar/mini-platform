// Dated to-dos from notes for "Fit my tasks" (Labs), beside the Board's tasks (useBoardTasks.ts). Notes is asked when the switch goes
// on, when the panel opens and when Schedule comes back into view, never on a timer, and only when it is here. Without an answer
// there are no to-dos and nothing is said. Schedule only reads: it never changes a note.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { DATED_ACTION, datedAsk, noteTasks } from "./noteTodos";
import type { BoardTask } from "./taskBlocks";
import { actionIds } from "./useBoardTasks";

const NONE: BoardTask[] = [];

/** `place`: which schedule is open, null reads nothing. `read`: Notes has said which to-dos are open. */
export function useNoteTodos(place: string | null, open: boolean): { todos: BoardTask[]; read: boolean } {
  const [found, setFound] = useState<{ place: string; todos: BoardTask[] } | null>(null);
  const turn = useRef(0);
  useEffect(() => {
    if (place === null) return;
    const ask = async () => {
      const mine = ++turn.current;
      const ids = actionIds(await mini.cap("actions.invoke", "list", {}));
      if (mine !== turn.current || !ids) return;
      if (!ids.has(DATED_ACTION)) { setFound(null); return; }
      const todos = noteTasks(await mini.call<unknown>(DATED_ACTION, datedAsk(Date.now())));
      if (mine === turn.current && todos) setFound({ place, todos });
    };
    // What was read a moment ago stays when an answer fails.
    const read = () => void ask().catch(() => {});
    read();
    const offShown = mini.on("visibility", (visible) => { if (visible) read(); });
    window.addEventListener("focus", read);
    return () => { turn.current++; offShown(); window.removeEventListener("focus", read); };
  }, [place, open]);
  return found && found.place === place ? { todos: found.todos, read: true } : { todos: NONE, read: false };
}
