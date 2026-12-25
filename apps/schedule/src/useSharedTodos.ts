// The open to-dos of a meeting's shared notes (sharedTodos.ts), for the list of what came of it. Asked while that list can be written
// in, and again when the schedule or its window is back in front: that is when somebody comes from the notes.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { findSharedTodos, type SharedTodo } from "./sharedTodos";
import { notesClient } from "./useMeetingNotes";

const NONE: readonly SharedTodo[] = [];

/** `key`: the meeting as Notes knows it, or null where nothing can be added. */
export function useSharedTodos(key: string | null): readonly SharedTodo[] {
  const [found, setFound] = useState<{ key: string; todos: SharedTodo[] } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true, asks = 0;
    const ask = () => { const n = ++asks; void findSharedTodos(notesClient, key).then((todos) => { if (live && n === asks) setFound({ key, todos }); }); };
    ask();
    window.addEventListener("focus", ask);
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; window.removeEventListener("focus", ask); off(); };
  }, [key]);
  return key !== null && found?.key === key ? found.todos : NONE;
}
