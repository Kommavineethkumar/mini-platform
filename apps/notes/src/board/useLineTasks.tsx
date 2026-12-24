// The task of each to-do line, said quietly at its end in Preview: the column it is in and when it is due, and a press opens it.
// A line without one offers "Make this a task" while it is pointed at or has the keyboard. In Write nothing is drawn over the
// text: the bar under the note says the same of the line the caret rests on. What Board says is asked in useOnBoard.
import { Button, Icon, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { lineOf } from "../placeView";
import { dateOf, dayOf, daysBetween, dueOf, plainWords } from "../todos/model";
import type { OnTask, Said } from "../ui/OnTasks";
import type { Mode, Ref } from "../ui/types";
import { taskLines, tasksOnLines } from "./model";
import "./lineTasks.css";

const short = (s: string) => (s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s);
/** "Due today", "was due Dec 3". */
export function dueSays(due: string, today: string): string {
  const n = daysBetween(today, due), at = dateOf(due);
  const day = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday"
    : at.toLocaleDateString(undefined, Math.abs(n) < 7 ? { weekday: "long" } : { month: "short", day: "numeric", ...(due.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  return `${n < 0 ? "was due" : "due"} ${day}`;
}
/** What a line says of its task. The date is left out when the line itself names it, unless it has gone by. */
export function lineSays(t: Pick<OnTask, "column" | "done" | "due">, words: string, today: string): { state: string; due: string | null; late: boolean } {
  const late = !t.done && !!t.due && t.due < today;
  return { state: t.column || (t.done ? "Done" : "On Board"), due: !t.done && t.due && (late || dueOf(words, today) !== t.due) ? dueSays(t.due, today) : null, late };
}

export interface LineTasks {
  /** The end of a to-do line in Preview. The same function until something it draws changes. */
  draw?: (line: number) => ComponentChildren;
  /** The line the caret rests on, in Write. */
  bar: ComponentChildren;
}

export function useLineTasks({ said, noteId, text, draft, mode, taRef, make, openTask }: {
  said: Said | null; noteId: string | null;
  /** The text Preview draws, and the text as typed. */
  text: string; draft: string; mode: Mode; taRef: Ref<HTMLTextAreaElement | null>;
  /** Add one line to Board; resolves when it is there and has been read again, or was not added. Absent where it cannot be. */
  make?: (line: number, words: string) => Promise<void>;
  openTask: (id: string) => void;
}): LineTasks {
  const today = dayOf(new Date());
  const [making, setMaking] = useState<string | null>(null);
  useEffect(() => setMaking(null), [noteId]);
  const press = useRef({ make, openTask });
  press.current = { make, openTask };
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const add = useCallback((line: number, words: string) => {
    setMaking(words);
    void press.current.make?.(line, words).finally(() => { if (live.current) setMaking(null); });
  }, []);
  const can = !!make;
  const draw = useMemo(() => {
    if (mode === "write" || !noteId || (!said && !can)) return undefined;
    const on = tasksOnLines(text, said?.on.tasks ?? [], said?.sent ?? [], today), lines = new Map(taskLines(text).map((l) => [l.line, l]));
    if (!on.size && !can) return undefined;
    return (line: number) => {
      const l = lines.get(line);
      return l ? <LineEnd task={on.get(line)} words={l.text} done={l.done} today={today} busy={making === l.text} blocked={making !== null} onMake={can ? () => add(line, l.text) : undefined} onOpen={(id) => press.current.openTask(id)} /> : null;
    };
  }, [said, text, mode, noteId, can, making, today]);

  const caret = useCaretLine(taRef, mode === "write" && !!noteId && (!!said || can), noteId);
  const bar = useMemo(() => {
    const l = caret === null ? undefined : taskLines(draft).find((x) => x.line === caret);
    if (mode !== "write" || !l) return null;
    const task = tasksOnLines(draft, said?.on.tasks ?? [], said?.sent ?? [], today).get(l.line);
    return task || (can && !l.done) ? <span class="line-task-bar"><span class="line-task-this">This line</span><LineEnd task={task} words={l.text} done={l.done} today={today} busy={making === l.text} blocked={making !== null} onMake={can ? () => add(l.line, l.text) : undefined} onOpen={(id) => press.current.openTask(id)} /></span> : null;
  }, [said, draft, caret, mode, can, making, today]);
  return { ...(draw ? { draw } : {}), bar };
}

function LineEnd({ task, words, done, today, busy, blocked, onMake, onOpen }: {
  task: OnTask | undefined; words: string; done: boolean; today: string; busy: boolean; blocked: boolean; onMake?: (() => void) | undefined; onOpen: (id: string) => void;
}) {
  const said = task && lineSays(task, words, today), shown = short(plainWords(words));
  if (!said && (done || !onMake)) return null;
  // One button for both, so the keyboard stays where it was when a line has just become a task.
  return <button type="button" class={`line-task${said ? "" : " line-task-make"}`} data-late={said?.late ? "" : undefined} data-done={task?.done ? "" : undefined} data-busy={busy ? "" : undefined}
    aria-label={said ? `On Board: ${[said.state, said.due].filter(Boolean).join(", ")}. Open “${shown}”` : busy ? `Adding “${shown}” to Board` : `Make “${shown}” a task`}
    title={said ? `Open “${short(task.title)}” on Board` : "Adds this line to Board"} aria-disabled={!said && blocked ? true : undefined}
    onClick={() => { if (task) onOpen(task.id); else if (!blocked) onMake?.(); }}>
    {busy ? <Spinner color="currentColor" label="" /> : <Icon name={task?.done ? "check" : "kanban"} size={12} />}
    <span class="line-task-words">{said ? <>{said.state}{said.due && <span class="line-task-due"> · {said.due}</span>}</> : busy ? "Adding" : "Make this a task"}</span>
  </button>;
}

const REST_MS = 250;
/** The line the caret has rested on for a moment, while the keyboard is in the text; it stays while the bar itself is used. */
function useCaretLine(taRef: Ref<HTMLTextAreaElement | null>, on: boolean, noteId: string | null): number | null {
  const [line, setLine] = useState<number | null>(null);
  useEffect(() => {
    const ta = on ? taRef.current : null;
    if (!ta) { setLine(null); return; }
    let timer = 0;
    const look = () => setLine(lineOf(ta.value, ta.selectionStart) === lineOf(ta.value, ta.selectionEnd) ? lineOf(ta.value, ta.selectionStart) : null);
    const rest = () => { if (document.activeElement !== ta) return; window.clearTimeout(timer); timer = window.setTimeout(look, REST_MS); };
    document.addEventListener("selectionchange", rest); ta.addEventListener("input", rest); ta.addEventListener("focus", rest);
    rest();
    return () => { window.clearTimeout(timer); document.removeEventListener("selectionchange", rest); ta.removeEventListener("input", rest); ta.removeEventListener("focus", rest); };
  }, [on, noteId]);
  return line;
}

/** "Finish it on Board": to-dos ticked here whose task is still open there. On a team's board only a person on the board itself finishes a task, so there it is opened. */
export function FinishOnBoard({ open, finish, reopen, show }: {
  /** The tasks still open. */
  open: readonly OnTask[];
  finish?: (ids: string[]) => Promise<{ id: string; was: string }[]>; reopen: (were: { id: string; was: string }[]) => Promise<void>; show: (id: string | null) => void;
}) {
  const [moved, setMoved] = useState<{ id: string; was: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const run = async (act: () => Promise<{ id: string; was: string }[]>) => {
    if (busy) return;
    setBusy(true);
    const next = await act();
    if (live.current) { setMoved(next); setBusy(false); }
  };
  const [one] = open, n = open.length;
  if (!finish) return one ? <span class="on-tasks"><Button kind="ghost" size="sm" title="Ticked here. Open it on Board to finish it there." onClick={() => show(n === 1 ? one.id : null)}>{n === 1 ? "Still open on Board" : `${n} still open on Board`}</Button></span> : null;
  return <span class="on-tasks" role="status">
    {n > 0 ? <Button kind="ghost" size="sm" icon="check" busy={busy} title="Ticked here, and still open on Board" onClick={() => void run(() => finish(open.map((t) => t.id)))}>{n === 1 ? "Finish it on Board" : `Finish ${n} on Board`}</Button>
      : moved.length > 0 && <><span>{moved.length === 1 ? "Finished on Board" : `Finished ${moved.length} on Board`}</span><Button kind="ghost" size="sm" busy={busy} onClick={() => void run(async () => { await reopen(moved); return []; })}>Undo</Button></>}
  </span>;
}
