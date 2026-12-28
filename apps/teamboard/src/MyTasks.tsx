import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Empty, ErrorNote, Icon, IconButton, Skeleton, inShell, useListMotion } from "@mini/kit";
import { userAddress } from "@mini/types";
import { bare, dayString, dueInfo, explain, isAssignedTo, isBotTask } from "./core";
import type { Ctx, MyTask } from "./core";
import { apiFor, whoAmI } from "./api";
import { AssigneeMark, BotRun, KeepsFocus } from "./parts";
import { openElsewhere } from "./openElsewhere";
import { onOpenRow, onSidebarActivate, publishSidebar } from "./sidebar";
import { dueGroups } from "./dueGroups";
import { DueRead, useDueRead } from "./DueRead";
import { useLiveSync } from "./live";
import { HandedOver } from "./HandedOver";
import { nameHere } from "./everywhere";
import { EverywhereList, WhereChoice, WhereNote, countEverywhere } from "./EverywhereList";
import { useEverywhere } from "./useEverywhere";
import { NewMark, useNewCommentsMine } from "./NewComments";
import { HandedToMe } from "./HandedToMe";
import { HandMany } from "./HandMany";
import { BackLine, BackToWork, HandMenu, mayLookBack, toHandMenu } from "./BackToWork";
import { keepBack, useKept } from "./backStore";
import { backParam, withShut, type Given } from "./cameBack";
import { walkRows } from "./walkRows";

const POLL_PLAIN_MS = 15_000;
const POLL_LIVE_MS = 30_000;

/** The view's first params, unless an earlier document of this view already had them. */
const firstBack = (): Given[] | null => { const view = mini.view as { params?: unknown; resume?: boolean } | undefined; return view?.resume === true ? null : backParam(view?.params); };

/** The sidebar panel: what is assigned to me, across every board in the organisation that I can read. */
export function MyTasks({ ctx }: { ctx: Ctx }) {
  const api = useMemo(() => apiFor(ctx), [ctx.account, ctx.org, ctx.workspace, ctx.project]);
  const [tasks, setTasks] = useState<MyTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quickAddUser, setQuickAddUser] = useState("");
  const reading = useDueRead();
  const [meId, setMeId] = useState("");
  const [handing, setHanding] = useState<"" | "over" | "back">("");
  /** Every task of the organisation, as "Handed to others" reads it. */
  const [everyones, setEveryones] = useState<MyTask[] | null>(null);
  const kept = useKept(ctx, meId);
  /** What was due while somebody covered, when Home sent them here to read what came of it. */
  const [due, setDue] = useState<Given[] | null>(firstBack);
  useEffect(() => { if (due) setHanding("back"); }, [due]);
  useEffect(() => mini.on("command", (c) => { const sent = c.name === "view.params" && backParam((c.args as { params?: unknown } | undefined)?.params); if (sent) setDue(sent); }), []);
  /** The line about the tasks handed over until now was seen or dismissed. */
  const putAway = () => void keepBack(ctx, meId, (was) => withShut(was, Date.now()));
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const submission = useRef(false);
  const composingInput = useRef<HTMLInputElement>();
  const finishComposition = (input: HTMLInputElement, commit: boolean) => {
    if (composingInput.current !== input) return;
    composingInput.current = undefined;
    // The finished value can arrive on compositionend before a separate input event.
    if (commit) setText(input.value);
  };

  const scope = useMemo(() => ({ active: false, ticket: 0, accessTicket: 0, confirmed: undefined as MyTask[] | undefined }), [api]);
  const [checkingScope, setCheckingScope] = useState<typeof scope>();
  useLayoutEffect(() => {
    scope.active = true;
    return () => { scope.active = false; scope.ticket++; scope.accessTicket++; };
  }, [scope]);

  const load = useCallback(async () => {
    if (!scope.active) return;
    const ticket = ++scope.ticket;
    const current = () => scope.active && ticket === scope.ticket;
    setCheckingScope(scope);
    try {
      const list = await api.orgTasks({ assignee: "me" });
      if (!current()) return;
      if (!Array.isArray(list)) throw new Error("Board received an incomplete assigned-task list.");
      scope.confirmed = list;
      setTasks(list);
      setError(null);
      void publishSidebar(list, ctx);
    } catch (e) {
      if (current()) {
        scope.confirmed = undefined;
        setError(explain(e));
      }
    } finally {
      if (current()) setCheckingScope(undefined);
    }
  }, [api, scope]);

  const refreshQuickAdd = useCallback(async () => {
    if (!scope.active) return;
    const ticket = ++scope.accessTicket;
    try {
      const [user, board] = await Promise.all([whoAmI(ctx.account ?? ""), api.board({ assignee: "me" })]);
      if (scope.active && ticket === scope.accessTicket) { setMeId(user.id); setQuickAddUser(board.can.write ? user.id : ""); }
    } catch {
      if (scope.active && ticket === scope.accessTicket) setQuickAddUser("");
    }
  }, [api, ctx.account, scope]);
  const [asked, setAsked] = useState(0);
  // My tasks everywhere (Labs): this organisation's list is the one read here, the other places' come beside it.
  const every = useEverywhere(ctx, { tasks, error, retry: () => void load() });
  const everywhere = every.where === "everywhere", hereName = everywhere ? nameHere(every.places, ctx) : "";
  const refresh = () => { void load(); void refreshQuickAdd(); setAsked(n => n + 1); if (every.on) every.refresh(); };

  // a task assigned to me, moved or finished anywhere in the organisation shows up as it happens
  const live = useLiveSync({ enabled: true, scope: { account: ctx.account, orgId: bare(ctx.org) }, onChange: () => void load() });

  useEffect(() => {
    void load();
    void refreshQuickAdd();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    const offVis = mini.on("visibility", (v) => { if (v) void load(); });
    return () => { window.removeEventListener("focus", onFocus); offVis(); };
  }, [load, refreshQuickAdd]);
  // polling stays as the safety net: slower while live events flow, and idle while the panel is hidden
  useEffect(() => {
    // No timer at all while the shell has this pane parked; the resume handlers above reload once when it is shown, then the cadence resumes.
    return mini.activeInterval(() => void load(), live ? POLL_LIVE_MS : POLL_PLAIN_MS, { resume: "never" });
  }, [load, live]);

  const reads = useNewCommentsMine(ctx, tasks, api);
  const today = dayString(new Date());
  const open = (tasks ?? []).filter((t) => !t.done);
  const checkingEmpty = checkingScope === scope && tasks !== null && open.length === 0;
  const groups = useMemo(() => dueGroups(open, today), [tasks, today]);

  // Whoever can only look at this board may still have tasks on a board they work on: the dialog says which can go.
  const canHand = open.filter((t) => isAssignedTo(t, meId) && (quickAddUser || bare(t.workspaceId) !== bare(ctx.workspace) || bare(t.projectId) !== bare(ctx.project))).length > 1;

  const listRef = useRef<HTMLDivElement>(null);
  // A task added here settles in under its heading, and the ones below make room.
  useListMotion(listRef, groups.flatMap((g) => [`sec:${g.key}`, ...g.items.map((t) => t.id)]));

  useEffect(() => { try { mini.ui?.setTitle?.("My tasks", "Board"); } catch { /* not hosted */ } }, []);

  const add = async (draft: string) => {
    const typed = draft.trim(), read = reading.of(typed), title = read?.title ?? typed;
    const assignee = userAddress(quickAddUser);
    if (!scope.active || !title || submission.current || !assignee) return;
    const previousIds = new Set((scope.confirmed ?? tasks ?? []).map(task => task.id));
    submission.current = true;
    setAdding(true);
    try {
      const created = await api.createTask({ title, assignee, ...(read ? { due: read.due } : {}) });
      if (!scope.active) return;
      const expectedTitle = title.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
      if (typeof created?.id !== "string" || !created.id.trim() || previousIds.has(created.id) ||
          created.title !== expectedTitle || created.assignee !== assignee || created.workspaceId !== bare(ctx.workspace) ||
          created.projectId !== (bare(ctx.project) || null)) {
        throw new Error("Board could not confirm this new task. Your draft is still here. Refresh My tasks before trying again.");
      }
      setText(current => current === draft ? "" : current);
      reading.reset();
      mini.ui.toast(hereName ? `Task added in ${hereName}.` : "Task added.");
      void load();
    } catch (e) { if (scope.active) mini.ui.toastError(explain(e)); }
    finally { submission.current = false; setAdding(false); }
  };

  const openTask = useCallback((t: MyTask) => {
    if (!scope.active) return false;
    return openElsewhere(ctx, t);
  }, [scope, ctx.account, ctx.org, ctx.workspace, ctx.project]);

  const openShownTask = (shown: MyTask) => {
    if (!scope.active) return;
    // The displayed row may lag an accepted refresh or remain on screen after a failed one.
    const matches = scope.confirmed?.filter(task => task.id === shown.id);
    const current = matches?.length === 1 ? matches[0] : undefined;
    if (!current || current.done || bare(current.scope.workspace.id) !== bare(shown.scope.workspace.id) ||
        bare(current.scope.project?.id) !== bare(shown.scope.project?.id)) {
      mini.ui.toastError("Board could not confirm that assignment. Refresh My tasks and try again.");
      return;
    }
    openTask(current);
  };

  // With no board open, the row of an open task comes here too.
  useEffect(() => onOpenRow((task) => mini.ui.openView({ view: "main", params: { task } })), []);
  // The shell can deliver its click back to the My Tasks pane that published the row.
  useEffect(() => onSidebarActivate(id => {
    if (!scope.active) return false;
    const workspace = bare(ctx.workspace);
    const rows = scope.confirmed?.filter(task => task.id === id);
    const task = rows?.length === 1 ? rows[0] : undefined;
    if (!workspace || !task || task.done || task.workspaceId !== workspace || bare(task.scope.workspace.id) !== workspace) {
      mini.ui.toastError("Board could not confirm that assignment. Refresh My tasks and try again.");
      return false;
    }
    return openTask(task);
  }), [scope, ctx.workspace, openTask]);

  const addWords = hereName ? `Add a task for yourself in ${hereName}` : "Add a task for yourself";
  return (
    <div class="tb mini-root panel">
      <div class="panel-head">
        {inShell() ? <h1 class="sr-only">My tasks</h1> : <span class="panel-title">My tasks</span>}
        {everywhere ? countEverywhere(every) > 0 && <Badge>{countEverywhere(every)}</Badge> : tasks && !checkingEmpty && open.length > 0 && <Badge>{open.length}</Badge>}
        <WhereChoice every={every} />
        <span class="grow" />
        <IconButton icon="refresh" label="Refresh my tasks" onClick={refresh} />
        <Button size="sm" kind="ghost" icon="kanban" title="Open the board" onClick={() => mini.ui.openView({ view: "main" })}>Board</Button>
        {!everywhere && <HandMenu onHand={canHand ? () => setHanding("over") : undefined} onBack={mayLookBack(kept, meId, everyones) ? () => setHanding("back") : undefined} />}
      </div>
      {quickAddUser && (
        <div class="panel-add">
          <input class="inp" aria-label={addWords} placeholder={addWords} value={text} maxLength={200} readOnly={adding} aria-busy={adding}
            onInput={(e) => setText((e.target as HTMLInputElement).value)}
            onCompositionStart={e => { composingInput.current = e.currentTarget; }}
            onCompositionEnd={e => finishComposition(e.currentTarget, true)} onBlur={e => finishComposition(e.currentTarget, false)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || composingInput.current === e.currentTarget || e.isComposing || e.keyCode === 229 || e.repeat) return;
              e.preventDefault();
              void add(e.currentTarget.value);
            }} />
          <DueRead read={reading.of(text)} onKeep={reading.keep} />
        </div>
      )}
      <WhereNote every={every} />
      {/* A task finished elsewhere leaves the list, and "Try again" once it worked: the keyboard that was on it goes on to what is beside it. */}
      {everywhere ? <EverywhereList every={every} ctx={ctx} today={today} /> : <KeepsFocus box={listRef} class="panel-scroll" onKeyDown={(e) => walkRows(e, listRef.current)}>
        {error && <div class="tb-pad"><ErrorNote error={tasks === null ? error : `${error} Showing your last confirmed tasks.`} /><div style={{ marginTop: "var(--sp-2)" }}><Button size="sm" icon="refresh" onClick={refresh}>Try again</Button></div></div>}
        <BackLine kept={kept} meId={meId} tasks={everyones} onShow={() => setHanding("back")} onDismiss={() => { putAway(); toHandMenu(); }} />
        {meId && open.length > 0 && <HandedToMe api={api} ctx={ctx} meId={meId} tasks={open} asked={asked} onOpen={openTask} />}
        {tasks === null && !error && <div class="panel-skel" aria-busy="true" aria-label="Loading your tasks">{[0, 1, 2].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "85%"} height={11} /><div style={{ height: 6 }} /><Skeleton width="40%" height={9} /></div>)}</div>}
        {checkingEmpty && <p class="tb-pad muted" role="status">Checking for assigned tasks…</p>}
        {tasks && !error && !checkingEmpty && open.length === 0 && <Empty icon="check"
          title={tasks.length ? "No open tasks assigned to you" : "Nothing assigned to you"}
          sub={tasks.length ? "Your completed tasks aren't shown here." : "Open tasks assigned to you on any board in this organisation show up here."} />}
        {groups.map((g) => (
          <div key={g.key}>
            <div class="sec" data-flip-key={`sec:${g.key}`}>{g.label}<Badge>{g.items.length}</Badge></div>
            {g.items.map((t) => {
              const d = dueInfo(t.due, today);
              const parent = t.scope.workspace;
              // The org-wide list can contain the same project name in two workspaces.
              const parentName = t.scope.project && typeof parent?.id === "string" && parent.id !== "" && parent.id === t.workspaceId &&
                typeof parent.name === "string" ? parent.name.trim() : "";
              return (
                <div key={t.id} data-flip-key={t.id}><button type="button" class="mine" onClick={() => openShownTask(t)}>
                  <AssigneeMark task={t} size={18} />
                  <span class="mine-main">
                    <span class="mine-title" title={t.title}>{t.title}</span>
                    <span class="mine-meta"><span class="ell">{t.scope.project?.name ?? parent?.name}{parentName && <> · {parentName}</>} · {t.columnName}</span>{d && <><span class="mine-sep"> · </span><span class={`due ${d.tone}`}>{d.label}</span></>}</span>
                  </span>
                  <NewMark taskId={t.id} by={reads} alone />
                  <Icon name="right" size={12} />
                </button>{isBotTask(t) && <BotRun taskId={t.id} />}</div>
              );
            })}
          </div>
        ))}
        {tasks !== null && <HandedOver api={api} ctx={ctx} today={today} asked={asked} onOpen={openTask} onBack={refresh} onList={setEveryones} />}
      </KeepsFocus>}
      {handing === "back" && meId && <BackToWork api={api} ctx={ctx} meId={meId} today={today} due={due} onOpen={openTask} onChanged={refresh} onSeen={putAway} onClose={() => { setHanding(""); setDue(null); toHandMenu(); }} />}
      {handing === "over" && <HandMany api={api} ctx={ctx} meId={meId} tasks={open} today={today} onChanged={refresh} onClose={() => setHanding("")} />}
    </div>
  );
}
