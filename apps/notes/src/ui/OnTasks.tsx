// Which Board tasks the open note is on: the way back from "Add to a task…" (addWork.ts), and of the tasks made of it, with "Add
// to-dos to Board…" (board/send.ts remembers those) or, on a personal board, "Send to…". A to-do whose task is finished there can be
// ticked here. The Board is asked when the note opens
// and each time the person comes back to this view, which is also how a task just picked there shows up; never on a timer. Until
// it answers, and when it does not (not installed, off, older, may not say), nothing shows and no room is kept for it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { ADD_WORK_ICON } from "../addWork";
import { finishedLines, type Sent } from "../board/model";
import { boardKey, readSent } from "../board/send";
import { BOARD_APP } from "../surface";
import { dayOf, noteName, plainWords, type Todo } from "../todos/model";

const ACTION = "teamboard.work.tasks.v1";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000;
const LIST_WIDTH = 300;

export interface OnTask { id: string; title: string; column: string; done: boolean; assignee: string; /** YYYY-MM-DD, or null: none, or a Board that does not say. */ due: string | null }
export interface OnBoard { tasks: OnTask[]; /** How many there are, also when fewer are listed. */ total: number; /** How many of all of them are finished. */ done: number }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** What the Board answered; null for no tasks and for anything that is not an answer. */
export function readOnBoard(answer: unknown): OnBoard | null {
  const { tasks: list, total, done } = rec(answer);
  const tasks = (Array.isArray(list) ? list : []).map(rec).flatMap((t) => (text(t.id) && text(t.title) ? [{ id: text(t.id), title: text(t.title), column: text(t.column), done: t.done === true, assignee: text(t.assignee), due: /^\d{4}-\d{2}-\d{2}$/.test(text(t.due)) ? text(t.due) : null }] : []));
  return tasks.length ? { tasks, total: typeof total === "number" && total > tasks.length ? total : tasks.length, done: typeof done === "number" ? done : tasks.filter((t) => t.done).length } : null;
}

export interface Said { on: OnBoard; sent: Sent[] }
async function ask(noteId: string): Promise<Said | null> {
  // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
  const list = rec(await mini.cap<unknown>("actions.invoke", "list", {}).catch(() => null)).actions;
  if (Array.isArray(list) && !list.some((a) => rec(a).id === ACTION)) return null;
  const place = mini.context, kv = { get: (key: string) => mini.kv.get(key, place?.workspace), swap: async () => false, set: async () => undefined };
  const sent = place ? await readSent({ kv }, noteId, boardKey(place)).catch(() => []) : [];
  const made = sent.flatMap((s) => (s.id ? [s.id] : [])).slice(-100);
  const on = readOnBoard(await mini.call<unknown>(ACTION, { from: "notes", back: { noteId }, ...(made.length ? { tasks: made } : {}) }));
  return on && { on, sent };
}

/** What Board says of the open note's tasks. `noteId` null: it cannot be on a task here. `look` asks again now and resolves once it is known. */
export function useOnBoard(noteId: string | null): { said: Said | null; look: () => Promise<void> } {
  const at = noteId && JSON.stringify([noteId, mini.context?.account, mini.context?.workspace, mini.context?.project]);
  const [said, setSaid] = useState<(Said & { at: string }) | null>(null);
  const now = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!noteId || !at) { now.current = async () => {}; return; }
    let turn = 0, last = 0;
    const read = () => {
      last = Date.now();
      const mine = ++turn;
      return ask(noteId).catch(() => null).then((on) => { if (mine === turn) setSaid(on && { ...on, at }); });
    };
    const look = () => { if (Date.now() - last >= AGAIN_MS) void read(); };
    now.current = read;
    let off = () => {};
    try { off = mini.onActive((active) => { if (active) look(); }); } catch { look(); /* a host that does not say */ }
    window.addEventListener("focus", look);
    return () => { turn++; off(); window.removeEventListener("focus", look); };
  }, [at]);
  const look = useRef(() => now.current()).current;
  return { said: said?.at === at ? said : null, look };
}

export function OnTasks({ noteId, said, draft, tick }: { noteId: string | null; said: Said | null; draft: string; /** Tick or untick a to-do of the note; answers why not, or null. Absent where the note cannot be changed. */ tick: Tick | undefined }) {
  if (!said || !noteId) return null;
  return <><OnTasksChip on={said.on} />{tick && <TickHere key={noteId} noteId={noteId} draft={draft} said={said} tick={tick} />}</>;
}

type Tick = (todo: Todo, done: boolean) => Promise<string | null>;
/** "Tick 2 here": the note's own to-dos that were finished on Board, through the note's own save, with a way back. */
function TickHere({ noteId, draft, said, tick }: { noteId: string; draft: string; said: Said; tick: Tick }) {
  const [ticked, setTicked] = useState<Todo[]>([]);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const over = finishedLines(draft, said.on.tasks, said.sent, dayOf(new Date())).map((l): Todo => ({ key: `${noteId}:${l.line}:${l.text}`, noteId, note: noteName(draft), line: l.line, text: l.text, shown: plainWords(l.text), due: null }));
  const change = async (list: Todo[], done: boolean) => {
    if (busy) return;
    setBusy(true);
    const went: Todo[] = [];
    let why: string | null = null;
    for (const t of list) { const no = live.current ? await tick(t, done) : null; if (no) why = no; else went.push(t); }
    if (why) mini.ui.toastError(why);
    if (!live.current) return;
    setBusy(false); setTicked(done ? went : []);
  };
  return <span class="on-tasks" role="status">
    {over.length > 0 ? <Button kind="ghost" size="sm" icon="check" busy={busy} title="Finished on the Board" onClick={() => void change(over, true)}>{over.length === 1 ? "Tick it here" : `Tick ${over.length} here`}</Button>
      : ticked.length > 0 && <><span>{ticked.length === 1 ? "Ticked here" : `Ticked ${ticked.length} here`}</span><Button kind="ghost" size="sm" busy={busy} onClick={() => void change(ticked, false)}>Undo</Button></>}
  </span>;
}

/** "In progress · Priya", or the column alone. A finished one says so where its column does not: a drawn tick is not read out. */
const where = (t: OnTask): string => [t.done && !/^(?:done|finished|complete)/i.test(t.column) ? "Done" : "", t.column, t.assignee].filter(Boolean).join(" · ");
export const openOnBoard = (params: Record<string, unknown>) => { try { mini.ui.openView({ app: BOARD_APP, view: "main", params }); } catch { mini.ui.toastError("Board could not be opened. Try again."); } };

/** The most the list under the note shows; Board has the rest. */
const LISTED = 20;
export function OnTasksChip({ on: { tasks: all, total, done } }: { on: OnBoard }) {
  const tasks = all.slice(0, LISTED);
  const box = useRef<HTMLSpanElement>(null);
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const one = total === 1 ? tasks[0] : undefined;
  if (one) {
    const words = `On the Board: ${[one.title, where(one)].filter(Boolean).join(" · ")}`;
    return <Button class="on-tasks" kind="ghost" size="sm" icon={ADD_WORK_ICON} title={words} onClick={() => openOnBoard({ task: one.id })}><span class="on-words">{words}</span></Button>;
  }
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    setList(list || !r ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - LIST_WIDTH - 8)), y: r.top - 4 });
  };
  const pick = (params: Record<string, unknown>) => { setList(null); openOnBoard(params); };
  return (
    <span ref={box} class="on-tasks">
      <Button kind="ghost" size="sm" icon={ADD_WORK_ICON} title="Tasks on the Board that this note is on" haspopup="menu" expanded={!!list} onClick={toggle}><span>{total} tasks on the Board{done === total ? ", all done" : done ? `, ${done} done` : ""}</span></Button>
      {list && (
        <Popover up x={list.x} y={list.y} width={LIST_WIDTH} label="Tasks this note is on" onClose={() => setList(null)}>
          {tasks.map((t) => <MenuItem key={t.id} icon={t.done ? "check" : ADD_WORK_ICON} sub={where(t)} onClick={() => pick({ task: t.id })}>{t.title}</MenuItem>)}
          {total > tasks.length && <MenuItem icon="right" onClick={() => pick({})}>{`${total - tasks.length} more on the Board`}</MenuItem>}
        </Popover>
      )}
    </span>
  );
}
