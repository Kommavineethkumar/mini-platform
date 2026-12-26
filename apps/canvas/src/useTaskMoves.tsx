// A task moved from its card (useThings.tsx, taskMove.ts): the card says its new column at once, and says the old one again, with why, when
// the Board or Mini did not let it move. A notice offers the way back for a while. The move is made on the Board and nowhere on this one,
// so the board's own Undo has nothing of it.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Toast } from "@mini/kit";
import { codeOf, contextNow, type TaskPlace } from "./boardTasks";
import { movedTo, moveTask, notMoved, unsure, type TaskColumn } from "./taskMove";
import { thingKey, type TaskThing, type ThingState } from "./things";

/** The notice with Undo stays this long, as the one after a planned time does. */
const NOTICE_MS = 10_000;

export interface TaskMovesHost {
  /** The open board and the place it reads, as one key: what comes back for another one is not shown on this. */
  at: string;
  /** The shared board's own Board; none: the Board where Canvas is. */
  board: TaskPlace | undefined;
  /** How the task is now, as its app last said. */
  state(key: string): ThingState | undefined;
  /** Keeps this as how it is now. */
  keep(key: string, state: ThingState): void;
  /** Asks the Board how it is. */
  again(t: TaskThing): Promise<void>;
  open(t: TaskThing): void;
  say(text: string, ok: boolean): void;
  focus(): void;
}
export interface TaskMovesNow {
  /** The tasks on their way, by the column they are going to. */
  going: ReadonlyMap<string, TaskColumn>;
  move(t: TaskThing, to: TaskColumn): void;
  notice: { at: number; node: JSX.Element } | null;
}
interface Notice { here: string; at: number; text: string; undo: () => void }

export function useTaskMoves(host: TaskMovesHost): TaskMovesNow {
  const live = useRef(host);
  live.current = host;
  const [going, setGoing] = useState<ReadonlyMap<string, TaskColumn>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const move = useMemo(() => {
    const busy = new Set<string>();
    const run = async (t: TaskThing, to: TaskColumn, place: Partial<TaskPlace> | null, back: boolean): Promise<void> => {
      const { at, state, say } = live.current, key = thingKey(t), was = state(key), here = () => live.current.at === at;
      if (busy.has(key) || was?.is !== "known" || !was.moves || was.moves.at === to.id) return;
      const from = was.moves.columns.find((c) => c.id === was.moves?.at);
      busy.add(key);
      setNotice(null);
      setGoing((m) => new Map(m).set(key, to));
      let failed: unknown;
      try { await moveTask(t.id, to.id, was.moves.at, place); } catch (e) { failed = e ?? new Error(""); }
      busy.delete(key);
      if (failed === undefined && here()) live.current.keep(key, movedTo(was, to));
      setGoing((m) => { const next = new Map(m); next.delete(key); return next; });
      if (failed !== undefined) { say(notMoved(failed), false); if ((unsure(failed) || codeOf(failed) === "conflict") && here()) await live.current.again(t); return; }
      if (back) say(`Moved back to ${to.name}.`, true);
      else if (here()) setNotice({ here: at, at: Date.now(), text: `Moved to ${to.name}`, undo: () => { if (from) void run(t, from, place, true); } });
      if (here()) await live.current.again(t);
    };
    return (t: TaskThing, to: TaskColumn) => { if (to.there) live.current.open(t); else void run(t, to, live.current.board ?? contextNow(), false); };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice((n) => (n === notice ? null : n)), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return {
    going, move,
    notice: notice && notice.here === host.at ? { at: notice.at, node: <Toast icon="kanban" text={notice.text} sub="On the Board" action="Undo" onAction={() => { setNotice(null); live.current.focus(); notice.undo(); }} onDismiss={() => setNotice(null)} /> } : null,
  };
}
