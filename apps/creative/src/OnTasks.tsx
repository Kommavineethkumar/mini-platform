// Which Board tasks the open session is on: the way back from "Add to a task…" (addToTask.ts). The Board is asked when it opens
// and each time the person comes back to this view, which is also how a task just picked there shows up; never on a timer. Until
// it answers, and when it does not (not installed, off, older, may not say), nothing shows and no room is kept for it.
// Notes has its own copy (apps/notes/src/ui/OnTasks.tsx).
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { TASK_ICON } from "./addToTask";
import type { SessionBack } from "./handoff";

const BOARD_APP = "dev.mini.teamboard";
const ACTION = "teamboard.work.tasks.v1";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;
const LIST_WIDTH = 300;

export interface OnTask { id: string; title: string; column: string; done: boolean; assignee: string }
export interface OnBoard { tasks: OnTask[]; /** How many there are, also when fewer are listed. */ total: number }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** What the Board answered; null for no tasks and for anything that is not an answer. */
export function readOnBoard(answer: unknown): OnBoard | null {
  const { tasks: list, total } = rec(answer);
  const tasks = (Array.isArray(list) ? list : []).map(rec).flatMap((t) => (text(t.id) && text(t.title) ? [{ id: text(t.id), title: text(t.title), column: text(t.column), done: t.done === true, assignee: text(t.assignee) }] : []));
  return tasks.length ? { tasks, total: typeof total === "number" && total > tasks.length ? total : tasks.length } : null;
}

async function ask(back: SessionBack): Promise<OnBoard | null> {
  // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
  const list = rec(await mini.cap<unknown>("actions.invoke", "list", {}).catch(() => null)).actions;
  if (Array.isArray(list) && !list.some((a) => rec(a).id === ACTION)) return null;
  return readOnBoard(await mini.call<unknown>(ACTION, { from: "creative", back }));
}

/** `back`: the way back to the open session, as "Add to a task…" sends it, or null while it cannot be on a task; `scope`: whose
 *  board it is on. The header and the recap show the one answer. */
export function useOnTasks(back: SessionBack | null, scope: string): OnBoard | null {
  const at = back && JSON.stringify([scope, back.session]);
  const now = useRef(back);
  now.current = back;
  const [said, setSaid] = useState<{ at: string; on: OnBoard } | null>(null);
  useEffect(() => {
    if (!at) return;
    let turn = 0, last = 0;
    const look = () => {
      if (!now.current || Date.now() - last < AGAIN_MS) return;
      last = Date.now();
      const mine = ++turn;
      ask(now.current).catch(() => null).then((on) => { if (mine === turn) setSaid(on && { at, on }); });
    };
    let off = () => {};
    try { off = mini.onActive((active) => { if (active) look(); }); } catch { look(); /* a host that does not say */ }
    window.addEventListener("focus", look);
    return () => { turn++; off(); window.removeEventListener("focus", look); };
  }, [at]);
  return said && said.at === at ? said.on : null;
}

/** "In progress · Priya", or the column alone. A finished one says so where its column does not: a drawn tick is not read out. */
const where = (t: OnTask): string => [t.done && !/^(?:done|finished|complete)/i.test(t.column) ? "Done" : "", t.column, t.assignee].filter(Boolean).join(" · ");
const open = (params: Record<string, unknown>) => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params }); } catch { mini.ui.toastError("Board could not be opened. Try again."); } };

/** A quiet line that opens a short list, which opens above it when `up`. `rows` gets what closes the list before a row acts. */
export function ListChip({ class: name = "", icon, title, words, label = title, up, rows }: {
  class?: string; icon: string; title: string; words: string; label?: string; up: boolean; rows: (pick: (run: () => void) => () => void) => ComponentChildren;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    setList(list || !r ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - LIST_WIDTH - 8)), y: up ? r.top - 4 : r.bottom + 4 });
  };
  return (
    <span ref={box} class={`on-tasks ${name}`.trim()}>
      <Button kind="ghost" size="sm" icon={icon} title={title} haspopup="menu" expanded={!!list} onClick={toggle}><span>{words}</span></Button>
      {list && <Popover up={up} x={list.x} y={list.y} width={LIST_WIDTH} label={label} onClose={() => setList(null)}>{rows((run) => () => { setList(null); run(); })}</Popover>}
    </span>
  );
}

/** `up`: its list opens above it, for the recap's foot. */
export function OnTasksChip({ on: { tasks, total }, up = false }: { on: OnBoard; up?: boolean }) {
  const one = total === 1 ? tasks[0] : undefined;
  if (one) {
    const words = `On the Board: ${[one.title, where(one)].filter(Boolean).join(" · ")}`;
    return <Button class="on-tasks" kind="ghost" size="sm" icon={TASK_ICON} title={words} onClick={() => open({ task: one.id })}><span class="on-tasks-words">{words}</span></Button>;
  }
  return (
    <ListChip icon={TASK_ICON} title="Tasks on the Board that this session is on" label="Tasks this session is on" words={`On ${total} tasks`} up={up} rows={(pick) => <>
      {tasks.map((t) => <MenuItem key={t.id} icon={t.done ? "check" : TASK_ICON} sub={where(t)} onClick={pick(() => open({ task: t.id }))}>{t.title}</MenuItem>)}
      {total > tasks.length && <MenuItem icon="right" onClick={pick(() => open({}))}>{`${total - tasks.length} more on the Board`}</MenuItem>}
    </>} />
  );
}
