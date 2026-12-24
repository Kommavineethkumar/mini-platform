// Repeating tasks on the board: after a task went to Done the next one is made, after it came out again that one is taken
// away (repeatNext.ts), one after another for the same task, and the board shows what came of it. The board does the moving.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Task } from "./core";
import { dayWords, readMark } from "./repeat";
import { makeNext, takeBack } from "./repeatNext";
import type { NextApi, NextCtx } from "./repeatNext";

export interface RepeatBoard {
  api: NextApi;
  tasks: readonly Task[];
  doneColumn: string | undefined;
  /** The board as it is now, or null before it was read. */
  context: () => NextCtx | null;
  /** Runs work while a refresh of the board waits for it, and then has the board read again. */
  hold: <T>(run: () => Promise<T>) => Promise<T>;
  onTask: (t: Task) => void;
  onMade: (t: Task) => void;
  onGone: (id: string) => void;
}
/** What came of it: the finished task as it is now, and the words for the person. `next`: "Next one is due Mon, Jan 11". */
export interface RepeatSaid { task: Task; next?: string; made?: boolean; note?: string; problem?: string }
export interface RepeatNext {
  /** This person moved `t` here from column `from`. Null when it has nothing to do with repeating. */
  moved: (from: string, t: Task) => Promise<RepeatSaid | null>;
  /** "Make the next one", on a finished task whose next one is missing. */
  again: (t: Task) => Promise<RepeatSaid | null>;
  /** The answer to a move to Done was lost: once the board shows it there, the next one is made. */
  lost: (id: string) => void;
  /** Whether the next one of this task is being made. */
  busy: (id: string) => boolean;
}
const LOST_MS = 120_000;

export function useRepeatNext(board: RepeatBoard, say: (r: RepeatSaid) => void): RepeatNext {
  const tell = useRef(say);
  tell.current = say;
  const queue = useRef(new Map<string, Promise<unknown>>());
  const missed = useRef(new Map<string, number>());
  const [, paint] = useState(0);

  const run = ({ id, boardId }: Task, work: (b: RepeatBoard, c: NextCtx) => Promise<RepeatSaid | null>): Promise<RepeatSaid | null> => {
    // The board it was moved on, also when the person goes to another one while this is under way.
    const b = board, c = b.context(), before = queue.current.get(id) ?? Promise.resolve();
    if (!c || c.data.board.id !== boardId) return Promise.resolve(null);
    const now = b.hold(() => before.then(() => work(b, c))).catch((): null => null);
    queue.current.set(id, now);
    paint((n) => n + 1);
    void now.then(() => { if (queue.current.get(id) === now) { queue.current.delete(id); paint((n) => n + 1); } });
    return now;
  };
  const make = (t: Task, again: boolean) => run(t, async (b, c) => {
    const r = await makeNext(b.api, t, c, again);
    if (r.kind === "none") return null;
    b.onTask(r.finished);
    if (r.kind === "failed") return { task: r.finished, problem: `The next one was not made. ${r.text}` };
    if (r.made) b.onMade(r.made);
    return { task: r.finished, next: `Next one is due ${dayWords(r.due, c.today)}`, made: !!r.made, ...(r.needs ? { note: r.needs } : {}) };
  });
  const back = (t: Task) => run(t, async (b, c) => {
    const r = await takeBack(b.api, t, c);
    if (r.kind === "none") return null;
    b.onTask(r.task);
    if (r.kind === "stays") return { task: r.task, note: r.text };
    if (r.gone) b.onGone(r.gone);
    return { task: r.task, ...(readMark(r.task.notes)?.on ? { note: `The next one, due ${dayWords(r.due, c.today)}, was taken away again.` } : { problem: "The next one was taken away, but this task could not be set to repeat again. Open it and choose Repeat." }) };
  });
  const moved = (from: string, t: Task): Promise<RepeatSaid | null> => {
    const m = readMark(t.notes), done = board.doneColumn;
    missed.current.delete(t.id);
    if (!m || !done || from === t.column) return Promise.resolve(null);
    return t.column === done ? make(t, false) : from === done ? back(t) : Promise.resolve(null);
  };
  useEffect(() => {
    for (const [id, at] of missed.current) {
      const t = board.tasks.find((x) => x.id === id);
      if (Date.now() - at > LOST_MS) missed.current.delete(id);
      else if (t && t.column === board.doneColumn && readMark(t.notes)?.on) { missed.current.delete(id); void make(t, false).then((r) => { if (r) tell.current(r); }); }
    }
  }, [board.tasks]);
  return { moved, again: (t) => make(t, true), lost: (id) => { missed.current.set(id, Date.now()); }, busy: (id) => queue.current.has(id) };
}
