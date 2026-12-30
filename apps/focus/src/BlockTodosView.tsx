// The to-dos in Notes a block is for: listed under the timer when there are several, since "3 quick things" does not say which, and
// again once the block has ended. Each can be ticked in its note with one press, with a way back, and its note opened at its line.
// Notes is read when this shows and when Focus comes back into view. A to-do that is not open there any more, or that Notes does
// not know by these words, only keeps the way to its note.
import { mini } from "@mini/sdk";
import { Icon, LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { actionIds } from "./focusTasks";
import { DATED_ACTION, LOCKED, NOTES_APP, TICK_ACTION, TODOS_KEY, datedAsk, linesOf, parseTodos, tickRefused, withTick, type BlockTodo, type BlockTodos, type NoteLine, type OpenLine, type TodoRef } from "./noteTodos";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<BlockTodos | null> = { key: TODOS_KEY, parse: parseTodos, pack: (v) => v ?? undefined };
type Block = { status: string; startedAt?: string };

/** Which to-dos the current block is for, kept on this device so that it is still known when the block ends. */
export function useBlockTodos(on: boolean, workspace: string | undefined, block: Block | undefined) {
  const kept = useKept(on, workspace, KEPT), v = kept.value;
  const mine = v && block?.startedAt === v.startedAt ? v : undefined;
  return {
    /** A block was started here, for these or for none. */
    started: (answer: unknown, todos: TodoRef[] | undefined) => {
      const startedAt = (answer as { session?: { startedAt?: unknown } } | null | undefined)?.session?.startedAt;
      if (on && typeof startedAt === "string" && (todos?.length || v)) void kept.change(() => (todos?.length ? { startedAt, todos } : null));
    },
    /** One was ticked in its note, or (null) opened again. */
    ticked: (todo: TodoRef, at: NoteLine | null) => { void kept.change((was) => was && withTick(was, todo, at)); },
    running: mine && mine.todos.length > 1 && (block?.status === "active" || block?.status === "paused") ? mine : undefined,
    finished: mine && block?.status === "completed" ? mine : undefined,
  };
}

/** Keyed by its block, so another block's to-dos start fresh. */
export function BlockTodosView({ todos, workspace, disabled, onTicked }: { todos: BlockTodo[]; workspace: string; disabled: boolean; onTicked: (todo: TodoRef, at: NoteLine | null) => void }) {
  /** Where each is open in its note. */
  const [lines, setLines] = useState<(OpenLine | null)[]>([]);
  /** Notes is not installed or is turned off, so there is no note to open: a press would only be refused. */
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState<number>();
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const alive = useRef(true), turn = useRef(0), stop = useRef<AbortController>(), working = useRef(false), now = useRef(todos);
  now.current = todos;
  const mine = () => alive.current && mini.context?.workspace === workspace;
  const look = async () => {
    if (working.current || !mine()) return;
    const t = ++turn.current;
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    const found = ids?.has(DATED_ACTION) && ids.has(TICK_ACTION) ? linesOf(await mini.call<unknown>(DATED_ACTION, datedAsk(Date.now())).catch(() => null), now.current) : null;
    if (t !== turn.current || !mine()) return;
    if (ids) setGone(!ids.has(DATED_ACTION) && !ids.has(TICK_ACTION));
    if (!found) return;
    setLines(found);
    // Ticked here and open again: that was done in its note.
    now.current.forEach((x, i) => { if (x.ticked && found[i]) onTicked(x, null); });
  };
  useEffect(() => {
    alive.current = true;
    void look();
    const off = mini.on("visibility", (v: boolean) => { if (v) void look(); });
    return () => { alive.current = false; turn.current++; stop.current?.abort(); off(); };
  }, []);

  const press = async (i: number) => {
    const todo = todos[i], at = todo?.ticked ?? lines[i], done = !todo?.ticked;
    if (working.current || !todo || !at || !mine()) return;
    working.current = true; turn.current++;
    setBusy(i); setProblem(undefined);
    stop.current = new AbortController();
    try {
      const r = await mini.invokeOrWait(TICK_ACTION, { id: todo.noteId, ...at, done, expectedWorkspace: workspace }, { signal: stop.current.signal, onPending: () => { if (alive.current) setWaiting(true); } });
      if (r.status === "denied") throw r.error;
      if (alive.current) onTicked(todo, done ? at : null);
    } catch (e) { if (alive.current) setProblem(tickRefused(e, !done)); }
    working.current = false;
    if (!alive.current) return;
    setBusy(undefined); setWaiting(false);
    void look();
  };
  const openNote = (i: number) => {
    const todo = todos[i], at = todo?.ticked ? null : lines[i];
    if (todo) mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: todo.noteId, ...(at ? { todo: `${at.line}:${at.text}` } : {}) } });
  };
  const off = disabled || busy !== undefined;
  const [one] = todos;
  return <div class="task-after">
    {(waiting || problem) && <p role={problem ? "alert" : "status"}>{problem ?? "Waiting for your answer in Requests."}</p>}
    {gone && !problem && <p role="status">Notes is not installed or is turned off, so {todos.length === 1 ? "this to-do" : "these"} cannot be ticked here.</p>}
    {todos.length === 1 && one ? <>
      {one.ticked && !problem && <p><span role="status">Ticked in its note.</span> <LinkButton size="inline" disabled={off} label={`Undo, and open ${one.text} again`} onClick={() => void press(0)}>Undo</LinkButton></p>}
      <div class="actions">
        {!one.ticked && lines[0] && !lines[0].locked && <button type="button" class="sec-btn" disabled={off} title={`Tick ${one.text} in its note`} onClick={() => void press(0)}><Icon name="check" size={14} />Tick it off</button>}
        {!gone && <button type="button" class="sec-btn quiet" title={!one.ticked && lines[0]?.locked ? LOCKED : "Open this to-do in Notes"} onClick={() => openNote(0)}><Icon name="note" size={14} />Open note</button>}
      </div>
    </> : <ul class="planned-list block-todos" aria-label="What this block is for">
      {todos.map((t, i) => <li key={`${t.noteId} ${t.text}`} class={t.ticked ? "planned-row ticked" : "planned-row"}>
        <span class="planned-b"><span class="planned-t" title={t.text}>{t.text}</span>{t.ticked && <span class="planned-m" role="status">Ticked in its note</span>}</span>
        <span class="block-todo-acts">
          {(t.ticked || (lines[i] && !lines[i]?.locked)) && <LinkButton disabled={off} label={t.ticked ? `Undo, and open ${t.text} again` : `Tick off ${t.text}`} onClick={() => void press(i)}>{t.ticked ? "Undo" : "Tick it off"}</LinkButton>}
          {!gone && <LinkButton tone="muted" label={`Open the note of ${t.text}`} title={!t.ticked && lines[i]?.locked ? LOCKED : undefined} onClick={() => openNote(i)}>Open note</LinkButton>}
        </span>
      </li>)}
    </ul>}
  </div>;
}
