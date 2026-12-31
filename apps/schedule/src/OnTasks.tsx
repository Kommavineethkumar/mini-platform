// The open event and the Board's tasks (Labs, `labsEventTasks`): "Add to a task…" (addToTask.ts), or which tasks it is on, with
// another one behind the same list. The Board is asked when the event opens and each time the person comes back, which is also how
// a task just picked there shows up; never on a timer. Without a Board that can answer, nothing shows and no room is kept for it.
// Notes and Creative have their own copies (apps/notes/src/ui/OnTasks.tsx, apps/creative/src/OnTasks.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, MenuSep, Popover, actionsHere, mayWriteHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { BOARD_APP } from "./about";
import { ADD_TO_TASK, TASK_ICON, type AddWork, type EventBack } from "./addToTask";

const ACTION = "teamboard.work.tasks.v1";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;
const LIST_WIDTH = 300;

export interface OnTask { id: string; title: string; column: string; done: boolean; assignee: string }
export interface OnBoard { tasks: OnTask[]; /** How many there are, also when fewer are listed. */ total: number }
const NONE: OnBoard = { tasks: [], total: 0 };

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** What the Board answered; no tasks for anything that is not an answer. */
export function readOnBoard(answer: unknown): OnBoard {
  const { tasks: list, total } = rec(answer);
  const tasks = (Array.isArray(list) ? list : []).map(rec).flatMap((t) => (text(t.id) && text(t.title) ? [{ id: text(t.id), title: text(t.title), column: text(t.column), done: t.done === true, assignee: text(t.assignee) }] : []));
  return tasks.length ? { tasks, total: typeof total === "number" && total > tasks.length ? total : tasks.length } : NONE;
}

/** Null when there is no Board here that knows of linked work, or that cannot be told; undefined when it is here and gave no answer. */
async function ask(back: EventBack): Promise<OnBoard | null | undefined> {
  const list = rec(await actionsHere<unknown>(mini).catch(() => null)).actions;
  if (!Array.isArray(list) || !list.some((a) => rec(a).id === ACTION)) return null;
  try { return readOnBoard(await mini.call<unknown>(ACTION, { from: "schedule", back: { eventId: back.eventId, day: back.day } })); } catch { return undefined; }
}

/** "In progress · Priya", or the column alone. A finished one says so where its column does not: a drawn tick is not read out. */
const where = (t: OnTask): string => [t.done && !/^(?:done|finished|complete)/i.test(t.column) ? "Done" : "", t.column, t.assignee].filter(Boolean).join(" · ");

export function OnTasks({ back, current, work, onShown }: {
  back: EventBack;
  /** Whether it is drawn: then the dialog's menu does not offer the same again. */
  onShown: (shown: boolean) => void;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
  /** What goes to Board, from the event as it is saved at the press; or why it cannot go, in words. */
  work: () => AddWork | string;
}) {
  const { eventId, day } = back;
  const [on, setOn] = useState<OnBoard | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const here = useRef(current); here.current = current;
  useEffect(() => {
    let turn = 0, last = 0;
    const look = () => {
      if (Date.now() - last < AGAIN_MS || !here.current()) return;
      last = Date.now();
      const mine = ++turn;
      // A Board that did not answer this time keeps what it said last.
      void ask({ eventId, day }).then((said) => { if (mine === turn && here.current()) setOn((was) => (said === undefined ? was ?? NONE : said)); });
    };
    look();
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) look(); }); } catch { /* not hosted: asked once */ }
    window.addEventListener("focus", look);
    return () => { turn++; off(); window.removeEventListener("focus", look); };
  }, [eventId, day]);
  // Board takes no link from someone whose access to the team is view only: they see the tasks that are there, and no way to add.
  const mayAdd = mayWriteHere(mini), shown = !!on && (mayAdd || on.total > 0);
  useEffect(() => { onShown(shown); return () => onShown(false); }, [shown, onShown]);
  if (!on || !shown) return null;

  const open = (params: Record<string, unknown>) => {
    setList(null); setFailure(null);
    if (!here.current()) return;
    try { mini.ui.openView({ app: BOARD_APP, view: "main", params }); } catch { setFailure("Board could not be opened. Try again."); }
  };
  const add = () => {
    const w = work();
    if (typeof w === "string") { setList(null); setFailure(w); } else open({ ...w });
  };
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    setList(list || !r ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - LIST_WIDTH - 8)), y: r.bottom + 4 });
  };
  const { tasks, total } = on, one = total === 1 ? tasks[0] : undefined;
  const words = one ? `On the Board: ${[one.title, where(one)].filter(Boolean).join(" · ")}` : `On ${total} tasks`;
  return (
    <div ref={box} class="on-tasks">
      {total === 0
        ? <Button kind="ghost" size="sm" icon={TASK_ICON} title="Add this event to a task on the Board" onClick={add}><span class="on-tasks-words">{ADD_TO_TASK}</span></Button>
        : <Button kind="ghost" size="sm" icon={TASK_ICON} title={one ? words : "Tasks on the Board that this event is on"} haspopup="menu" expanded={!!list} onClick={toggle}><span class="on-tasks-words">{words}</span></Button>}
      {list && total > 0 && (
        <Popover x={list.x} y={list.y} width={LIST_WIDTH} label="Tasks this event is on" onClose={() => setList(null)}>
          {tasks.map((t) => <MenuItem key={t.id} icon={t.done ? "check" : TASK_ICON} sub={where(t)} onClick={() => open({ task: t.id })}>{t.title}</MenuItem>)}
          {total > tasks.length && <MenuItem icon="right" onClick={() => open({})}>{`${total - tasks.length} more on the Board`}</MenuItem>}
          {mayAdd && <><MenuSep /><MenuItem icon="plus" onClick={add}>Add to another task…</MenuItem></>}
        </Popover>
      )}
      {failure && <p class="mn-said" role="alert">{failure}</p>}
    </div>
  );
}
