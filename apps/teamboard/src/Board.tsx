import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Badge, Button, Empty, ErrorNote, Icon, IconButton, PageHead, Pill, Segmented, Skeleton } from "@mini/kit";
import { FILTERABLE, GROUPABLE, agentNames, inOrganisation, applyFieldFilter, applyFilter, cardFieldDefs, dayString, dueInfo, explain, fieldChoices, fieldsPatch, groupByColumn, groupTasks, indexFromY, isEmptyValue, labelKind, missingRequired, moveLocal, visibleFields } from "./core";
import type { BoardData, Column, Ctx, FieldDef, FieldValues, Filter, Person, Task, TaskGroup } from "./core";
import { apiFor, whoAmI } from "./api";
import { TaskSheet } from "./TaskSheet";
import { AssigneeMark, BotRun } from "./parts";
import { CardField, FieldControl } from "./fields";
import { BoardSettings } from "./BoardSettings";
import { ChooseTemplateCard } from "./Templates";
import { onSidebarActivate, syncSidebar } from "./sidebar";
import { PERSONAL_ME, filterPersonal, personalApi } from "./personal";
import type { KvStore } from "./personal";
import { agentHandoff } from "./handoff";

const POLL_MS = 10_000;

/** The view's `storage.kv`, guarded by the workspace the board was opened in: a write never lands in another one. */
export function viewStore(workspace: string): KvStore {
  return { get: (key) => mini.kv.get(key, workspace) as Promise<any>, set: (key, value) => mini.kv.set(key, value, workspace) };
}

/** Hand a card to the Agent: its sidebar panel opens with the prompt filled in, waiting for you to send it. */
export function runWithAgent(task: Task, board: BoardData["board"] | undefined): void {
  mini.ui.openView(agentHandoff(task, board));
  mini.ui.toast("Sent to the Agent. Review the prompt, then send it.");
}

export function Board({ ctx }: { ctx: Ctx }) {
  // in a local workspace there is no portal: the board is the personal one, kept in storage.kv on this device
  const personal = !inOrganisation(ctx);
  const api = useMemo(() => (personal ? personalApi(viewStore(ctx.workspace), ctx) : apiFor(ctx)), [personal, ctx.account, ctx.workspace, ctx.project]);
  const [data, setData] = useState<BoardData | null>(null);
  const [me, setMe] = useState<{ id: string; name: string } | null>(personal ? PERSONAL_ME : null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("everyone");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ column: string; index: number } | null>(null);
  const [fieldFilter, setFieldFilter] = useState<{ id: string; value: string } | null>(null);
  const [groupId, setGroupId] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wantTick, setWantTick] = useState(0);
  const busy = useRef(0); // writes in flight: the poll waits for them
  // the shell's "My tasks" sidebar lists organisation tasks; a personal board leaves it alone
  const sync = (force = false) => (personal ? Promise.resolve() : syncSidebar(api, ctx, force));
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
    void load().then(() => sync());
    if (!personal) whoAmI(ctx.account ?? "").then(setMe).catch(() => {});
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
      if (t) { wanted.current = t; setWantTick((n) => n + 1); }
    });
    return off;
  }, []);
  // …and so is a task picked in the shell's sidebar
  useEffect(() => onSidebarActivate((id) => { wanted.current = id; setWantTick((n) => n + 1); }), []);
  useEffect(() => {
    if (!data || !wanted.current) return;
    const id = wanted.current;
    wanted.current = undefined;
    if (data.tasks.some((t) => t.id === id)) setOpenId(id);
    else mini.ui.toast("That task is on another board. Switch to its workspace or project to open it.");
  }, [data, wantTick]);

  useEffect(() => {
    if (!data) return;
    const where = personal ? "Personal board" : [data.board.workspace?.name, data.board.project?.name].filter(Boolean).join(" · ");
    mini.ui.setTitle("Team board", where || undefined);
  }, [data?.board.workspace?.name, data?.board.project?.name]);

  const meId = me?.id ?? "";
  const can = data?.can ?? { write: false, delete: false, columns: false };
  const tasks = data?.tasks ?? [];
  const people = data?.people ?? [];
  const defs = data?.board.fields ?? [];
  const shownDefs = visibleFields(defs);
  const filterDefs = shownDefs.filter((f) => FILTERABLE.includes(f.type));
  const groupDefs = shownDefs.filter((f) => GROUPABLE.includes(f.type));
  const ffDef = fieldFilter ? filterDefs.find((f) => f.id === fieldFilter.id) : undefined;
  const groupDef = groupDefs.find((f) => f.id === groupId);
  const cardDefs = data ? cardFieldDefs(data.board) : [];
  const requiredDefs = shownDefs.filter((f) => f.required && f.type !== "checkbox");
  const shown = useMemo(() => {
    const base = applyFieldFilter(applyFilter(tasks, filter, meId), ffDef, fieldFilter?.value ?? "", people);
    return personal && query.trim() ? filterPersonal(base, { q: query }) : base;
  }, [tasks, filter, meId, ffDef, fieldFilter?.value, people, personal, query]);
  const columns = data?.board.columns ?? [];
  const { groups, heads } = useMemo(() => {
    const g = groupByColumn(columns, shown);
    const h = new Map<string, TaskGroup>();
    if (groupDef) {
      for (const c of columns) {
        const gs = groupTasks(groupDef, g[c.id] ?? [], people);
        g[c.id] = gs.flatMap((x) => x.tasks);
        for (const x of gs) if (x.tasks[0]) h.set(x.tasks[0].id, x);
      }
    }
    return { groups: g, heads: h };
  }, [columns, shown, groupDef, people]);
  const filtering = filter !== "everyone" || (!!ffDef && !!fieldFilter?.value) || (personal && !!query.trim());
  const canConfigure = !!data && (can.columns || !!can.levels?.org || !!can.levels?.workspace || !!can.levels?.project);
  const today = dayString(new Date());
  const open = openId ? tasks.find((t) => t.id === openId) ?? null : null;

  const afterSave = (t: Task) => { replaceTask(t); void sync(true); };
  const onRun = (t: Task) => runWithAgent(t, data?.board);
  const replaceTask = (t: Task) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...t } : x)) } : d));
  const write = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    busy.current++;
    try { return await fn(); }
    catch (e) { mini.ui.toast(explain(e)); void load(); }
    finally { busy.current--; }
  };

  // ---- adding
  const quickAdd = async (column: string, title: string, values: FieldValues): Promise<boolean> => {
    const t = title.trim();
    if (!t) return false;
    const fields = fieldsPatch(shownDefs, {}, values);
    // while a task list is filtered by a field value, a new task gets that value so it does not vanish from the view
    if (ffDef && fieldFilter?.value && fieldFilter.value !== "none" && !(ffDef.id in fields) && (ffDef.type === "select" || ffDef.type === "person" || ffDef.type === "agent")) fields[ffDef.id] = fieldFilter.value;
    const made = await write(() => api.createTask({ title: t, column, assignee: filter === "me" && meId ? { kind: "user", id: meId } : undefined, fields: Object.keys(fields).length ? fields : undefined }));
    if (!made) return false;
    setData((d) => (d ? { ...d, tasks: [...d.tasks, made] } : d));
    void sync(true);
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
    if (done) { replaceTask(done); if (cur.column !== column) void sync(true); const name = columns.find((c) => c.id === column)?.name; if (cur.column !== column && name) mini.ui.toast(`Moved to ${name}`); }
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
          sub={personal ? <span class="tb-personal"><Pill icon="laptop">Personal board · On this device</Pill></span> : subtitle || (error ? undefined : <Skeleton width={150} height={11} />)}
          right={can.write ? <Button kind="primary" icon="plus" onClick={() => setAdding(columns[0]?.id ?? "todo")}>New task</Button> : data ? <Pill icon="lock">View only</Pill> : undefined}
        />
        <div class="tb-bar">
          <Segmented<Filter> label="Show tasks for" value={filter} onChange={setFilter}
            items={[{ value: "everyone", label: <><Icon name="users" size={13} /> Everyone</> }, { value: "me", label: <><Icon name="user" size={13} /> Me</> }, { value: "agents", label: <><Icon name="agent" size={13} /> Agents</> }]} />
          {filterDefs.length > 0 && (
            <span class="tb-ctl" role="group" aria-label="Filter by a field">
              <Icon name="filter" size={13} />
              <select class="inp sm" aria-label="Filter by field" value={ffDef?.id ?? ""} onChange={(e) => { const v = (e.target as HTMLSelectElement).value; setFieldFilter(v ? { id: v, value: "" } : null); }}>
                <option value="">Filter by…</option>
                {filterDefs.map((f) => <option value={f.id}>{f.name}</option>)}
              </select>
              {ffDef && (
                <select class="inp sm" aria-label={`${ffDef.name} is`} value={fieldFilter?.value ?? ""} onChange={(e) => setFieldFilter({ id: ffDef.id, value: (e.target as HTMLSelectElement).value })}>
                  <option value="">Any {ffDef.name.toLowerCase()}</option>
                  {fieldChoices(ffDef, tasks, people).map((c) => <option value={c.value}>{c.label}</option>)}
                </select>
              )}
            </span>
          )}
          {personal && (
            <span class="tb-ctl tb-find">
              <Icon name="search" size={13} />
              <input class="inp sm" type="search" aria-label="Filter tasks" placeholder="Filter tasks" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
            </span>
          )}
          {groupDefs.length > 0 && (
            <span class="tb-ctl" role="group" aria-label="Group cards">
              <Icon name="layers" size={13} />
              <select class="inp sm" aria-label="Group cards by" value={groupDef?.id ?? ""} onChange={(e) => setGroupId((e.target as HTMLSelectElement).value)}>
                <option value="">No grouping</option>
                {groupDefs.map((f) => <option value={f.id}>Group by {f.name}</option>)}
              </select>
            </span>
          )}
          <span class="grow" />
          {data && filtering && <span class="muted num">{shown.length} of {tasks.length}</span>}
          {canConfigure && <IconButton icon="gear" label="Board settings" onClick={() => setSettingsOpen(true)} />}
          <IconButton icon="refresh" label="Refresh the board" onClick={() => void load()} />
        </div>
      </div>

      {error && !data && (
        <div class="tb-pad"><ErrorNote error={error} /><div style={{ marginTop: 10 }}><Button icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>
      )}

      {data && data.board.onboarded === false && canConfigure && (
        <div class="tb-tpl"><ChooseTemplateCard api={api} board={data.board} can={can} onDone={() => void load()} /></div>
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
          <Empty icon="kanban" title="No tasks yet" sub={personal ? "Your personal board is empty. Add a task: it stays on this device, and the Agent can pick it up." : can.write ? "Add the first task for your team. Anyone in this workspace can pick it up, and so can an agent." : "Nothing has been added to this board yet."}
            action={can.write ? <Button kind="primary" icon="plus" onClick={() => setAdding(columns[0]?.id ?? "todo")}>New task</Button> : undefined} />
        </div>
      )}

      {data && !empty && (
        <div class="tb-cols" role="list" aria-label="Board columns">
          {columns.map((c) => (
            <ColumnView key={c.id} column={c} tasks={groups[c.id] ?? []} total={(groupByColumn(columns, tasks)[c.id] ?? []).length}
              heads={heads} cardDefs={cardDefs} people={people} requiredDefs={requiredDefs} agents={agentNames(tasks, defs)} meId={meId}
              filtered={filtering} today={today} selected={openId} drag={drag} dropIndex={dropAt?.column === c.id ? dropAt.index : null}
              canWrite={can.write} adding={adding === c.id} onAdd={() => setAdding(c.id)} onCloseAdd={() => setAdding(null)} onQuickAdd={(t, v) => quickAdd(c.id, t, v)}
              onOpen={(t) => setOpenId(t.id)} onRun={onRun} onDragStart={startDrag} onDragEnd={endDrag} onDragOver={(e) => overColumn(e, c.id)} onDrop={(e) => dropOn(e, c.id)} onKey={onKeyMove} />
          ))}
        </div>
      )}

      {data && open && (
        <TaskSheet key={open.id} task={open} data={data} meId={meId} api={api} today={today} agents={agentNames(tasks, defs)}
          onClose={() => setOpenId(null)} onSaved={afterSave} onRunWithAgent={onRun} onCommented={(id) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === id ? { ...x, commentCount: x.commentCount + 1 } : x)) } : d))}
          onDeleted={(id) => { setOpenId(null); setData((d) => (d ? { ...d, tasks: d.tasks.filter((x) => x.id !== id) } : d)); mini.ui.toast("Task deleted"); void sync(true); }} />
      )}
      {data && settingsOpen && <BoardSettings api={api} data={data} today={today} onClose={() => setSettingsOpen(false)} onSaved={() => void load()} />}
    </div>
  );
}

function ColumnView(p: {
  column: Column; tasks: Task[]; total: number; filtered: boolean; today: string; selected: string | null; drag: { id: string } | null; dropIndex: number | null;
  heads: Map<string, TaskGroup>; cardDefs: FieldDef[]; people: Person[]; requiredDefs: FieldDef[]; agents: string[]; meId: string;
  canWrite: boolean; adding: boolean; onAdd: () => void; onCloseAdd: () => void; onQuickAdd: (title: string, values: FieldValues) => Promise<boolean>;
  onOpen: (t: Task) => void; onRun: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const items: preact.ComponentChildren[] = [];
  let k = 0;
  const line = <div key="drop" class="drop-line" aria-hidden="true" />;
  for (const t of p.tasks) {
    const dragged = p.drag?.id === t.id;
    const head = p.heads.get(t.id);
    if (head) items.push(<div key={`g-${head.key}`} class="grp-h"><span>{head.label}</span><span class="num">{head.tasks.length}</span></div>);
    if (!dragged) { if (p.dropIndex === k) items.push(line); k++; }
    items.push(<Card key={t.id} task={t} cardDefs={p.cardDefs} people={p.people} today={p.today} selected={p.selected === t.id} dragging={dragged} canWrite={p.canWrite} onOpen={p.onOpen} onRun={p.onRun} onDragStart={p.onDragStart} onDragEnd={p.onDragEnd} onKey={p.onKey} />);
  }
  if (p.dropIndex !== null && p.dropIndex >= k) items.push(line);
  return (
    <section class={`col${p.dropIndex !== null ? " over" : ""}`} role="listitem" aria-label={`${p.column.name}, ${p.total} ${p.total === 1 ? "task" : "tasks"}`} onDragOver={p.onDragOver} onDrop={p.onDrop}>
      <div class="col-head">
        <span class="name" title={p.column.name}>{p.column.name}</span>
        <Badge>{p.filtered && p.total !== p.tasks.length ? `${p.tasks.length}/${p.total}` : p.total}</Badge>
        <span class="grow" />
        {p.canWrite && <IconButton icon="plus" label={`Add a task to ${p.column.name}`} onClick={p.onAdd} />}
      </div>
      <div class="col-body">
        {items}
        {p.tasks.length === 0 && p.dropIndex === null && !p.adding && <div class="col-empty">{p.filtered && p.total > 0 ? "None match the filter" : "No tasks"}</div>}
        {p.adding && <QuickAdd column={p.column.name} defs={p.requiredDefs} people={p.people} agents={p.agents} meId={p.meId} onSubmit={p.onQuickAdd} onClose={p.onCloseAdd} />}
      </div>
    </section>
  );
}

function QuickAdd({ column, defs, people, agents, meId, onSubmit, onClose }: {
  column: string; defs: FieldDef[]; people: Person[]; agents: string[]; meId: string; onSubmit: (title: string, values: FieldValues) => Promise<boolean>; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [values, setValues] = useState<FieldValues>({});
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.scrollIntoView({ block: "nearest" }); }, []);
  const missing = missingRequired(defs, values);
  const ready = !!text.trim() && missing.length === 0;
  const submit = async () => {
    if (!ready || sending) return;
    setSending(true);
    const ok = await onSubmit(text, values);
    setSending(false);
    if (ok) { setText(""); setValues({}); ref.current?.focus(); }
  };
  return (
    <div class="quick">
      <input ref={ref} class="inp" value={text} aria-label={`New task in ${column}`} placeholder="Task title" maxLength={200} disabled={sending}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } else if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} />
      {defs.map((d) => {
        const id = `qa-${column}-${d.id}`.replace(/\s+/g, "_");
        return (
          <div class="quick-f" key={d.id}>
            <label id={`${id}-l`} for={id} class="lbl">{d.name} <span class="req" aria-label="required">*</span></label>
            <FieldControl def={d} value={values[d.id]} onChange={(v) => setValues((cur) => ({ ...cur, [d.id]: v }))} people={people} agents={agents} meId={meId} id={id} disabled={sending} />
          </div>
        );
      })}
      <div class="quick-actions">
        <Button kind="primary" size="sm" onClick={() => void submit()} disabled={!ready || sending} label={missing.length ? `Fill in ${missing.map((m) => m.name).join(", ")} first` : undefined}>Add task</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}

function Card({ task, cardDefs, people, today, selected, dragging, canWrite, onOpen, onRun, onDragStart, onDragEnd, onKey }: {
  task: Task; cardDefs: FieldDef[]; people: Person[]; today: string; selected: boolean; dragging: boolean; canWrite: boolean;
  onOpen: (t: Task) => void; onRun: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const due = dueInfo(task.due, today);
  const who = !task.assignee ? "Unassigned" : task.assignee.kind === "agent" ? `${task.assignee.name}` : task.assignee.name;
  const titleId = `t-title-${task.id}`;
  return (
    <div class={`task-wrap${dragging ? " dragging" : ""}`}>
    <button type="button" class={`task${selected ? " sel" : ""}${dragging ? " dragging" : ""}`} data-task={task.id} draggable={canWrite}
      aria-keyshortcuts={canWrite ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined}
      onClick={() => onOpen(task)} onDragStart={(e) => onDragStart(e, task)} onDragEnd={onDragEnd} onKeyDown={(e) => onKey(e, task)}>
      <span class="t-title" id={titleId}>{task.title}</span>
      {task.labels.length > 0 && <span class="t-labels">{task.labels.map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}</span>}
      {cardDefs.some((d) => !isEmptyValue(task.fields?.[d.id])) && <span class="t-cf">{cardDefs.map((d) => <CardField key={d.id} def={d} value={task.fields?.[d.id]} people={people} today={today} />)}</span>}
      <span class="t-meta">
        <AssigneeMark task={task} />
        <span class="who">{task.assignee?.kind === "agent" ? `Bot · ${who}` : who}</span>
        {due && <span class={`due ${due.tone}`}>{due.label}</span>}
        {task.commentCount > 0 && <span class="cc" title={`${task.commentCount} comments`}><Icon name="note" size={12} /> {task.commentCount}</span>}
      </span>
    </button>
    {task.assignee?.kind === "agent" && <BotRun taskId={task.id} />}
    <button type="button" class="t-run" aria-label="Run with Agent" aria-describedby={titleId} title="Run with Agent" onClick={() => onRun(task)}>
      <Icon name="agent" size={13} />
    </button>
    </div>
  );
}
