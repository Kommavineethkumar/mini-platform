import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Badge, Button, Empty, ErrorNote, Icon, IconButton, PageHead, Pill, Segmented, Skeleton } from "@mini/kit";
import { agentNames, applyFilter, dayString, dueInfo, explain, groupByColumn, indexFromY, labelKind, moveLocal } from "./core";
import type { BoardData, Column, Ctx, Filter, Task } from "./core";
import { apiFor, whoAmI } from "./api";
import { TaskSheet } from "./TaskSheet";
import { AssigneeMark } from "./parts";

const POLL_MS = 10_000;

export function Board({ ctx }: { ctx: Ctx }) {
  const api = useMemo(() => apiFor(ctx), [ctx.account, ctx.workspace, ctx.project]);
  const [data, setData] = useState<BoardData | null>(null);
  const [me, setMe] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("everyone");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ column: string; index: number } | null>(null);
  const busy = useRef(0); // writes in flight: the poll waits for them
  const dragRef = useRef<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent && (busy.current > 0 || dragRef.current)) return;
    try {
      const d = await api.board();
      if (silent && (busy.current > 0 || dragRef.current)) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (!silent) setError(explain(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
    whoAmI(ctx.account ?? "").then(setMe).catch(() => {});
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, POLL_MS);
    const onFocus = () => void load(true);
    window.addEventListener("focus", onFocus);
    const offVis = mini.on("visibility", (v) => { if (v) void load(true); });
    return () => { window.clearInterval(poll); window.removeEventListener("focus", onFocus); offVis(); };
  }, [load]);

  // a task named in the view params (from My tasks) opens its sheet once the board is there
  const wanted = useRef((mini.view.params as { task?: string } | undefined)?.task);
  useEffect(() => {
    const off = mini.on("command", (c) => {
      const t = (c as { name?: string; args?: { task?: string } }).args?.task;
      if (t) wanted.current = t;
    });
    return off;
  }, []);
  useEffect(() => {
    if (!data || !wanted.current) return;
    const id = wanted.current;
    wanted.current = undefined;
    if (data.tasks.some((t) => t.id === id)) setOpenId(id);
    else mini.ui.toast("That task is on another board. Switch to its workspace or project to open it.");
  }, [data]);

  useEffect(() => {
    if (!data) return;
    const where = [data.board.workspace?.name, data.board.project?.name].filter(Boolean).join(" · ");
    mini.ui.setTitle("Team board", where || undefined);
  }, [data?.board.workspace?.name, data?.board.project?.name]);

  const meId = me?.id ?? "";
  const can = data?.can ?? { write: false, delete: false, columns: false };
  const tasks = data?.tasks ?? [];
  const shown = useMemo(() => applyFilter(tasks, filter, meId), [tasks, filter, meId]);
  const columns = data?.board.columns ?? [];
  const groups = useMemo(() => groupByColumn(columns, shown), [columns, shown]);
  const today = dayString(new Date());
  const open = openId ? tasks.find((t) => t.id === openId) ?? null : null;

  const replaceTask = (t: Task) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...t } : x)) } : d));
  const write = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    busy.current++;
    try { return await fn(); }
    catch (e) { mini.ui.toast(explain(e)); void load(); }
    finally { busy.current--; }
  };

  // ---- adding
  const quickAdd = async (column: string, title: string): Promise<boolean> => {
    const t = title.trim();
    if (!t) return false;
    const made = await write(() => api.createTask({ title: t, column, assignee: filter === "me" && meId ? { kind: "user", id: meId } : undefined }));
    if (!made) return false;
    setData((d) => (d ? { ...d, tasks: [...d.tasks, made] } : d));
    return true;
  };

  // ---- moving
  const doMove = async (id: string, column: string, index?: number) => {
    const cur = tasks.find((t) => t.id === id);
    if (!cur || !can.write) return;
    const colTasks = groups[column] ?? [];
    // `index` counts the cards of the shown (filtered) column; map it back to the full column
    const full = (groupByColumn(columns, tasks)[column] ?? []).filter((t) => t.id !== id);
    let at = index;
    if (index !== undefined && full.length !== colTasks.filter((t) => t.id !== id).length) {
      const before = colTasks.filter((t) => t.id !== id)[index];
      at = before ? full.findIndex((t) => t.id === before.id) : full.length;
    }
    if (cur.column === column && at === undefined) return;
    setData((d) => (d ? { ...d, tasks: moveLocal(d.tasks, id, column, at) } : d));
    const done = await write(() => api.moveTask(id, column, at));
    if (done) { replaceTask(done); const name = columns.find((c) => c.id === column)?.name; if (cur.column !== column && name) mini.ui.toast(`Moved to ${name}`); }
  };

  const onKeyMove = (e: KeyboardEvent, t: Task) => {
    if (!e.altKey || !can.write) return;
    const i = columns.findIndex((c) => c.id === t.column);
    const list = groups[t.column] ?? [];
    const pos = list.findIndex((x) => x.id === t.id);
    let target: [string, number | undefined] | null = null;
    if (e.key === "ArrowRight" && i < columns.length - 1) target = [columns[i + 1]!.id, undefined];
    else if (e.key === "ArrowLeft" && i > 0) target = [columns[i - 1]!.id, undefined];
    else if (e.key === "ArrowUp" && pos > 0) target = [t.column, pos - 1];
    else if (e.key === "ArrowDown" && pos < list.length - 1) target = [t.column, pos + 1];
    if (!target) return;
    e.preventDefault();
    const id = t.id;
    void doMove(id, target[0], target[1]).then(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-task="${id}"]`)?.focus()));
  };

  // ---- drag and drop (HTML5: works with a mouse; Alt+arrows is the keyboard way)
  const startDrag = (e: DragEvent, t: Task) => {
    e.dataTransfer?.setData("text/plain", t.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    dragRef.current = t.id;
    setDrag({ id: t.id });
  };
  const endDrag = () => { dragRef.current = null; setDrag(null); setDropAt(null); };
  const overColumn = (e: DragEvent, column: string) => {
    if (!dragRef.current) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    const el = e.currentTarget as HTMLElement;
    const mids = [...el.querySelectorAll<HTMLElement>("[data-task]")]
      .filter((n) => n.dataset.task !== dragRef.current)
      .map((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; });
    const index = indexFromY(mids, e.clientY);
    setDropAt((p) => (p && p.column === column && p.index === index ? p : { column, index }));
  };
  const dropOn = (e: DragEvent, column: string) => {
    e.preventDefault();
    const id = dragRef.current;
    const at = dropAt?.column === column ? dropAt.index : undefined;
    endDrag();
    if (id) void doMove(id, column, at);
  };

  // ---- render
  const subtitle = [data?.board.workspace?.name, data?.board.project?.name].filter(Boolean).join(" · ");
  const empty = !!data && tasks.length === 0 && adding === null;

  return (
    <div class="tb mini-root">
      <div class="tb-head">
        <PageHead
          icon="kanban"
          title="Team board"
          count={data ? tasks.length : undefined}
          sub={subtitle || (error ? undefined : <Skeleton width={150} height={11} />)}
          right={can.write ? <Button kind="primary" icon="plus" onClick={() => setAdding(columns[0]?.id ?? "todo")}>New task</Button> : data ? <Pill icon="lock">View only</Pill> : undefined}
        />
        <div class="tb-bar">
          <Segmented<Filter> label="Show tasks for" value={filter} onChange={setFilter}
            items={[{ value: "everyone", label: <><Icon name="users" size={13} /> Everyone</> }, { value: "me", label: <><Icon name="user" size={13} /> Me</> }, { value: "agents", label: <><Icon name="agent" size={13} /> Agents</> }]} />
          <span class="grow" />
          {data && filter !== "everyone" && <span class="muted num">{shown.length} of {tasks.length}</span>}
          <IconButton icon="refresh" label="Refresh the board" onClick={() => void load()} />
        </div>
      </div>

      {error && !data && (
        <div class="tb-pad"><ErrorNote error={error} /><div style={{ marginTop: 10 }}><Button icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>
      )}

      {!data && !error && (
        <div class="tb-cols" aria-busy="true" aria-label="Loading the board">
          {[0, 1, 2, 3].map((i) => (
            <div class="col" key={i}><div class="col-head"><Skeleton width={70} height={12} /></div>{[0, 1].slice(0, i % 3 === 0 ? 2 : 1).map((k) => <div class="task skel" key={k}><Skeleton width="80%" height={12} /><div style={{ height: 8 }} /><Skeleton width="45%" height={10} /></div>)}</div>
          ))}
        </div>
      )}

      {data && empty && (
        <div class="tb-empty">
          <Empty icon="kanban" title="No tasks yet" sub={can.write ? "Add the first task for your team. Anyone in this workspace can pick it up, and so can an agent." : "Nothing has been added to this board yet."}
            action={can.write ? <Button kind="primary" icon="plus" onClick={() => setAdding(columns[0]?.id ?? "todo")}>New task</Button> : undefined} />
        </div>
      )}

      {data && !empty && (
        <div class="tb-cols" role="list" aria-label="Board columns">
          {columns.map((c) => (
            <ColumnView key={c.id} column={c} tasks={groups[c.id] ?? []} total={(groupByColumn(columns, tasks)[c.id] ?? []).length}
              filtered={filter !== "everyone"} today={today} selected={openId} drag={drag} dropIndex={dropAt?.column === c.id ? dropAt.index : null}
              canWrite={can.write} adding={adding === c.id} onAdd={() => setAdding(c.id)} onCloseAdd={() => setAdding(null)} onQuickAdd={(t) => quickAdd(c.id, t)}
              onOpen={(t) => setOpenId(t.id)} onDragStart={startDrag} onDragEnd={endDrag} onDragOver={(e) => overColumn(e, c.id)} onDrop={(e) => dropOn(e, c.id)} onKey={onKeyMove} />
          ))}
        </div>
      )}

      {data && open && (
        <TaskSheet key={open.id} task={open} data={data} meId={meId} api={api} today={today} agents={agentNames(tasks)}
          onClose={() => setOpenId(null)} onSaved={(t) => replaceTask(t)} onCommented={(id) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === id ? { ...x, commentCount: x.commentCount + 1 } : x)) } : d))}
          onDeleted={(id) => { setOpenId(null); setData((d) => (d ? { ...d, tasks: d.tasks.filter((x) => x.id !== id) } : d)); mini.ui.toast("Task deleted"); }} />
      )}
    </div>
  );
}

function ColumnView(p: {
  column: Column; tasks: Task[]; total: number; filtered: boolean; today: string; selected: string | null; drag: { id: string } | null; dropIndex: number | null;
  canWrite: boolean; adding: boolean; onAdd: () => void; onCloseAdd: () => void; onQuickAdd: (title: string) => Promise<boolean>;
  onOpen: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const items: preact.ComponentChildren[] = [];
  let k = 0;
  const line = <div key="drop" class="drop-line" aria-hidden="true" />;
  for (const t of p.tasks) {
    const dragged = p.drag?.id === t.id;
    if (!dragged) { if (p.dropIndex === k) items.push(line); k++; }
    items.push(<Card key={t.id} task={t} today={p.today} selected={p.selected === t.id} dragging={dragged} canWrite={p.canWrite} onOpen={p.onOpen} onDragStart={p.onDragStart} onDragEnd={p.onDragEnd} onKey={p.onKey} />);
  }
  if (p.dropIndex !== null && p.dropIndex >= k) items.push(line);
  return (
    <section class={`col${p.dropIndex !== null ? " over" : ""}`} role="listitem" aria-label={`${p.column.name}, ${p.total} ${p.total === 1 ? "task" : "tasks"}`} onDragOver={p.onDragOver} onDrop={p.onDrop}>
      <div class="col-head">
        <span class="name">{p.column.name}</span>
        <Badge>{p.filtered && p.total !== p.tasks.length ? `${p.tasks.length}/${p.total}` : p.total}</Badge>
        <span class="grow" />
        {p.canWrite && <IconButton icon="plus" label={`Add a task to ${p.column.name}`} onClick={p.onAdd} />}
      </div>
      <div class="col-body">
        {items}
        {p.tasks.length === 0 && p.dropIndex === null && !p.adding && <div class="col-empty">{p.filtered && p.total > 0 ? "None match the filter" : "No tasks"}</div>}
        {p.adding && <QuickAdd column={p.column.name} onSubmit={p.onQuickAdd} onClose={p.onCloseAdd} />}
      </div>
    </section>
  );
}

function QuickAdd({ column, onSubmit, onClose }: { column: string; onSubmit: (title: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.scrollIntoView({ block: "nearest" }); }, []);
  const submit = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const ok = await onSubmit(text);
    setSending(false);
    if (ok) { setText(""); ref.current?.focus(); }
  };
  return (
    <div class="quick">
      <input ref={ref} class="inp" value={text} aria-label={`New task in ${column}`} placeholder="Task title" maxLength={200} disabled={sending}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } else if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} />
      <div class="quick-actions">
        <Button kind="primary" size="sm" onClick={() => void submit()} disabled={!text.trim() || sending}>Add task</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}

function Card({ task, today, selected, dragging, canWrite, onOpen, onDragStart, onDragEnd, onKey }: {
  task: Task; today: string; selected: boolean; dragging: boolean; canWrite: boolean;
  onOpen: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const due = dueInfo(task.due, today);
  const who = !task.assignee ? "Unassigned" : task.assignee.kind === "agent" ? `${task.assignee.name}` : task.assignee.name;
  return (
    <button type="button" class={`task${selected ? " sel" : ""}${dragging ? " dragging" : ""}`} data-task={task.id} draggable={canWrite}
      aria-keyshortcuts={canWrite ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined}
      onClick={() => onOpen(task)} onDragStart={(e) => onDragStart(e, task)} onDragEnd={onDragEnd} onKeyDown={(e) => onKey(e, task)}>
      <span class="t-title">{task.title}</span>
      {task.labels.length > 0 && <span class="t-labels">{task.labels.map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}</span>}
      <span class="t-meta">
        <AssigneeMark task={task} />
        <span class="who">{who}</span>
        {due && <span class={`due ${due.tone}`}>{due.label}</span>}
        {task.commentCount > 0 && <span class="cc" title={`${task.commentCount} comments`}><Icon name="note" size={12} /> {task.commentCount}</span>}
      </span>
    </button>
  );
}
