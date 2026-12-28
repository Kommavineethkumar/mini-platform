// A task moved from its card (useThings.tsx, taskMove.ts): the card says its new column at once, and says the old one again, with why, when
// the Board or Mini did not let it move. A notice offers the way back for a while. The move is made on the Board and nowhere on this one,
// so the board's own Undo has nothing of it. The status of a record of an app the team made goes the same way (recordMove.ts).
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Toast } from "@mini/kit";
import { codeOf, contextNow, type TaskPlace } from "./boardTasks";
import { NotSet, recordTo, setStatus, UNSET } from "./recordMove";
import { movedTo, moveTask, notMoved, unsure, type TaskColumn } from "./taskMove";
import { recordApp, thingKey, type KnownThing, type RecordThing, type TaskThing, type ThingState } from "./things";

export type MovedThing = TaskThing | RecordThing;
/** The card once its thing stands there, until it is read again. */
export const standsAt = (state: KnownThing, to: TaskColumn): KnownThing => (state.record ? recordTo(state, to) : movedTo(state, to));
/** What is said of one that was moved, and of one that was not. */
const words = (t: MovedThing) => (t.kind === "record"
  ? { icon: "grid", sub: `In ${recordApp(t)}`, moved: (to: TaskColumn) => `Now ${to.name}`, back: (to: TaskColumn) => (to.name ? `Back to ${to.name}.` : "Back to no status."), not: (e: unknown) => `It was not changed. ${e instanceof NotSet ? e.message : "Mini did not answer."}` }
  : { icon: "kanban", sub: "On the Board", moved: (to: TaskColumn) => `Moved to ${to.name}`, back: (to: TaskColumn) => `Moved back to ${to.name}.`, not: notMoved });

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
  /** Asks its app how it is. */
  again(t: MovedThing): Promise<void>;
  open(t: MovedThing): void;
  say(text: string, ok: boolean): void;
  focus(): void;
}
export interface TaskMovesNow {
  /** The tasks on their way, by the column they are going to. */
  going: ReadonlyMap<string, TaskColumn>;
  move(t: MovedThing, to: TaskColumn): void;
  notice: { at: number; node: JSX.Element } | null;
}
interface Notice { here: string; at: number; text: string; sub: string; icon: string; undo: () => void }

export function useTaskMoves(host: TaskMovesHost): TaskMovesNow {
  const live = useRef(host);
  live.current = host;
  const [going, setGoing] = useState<ReadonlyMap<string, TaskColumn>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const move = useMemo(() => {
    const busy = new Set<string>();
    const run = async (t: MovedThing, to: TaskColumn, place: Partial<TaskPlace> | null, back: boolean): Promise<void> => {
      const { at, state, say } = live.current, key = thingKey(t), was = state(key), here = () => live.current.at === at;
      if (busy.has(key) || was?.is !== "known" || !was.moves || was.moves.at === to.id) return;
      const from = was.moves.columns.find((c) => c.id === was.moves?.at) ?? (t.kind === "record" && was.moves.at === UNSET.id ? UNSET : undefined), said = words(t);
      busy.add(key);
      setNotice(null);
      setGoing((m) => new Map(m).set(key, to));
      let failed: unknown;
      try { await (t.kind === "record" ? setStatus(t, was.record?.status?.field ?? "", to.id, was.moves.at) : moveTask(t.id, to.id, was.moves.at, place)); } catch (e) { failed = e ?? new Error(""); }
      busy.delete(key);
      if (failed === undefined && here()) live.current.keep(key, standsAt(was, to));
      setGoing((m) => { const next = new Map(m); next.delete(key); return next; });
      if (failed !== undefined) { say(said.not(failed), false); if ((failed instanceof NotSet || unsure(failed) || codeOf(failed) === "conflict") && here()) await live.current.again(t); return; }
      if (back) say(said.back(to), true);
      else if (here()) setNotice({ here: at, at: Date.now(), text: said.moved(to), sub: said.sub, icon: said.icon, undo: () => { if (from) void run(t, from, place, true); } });
      if (here()) await live.current.again(t);
    };
    return (t: MovedThing, to: TaskColumn) => { if (to.there) live.current.open(t); else void run(t, to, live.current.board ?? contextNow(), false); };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice((n) => (n === notice ? null : n)), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return {
    going, move,
    notice: notice && notice.here === host.at ? { at: notice.at, node: <Toast icon={notice.icon} text={notice.text} sub={notice.sub} action="Undo" onAction={() => { setNotice(null); live.current.focus(); notice.undo(); }} onDismiss={() => setNotice(null)} /> } : null,
  };
}
