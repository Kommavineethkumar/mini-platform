// How the tasks that were next steps of a meeting stand on the Board, so that the meeting says it by itself: "On the Board: Doing", and
// done once the task is finished there. Schedule only reads: nothing is written in the agenda's room for it, so everyone sees what the
// Board tells them, and a Board that does not answer leaves the steps as they were. Read only while a step with a task is on screen.
import { oneRead, readAnew } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TaskOn } from "./cameOfIt";
import { boardRows } from "./overlays";
import { LIST_TASKS } from "./stepTask";

const REFRESH_MS = 2 * 60_000;
export type Stands = ReadonlyMap<string, TaskOn>;
const NONE: Stands = new Map();

/** What the Board's answer says of each task; null when it is not an answer. */
export function standsOf(answer: unknown): Stands | null {
  const rows = boardRows(answer);
  return rows && new Map(rows.map((t) => [t.id, { column: t.column, done: t.done, due: t.due ?? null }]));
}

/** `place`: which schedule this is; another one has another board. `tasks`: how many steps became one; a new one is read at once, none reads nothing. `shown`: they are on screen. */
export function useStands(place: string | null, tasks: number, shown: boolean): Stands {
  const [read, setRead] = useState<{ place: string | null; stands: Stands }>({ place: null, stands: NONE });
  const turn = useRef(0), had = useRef(tasks);
  useEffect(() => {
    // A step that became a task just now is in no answer that was asked for before.
    let made = tasks !== had.current;
    had.current = tasks;
    if (place === null || tasks === 0 || !shown) return;
    const stop = mini.activeInterval(() => {
      const mine = ++turn.current;
      // What was read a moment ago stays when the Board does not answer this time.
      const read = made ? readAnew : oneRead;
      made = false;
      read(mini, LIST_TASKS, { limit: 500 })
        .then((answer) => { const stands = standsOf(answer); if (stands && mine === turn.current) setRead({ place, stands }); }, () => {});
    }, REFRESH_MS, { immediate: true, resume: "always" });
    return () => { turn.current++; stop(); };
  }, [place, tasks, shown]);
  return read.place === place ? read.stands : NONE;
}
