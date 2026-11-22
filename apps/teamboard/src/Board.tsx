import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { userAddress } from "@mini/types";
import { Badge, Button, Empty, ErrorNote, Icon, IconButton, Kbd, PageHead, Pill, Segmented, Skeleton, inShell } from "@mini/kit";
import { FILTERABLE, GROUPABLE, agentNames, assigneeName, bare, canForce, inOrganisation, isBotTask, applyFieldFilter, applyFilter, cardFieldDefs, dayString, dueInfo, explain, fieldChoices, fieldsPatch, groupByColumn, groupTasks, indexFromY, isEmptyValue, labelKind, missingRequired, moveLocal, visibleFields } from "./core";
import type { BlockedBy, BoardData, Column, Ctx, FieldDef, FieldValues, Filter, Milestone, Person, Task, TaskGroup } from "./core";
import { apiFor, whoAmI } from "./api";
import { BoardCollaboration, BoardMentions, useBoardPresence } from "./Collaboration";
import { TaskSheet } from "./TaskSheet";
import { AssigneeMark, BlockedPill, BotRun, MilestoneBadge, RiskPills, WorkPill } from "./parts";
import { CardField, FieldControl } from "./fields";
import { BoardSettings } from "./BoardSettings";
import { ChooseTemplateCard } from "./Templates";
import { onSidebarActivate, syncSidebar } from "./sidebar";
import { PERSONAL_ME, VIEW_RUN_BUDGET_MS, declinePersonalWork, drivePersonalWork, noSwap, personalBoard, postPersonalHeld, startPersonalWork } from "./personal";
import { runPersonalTask, stopPersonalTask } from "./bots";
import type { KvStore } from "./personal";
import { agentHandoff, runBlockedReason } from "./handoff";
import type { HandoffContext } from "./handoff";
import { adjustProgress, agentGate, applyMilestone, blockedGate, canApproveRuns, leavesFirstColumnBlocked, milestoneOption, milestoneProgress, orderMilestones } from "./plan";
import type { AgentGate } from "./plan";
import { POLL_LIVE_MS, POLL_PLAIN_MS, useLiveSync } from "./live";
import { QUICK_FILTERS, applyQuick, blockedByServer, openBlockers, quickCounts, searchTasks, toggleQuick } from "./triage";
import type { Quick } from "./triage";
import { DEFAULT_PREFS, nextSort, nextView, parsePrefs, prefsKey } from "./table";
import type { Sort, ViewMode } from "./table";
import { UNDO_MS, moveAnnouncement, planUndo, undoAnnouncement, undoMessage } from "./undo";
import type { UndoMove } from "./undo";
import { keyIntent, stepIndex } from "./keys";
import { TableView } from "./TableView";
import { TimelineView } from "./TimelineView";
import { MilestoneManager, ProgressMark } from "./Milestones";
import { BlockedMoveDialog } from "./Blocked";
import { applyKind, isDecision, reviewOverdue } from "./decisions";
import type { KindFilter } from "./decisions";
import { ShareDialog, ShortcutsDialog } from "./Overlays";

const VIEW_TITLES: Record<ViewMode, string> = { board: "Board", table: "Table", timeline: "Timeline" };

/** The view's `storage.kv`, guarded by the workspace the board was opened in: a write never lands in another one. */
export function viewStore(workspace: string): KvStore {
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  return {
    get: (key) => mini.kv.get(key, workspace) as Promise<any>, set: (key, value) => mini.kv.set(key, value, workspace), delete: (key) => mini.kv.delete(key, workspace),
    // the board is one value the worker (woken by the host with no window open) writes too: every change swaps it atomically
    compareExchange: async (key, expected, replacement) => {
      let r: { swapped?: unknown } | undefined;
      try { r = await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace: workspace }); }
      catch (e) { throw noSwap(e) ? Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported", cause: e }) : e; }
      if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported" });
      return r.swapped;
    },
  };
}

/**
 * Hand a card to the Agent: its sidebar panel opens with the prompt filled in, waiting for you to send it.
 * A high risk task on an organisation board is held back until it is approved; the answer says whether it was handed over.
 */
export function runWithAgent(task: Task, board: BoardData["board"] | undefined, extra?: HandoffContext): boolean {
  const why = runBlockedReason(task, board);
  if (why) { mini.ui.toast(why); return false; }
  mini.ui.openView(agentHandoff(task, board, extra));
  mini.ui.toast("Sent to the Agent. Review the prompt, then send it.");
  return true;
}

/** A task named in view params: `{ taskId }` (deep link) or `{ task }` (My tasks). */
export function taskParam(p: unknown): string | undefined {
  const o = (p && typeof p === "object" ? p : {}) as { taskId?: unknown; task?: unknown };
  const v = typeof o.taskId === "string" && o.taskId ? o.taskId : typeof o.task === "string" && o.task ? o.task : undefined;
  return v;
}

export function Board({ ctx }: { ctx: Ctx }) {
  // in a local workspace there is no portal: the board is the personal one, kept in storage.kv on this device
  const personal = !inOrganisation(ctx);
  const local = useMemo(() => (personal ? personalBoard(viewStore(ctx.workspace), ctx) : null), [personal, ctx.workspace]);
  const api = useMemo(() => local?.api ?? apiFor(ctx), [local, ctx.account, ctx.workspace, ctx.project]);
  const [data, setData] = useState<BoardData | null>(null);
  const [me, setMe] = useState<{ id: string; name: string } | null>(personal ? PERSONAL_ME : null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("everyone");
  const [kind, setKind] = useState<KindFilter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const presenceRoom = useBoardPresence(!personal, openId);
  const [adding, setAdding] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ column: string; index: number } | null>(null);
  const [fieldFilter, setFieldFilter] = useState<{ id: string; value: string } | null>(null);
  const [groupId, setGroupId] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wantTick, setWantTick] = useState(0);
  const [quick, setQuick] = useState<Quick[]>([]);
  const [view, setView] = useState<ViewMode>(DEFAULT_PREFS.view);
  const [sort, setSort] = useState<Sort | null>(DEFAULT_PREFS.sort);
  const [undo, setUndo] = useState<UndoMove | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [msFilter, setMsFilter] = useState("");
  const [msManager, setMsManager] = useState<{ focus: string | "new" | null } | null>(null);
  // a blocked move waiting on the reader; `refused` once the portal turned down "move anyway" (the reader cannot force)
  const [held, setHeld] = useState<{ id: string; column: string; at: number | undefined; blockers: BlockedBy[]; refused?: boolean } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const stale = useRef(false); // a refresh was skipped because a write or drag was under way: do it when that ends
  const busy = useRef(0); // writes in flight: the poll waits for them
  // the shell's "My tasks" sidebar lists organisation tasks; a personal board leaves it alone
  const sync = (force = false) => (personal ? Promise.resolve() : syncSidebar(api, ctx, force));
  const dragRef = useRef<string | null>(null);

  const load = useCallback(async (silent = false) => {
    // a refresh never lands on top of a drag or a write in flight (the card would jump); it is remembered and done afterwards
    if (silent && (busy.current > 0 || dragRef.current)) { stale.current = true; return; }
    try {
      // older portals have no milestones: the board still loads without them
      const [d, ms] = await Promise.all([api.board(), api.milestones().catch(() => [] as Milestone[])]);
      if (silent && (busy.current > 0 || dragRef.current)) { stale.current = true; return; }
      stale.current = false;
      setData(d);
      setMilestones(ms);
      setSyncedAt(Date.now());
      setError(null);
    } catch (e) {
      if (!silent) setError(explain(e));
    }
  }, [api]);
  const flush = () => { if (stale.current && busy.current === 0 && !dragRef.current) void load(true); };
  // A personal board's bot tasks run on this device (an organisation board's run on their owner's devices, never from here).
  const driving = useRef(false);
  const drive = useCallback(async () => {
    if (!local || driving.current) return;
    driving.current = true;
    try { if (await drivePersonalWork(local, runPersonalTask, { stop: stopPersonalTask, budgetMs: VIEW_RUN_BUDGET_MS })) await load(true); }
    catch { /* the Agent is not here: the tasks stay queued */ }
    finally { driving.current = false; await load(true); }
  }, [local, load]);
  // the owner starts a personal task an app or an agent wrote, having read it in the sheet
  const startWork = useCallback(async (t: Task) => {
    if (!local) return;
    try { await startPersonalWork(local, t.id, runPersonalTask, stopPersonalTask, VIEW_RUN_BUDGET_MS); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);
  // a report held for my yes: posted as I read it, or the work turned down
  const postReport = useCallback(async (t: Task, text: string) => {
    if (!local) return;
    try { if (!(await postPersonalHeld(local, t.id, text))) mini.ui.toast("No report waits on this task any more."); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);
  const declineWork = useCallback(async (t: Task) => {
    if (!local) return;
    try { await declinePersonalWork(local, t.id); }
    catch (e) { setError(explain(e)); }
    finally { await load(true); }
  }, [local, load]);

  // an organisation board follows the portal's change feed through the host, so a teammate's change shows within a second
  const live = useLiveSync({
    enabled: !personal,
    scope: { account: ctx.account, orgId: bare(ctx.org), workspaceId: bare(ctx.workspace), projectId: bare(ctx.project) },
    onChange: () => void load(true),
  });

  useEffect(() => {
    void load().then(() => sync()).then(() => drive());
    if (!personal) whoAmI(ctx.account ?? "").then(setMe).catch(() => {});
    const onFocus = () => void load(true);
    window.addEventListener("focus", onFocus);
    const offVis = mini.on("visibility", (v) => { if (v) void load(true); });
    return () => { window.removeEventListener("focus", onFocus); offVis(); };
  }, [load]);
  // polling is the safety net: slower while live events are flowing, and idle while the pane is hidden
  useEffect(() => {
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void load(true); }, live ? POLL_LIVE_MS : POLL_PLAIN_MS);
    return () => window.clearInterval(poll);
  }, [load, live]);

  // the view and sort are remembered for this workspace or project
  const prefs = useMemo(() => viewStore(ctx.workspace), [ctx.workspace]);
  const prefsLoaded = useRef(false);
  useEffect(() => {
    let off = false;
    prefs.get(prefsKey(ctx)).then((raw) => { if (!off) { const p = parsePrefs(raw); setView(p.view); setSort(p.sort); } }).catch(() => {}).finally(() => { prefsLoaded.current = true; });
    return () => { off = true; };
  }, [prefs, ctx.project]);
  const savePrefs = (v: ViewMode, s: Sort | null) => { if (prefsLoaded.current) void prefs.set(prefsKey(ctx), { view: v, sort: s }).catch(() => {}); };
  const chooseView = (v: ViewMode) => { setView(v); savePrefs(v, sort); };
  const chooseSort = (key: string) => { const s = nextSort(sort, key); setSort(s); savePrefs(view, s); };

  // a task named in the view params (from My tasks) opens its sheet once the board is there
  const wanted = useRef(taskParam(mini.view.params));
  useEffect(() => {
    const off = mini.on("command", (c) => {
      const t = taskParam((c as { args?: unknown }).args);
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
    else mini.ui.toast("That task was not found on this board. It may be on another board, or deleted.");
  }, [data, wantTick]);

  // The shell shows Team board's icon and name; the live title is the view in use (where the board lives is in the head).
  const viewTitle = VIEW_TITLES[view];
  useEffect(() => { try { mini.ui?.setTitle?.(viewTitle, "Team board"); } catch { /* not hosted */ } }, [viewTitle]);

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
  const columns = data?.board.columns ?? [];
  const today = dayString(new Date());
  const doneColumn = columns[columns.length - 1]?.id;
  // search covers organisation and personal boards alike: title, notes, labels and the assignee's name
  const msSel = milestones.find((m) => m.id === msFilter);
  const effMs = msFilter === "none" || msSel ? msFilter : ""; // a milestone that was deleted stops filtering
  const searched = useMemo(
    () => applyMilestone(searchTasks(applyFieldFilter(applyKind(applyFilter(tasks, filter, meId), kind), ffDef, fieldFilter?.value ?? "", people), query), effMs),
    [tasks, filter, kind, meId, ffDef, fieldFilter?.value, people, query, effMs],
  );
  const counts = useMemo(() => quickCounts(searched, today, doneColumn), [searched, today, doneColumn]);
  const shown = useMemo(() => applyQuick(searched, quick, today, doneColumn), [searched, quick, today, doneColumn]);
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
  const filtering = filter !== "everyone" || kind !== "all" || (!!ffDef && !!fieldFilter?.value) || !!query.trim() || quick.length > 0 || !!effMs;
  const msTitles = useMemo(() => new Map(milestones.map((m) => [m.id, m.title])), [milestones]);
  const timelineMs = effMs === "none" ? [] : msSel ? [msSel] : milestones;
  const mePerson = people.find((x) => x.id === meId);
  const canApprove = !personal && canApproveRuns(can, mePerson);
  const canConfigure = !!data && (can.columns || !!can.levels?.org || !!can.levels?.workspace || !!can.levels?.project);
  const open = openId ? tasks.find((t) => t.id === openId) ?? null : null;

  const reloadMilestones = () => { api.milestones().then(setMilestones).catch(() => {}); };
  const afterSave = (t: Task) => {
    const old = tasks.find((x) => x.id === t.id);
    replaceTask(t);
    void sync(true);
    if (old && (old.column !== t.column || (old.milestoneId ?? null) !== (t.milestoneId ?? null))) reloadMilestones(); // its counts changed
  };
  const onRun = (t: Task) => {
    const why = runBlockedReason(t, data?.board);
    if (why) { setOpenId(t.id); mini.ui.toast(why); return; } // the sheet is where approval is asked for
    const ms = milestones.find((m) => m.id === t.milestoneId) ?? null;
    runWithAgent(t, data?.board, { milestone: ms, progress: ms ? milestoneProgress(ms, tasks, doneColumn) : null });
  };
  const replaceTask = (t: Task) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...t } : x)) } : d));
  const write = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    busy.current++;
    try { return await fn(); }
    catch (e) { mini.ui.toast(explain(e)); void load(); }
    finally { busy.current--; flush(); }
  };
  const say = (msg: string) => setAnnounce((p) => (p === msg ? `${msg}\u00a0` : msg));

  // ---- adding
  const quickAdd = async (column: string, title: string, values: FieldValues): Promise<boolean> => {
    const t = title.trim();
    if (!t) return false;
    const fields = fieldsPatch(shownDefs, {}, values);
    // while a task list is filtered by a field value, a new task gets that value so it does not vanish from the view
    if (ffDef && fieldFilter?.value && fieldFilter.value !== "none" && !(ffDef.id in fields) && (ffDef.type === "select" || ffDef.type === "person" || ffDef.type === "agent")) fields[ffDef.id] = fieldFilter.value;
    // …and while the list is filtered by a milestone, a new task joins it for the same reason
    const milestoneId = effMs && effMs !== "none" ? effMs : undefined;
    const made = await write(() => api.createTask({ title: t, column, assignee: filter === "me" && meId ? userAddress(meId) ?? undefined : undefined, fields: Object.keys(fields).length ? fields : undefined, milestoneId }));
    if (!made) return false;
    setData((d) => (d ? { ...d, tasks: [...d.tasks, made] } : d));
    void sync(true);
    return true;
  };

  // ---- moving
  /** Moves a card and keeps the way back: `at` counts the whole column, filters aside. */
  const applyMove = async (id: string, column: string, at: number | undefined, record = true, force = false) => {
    const cur = tasks.find((t) => t.id === id);
    if (!cur || !can.write) return;
    if (cur.column === column && at === undefined) return;
    // a blocked task leaving the first column: ask before starting it anyway (the portal would answer 409)
    if (!force && leavesFirstColumnBlocked(cur, columns, column)) { setHeld({ id, column, at, blockers: openBlockers(cur) }); return; }
    const plan = record ? planUndo(tasks, columns, id, column, at, Date.now()) : null;
    const before = tasks;
    setData((d) => (d ? { ...d, tasks: moveLocal(d.tasks, id, column, at) } : d));
    setMilestones((ms) => adjustProgress(ms, cur, column, doneColumn));
    busy.current++;
    try {
      const done = await api.moveTask(id, force ? { column, index: at, force: true } : { column, index: at });
      replaceTask(done);
      if (cur.column !== column) void sync(true);
      if (plan) { setUndo(plan); say(moveAnnouncement(plan)); }
    } catch (e) {
      const gate = blockedGate(e);
      if (gate) { setData((d) => (d ? { ...d, tasks: before } : d)); setMilestones((ms) => adjustProgress(ms, { milestoneId: cur.milestoneId, column }, cur.column, doneColumn)); setHeld({ id, column, at, blockers: gate.blockers, refused: force }); }
      else { mini.ui.toast(explain(e)); void load(); }
    } finally { busy.current--; flush(); }
  };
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
    await applyMove(id, column, at);
  };
  const undoMove = () => {
    const u = undo;
    if (!u) return;
    setUndo(null);
    say(undoAnnouncement(u));
    void applyMove(u.id, u.fromColumn, u.fromIndex, false);
  };
  // the undo bar goes by itself after eight seconds
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), Math.max(0, undo.expires - Date.now()));
    return () => window.clearTimeout(t);
  }, [undo]);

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
  const endDrag = () => { dragRef.current = null; setDrag(null); setDropAt(null); window.setTimeout(flush, 0); };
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

  // ---- keyboard: single keys while you are not typing (`keyIntent`), j and k through the tasks on screen
  const kb = useRef({ canWrite: false, canUndo: false, blocked: false, view: "board" as ViewMode });
  kb.current = { canWrite: can.write, canUndo: !!undo, blocked: !!openId || settingsOpen || helpOpen || shareOpen || !!msManager || !!held, view };
  const act = useRef<(i: string) => void>(() => {});
  act.current = (intent) => {
    if (intent === "search") { searchRef.current?.focus(); searchRef.current?.select(); }
    else if (intent === "create") setAdding(columns[0]?.id ?? "todo");
    else if (intent === "view") chooseView(nextView(view));
    else if (intent === "undo") undoMove();
    else if (intent === "help") setHelpOpen(true);
    else if (intent === "next" || intent === "prev") {
      const els = [...document.querySelectorAll<HTMLElement>("[data-task]")];
      const cur = els.findIndex((n) => n === document.activeElement || n.contains(document.activeElement));
      const to = els[stepIndex(els.length, cur, intent === "next" ? 1 : -1)];
      if (to) to.focus();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = kb.current;
      if (k.blocked || e.defaultPrevented) return;
      const intent = keyIntent(e, e.target as HTMLElement | null, k);
      if (!intent) return;
      e.preventDefault();
      act.current(intent);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // what a screen reader hears when the filters change the list (quietly: after typing settles)
  const wasFiltering = useRef(false);
  const firstCount = useRef(true);
  useEffect(() => {
    if (!data) return;
    if (firstCount.current) { firstCount.current = false; wasFiltering.current = filtering; return; }
    const t = window.setTimeout(() => {
      if (filtering) say(`${shown.length} of ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} shown`);
      else if (wasFiltering.current) say(`Filters cleared. ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} shown`);
      wasFiltering.current = filtering;
    }, 500);
    return () => window.clearTimeout(t);
  }, [shown.length, filtering]);

  // ---- render
  const subtitle = [data?.board.workspace?.name, data?.board.project?.name].filter(Boolean).join(" · ");
  const empty = !!data && tasks.length === 0 && adding === null;
  const embedded = inShell();
  const headSub = personal ? <span class="tb-personal"><Pill icon="laptop">Personal board · On this device</Pill></span> : subtitle || (error ? undefined : <Skeleton width={150} height={11} />);
  const headRight = can.write ? <Button kind="primary" icon="plus" onClick={() => setAdding(columns[0]?.id ?? "todo")}>New task</Button> : data ? <Pill icon="lock">View only</Pill> : undefined;

  return (
    <div class={`tb mini-root${embedded ? " embedded" : ""}`}>
      <div class="tb-head" data-mini-region="header" data-mini-region-label="Header">
        {embedded ? (
          <div class="tb-head-row">
            <h1 class="sr-only">Team board</h1>
            {data && <Badge>{tasks.length}</Badge>}
            <span class="tb-head-sub muted">{headSub}</span>
            {headRight}
          </div>
        ) : (
          <PageHead icon="kanban" title="Team board" count={data ? tasks.length : undefined} sub={headSub} right={headRight} />
        )}
        {!personal && <><BoardCollaboration room={presenceRoom} onOpen={setOpenId} /><BoardMentions account={ctx.account??""} org={bare(ctx.org)} onOpen={setOpenId}/></>}
        <div class="tb-bar" data-mini-region="toolbar" data-mini-region-label="Filters">
          <Segmented<Filter> label="Show tasks for" value={filter} onChange={setFilter}
            items={[{ value: "everyone", label: <><Icon name="users" size={13} /> Everyone</> }, { value: "me", label: <><Icon name="user" size={13} /> Me</> }, { value: "agents", label: <><Icon name="agent" size={13} /> Agents</> }]} />
          <Segmented<KindFilter> label="Show tasks or decisions" value={kind} onChange={setKind}
            items={[{ value: "all", label: "All" }, { value: "tasks", label: "Tasks" }, { value: "decisions", label: "Decisions" }]} />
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
          {milestones.length > 0 && (
            <span class="tb-ctl" role="group" aria-label="Milestone">
              <Icon name="flag" size={13} />
              <select class="inp sm" aria-label="Filter by milestone" value={effMs} onChange={(e) => setMsFilter((e.target as HTMLSelectElement).value)}>
                <option value="">All milestones</option>
                <option value="none">No milestone</option>
                {orderMilestones(milestones).map((m) => <option value={m.id}>{milestoneOption(m, milestoneProgress(m, tasks, doneColumn))}</option>)}
              </select>
              {msSel && (() => { const pr = milestoneProgress(msSel, tasks, doneColumn); return <ProgressMark done={pr.done} total={pr.total} />; })()}
            </span>
          )}
          {groupDefs.length > 0 && view === "board" && (
            <span class="tb-ctl" role="group" aria-label="Group cards">
              <Icon name="layers" size={13} />
              <select class="inp sm" aria-label="Group cards by" value={groupDef?.id ?? ""} onChange={(e) => setGroupId((e.target as HTMLSelectElement).value)}>
                <option value="">No grouping</option>
                {groupDefs.map((f) => <option value={f.id}>Group by {f.name}</option>)}
              </select>
            </span>
          )}
          <span class="grow" />
          <Segmented<ViewMode> label="View" value={view} onChange={chooseView}
            items={[{ value: "board", label: <><Icon name="kanban" size={13} /> Board</> }, { value: "table", label: <><Icon name="list" size={13} /> Table</> }, { value: "timeline", label: <><Icon name="cal" size={13} /> Timeline</> }]} />
        </div>
        <div class="tb-bar tb-bar2" data-mini-region="search-bar" data-mini-region-label="Search and quick filters">
          <span class="tb-ctl tb-find">
            <Icon name="search" size={13} />
            <input ref={searchRef} class="inp sm" type="search" aria-label="Search tasks" aria-keyshortcuts="/" placeholder="Search tasks" value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (query) setQuery(""); else (e.target as HTMLInputElement).blur(); } }} />
            {query && <IconButton icon="x" label="Clear search" size={12} onClick={() => { setQuery(""); searchRef.current?.focus(); }} />}
          </span>
          <span class="tb-chips" role="group" aria-label="Quick filters">
            {QUICK_FILTERS.map((q) => (
              <button type="button" key={q.id} class={`tb-chip${quick.includes(q.id) ? " on" : ""}`} aria-pressed={quick.includes(q.id)} title={q.hint} onClick={() => setQuick((c) => toggleQuick(c, q.id))}>
                {q.label} <span class="num">{counts[q.id]}</span>
              </button>
            ))}
          </span>
          <span class="grow" />
          {data && filtering && <span class="muted num tb-count">{shown.length} of {tasks.length} {tasks.length === 1 ? "task" : "tasks"}</span>}
          {data && !personal && <span class="faint tb-sync num" title={live ? "Changes from your team appear as they happen" : "Checking for changes every few seconds"}>{live ? "Live" : "Auto-refresh"}{syncedAt ? ` · ${new Date(syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}</span>}
          {data && !personal && <Button size="sm" icon="send" onClick={() => setShareOpen(true)} label="Share the board as filtered with your team">Share snapshot</Button>}
          {data && <IconButton icon="flag" label="Manage milestones" onClick={() => setMsManager({ focus: null })} />}
          <IconButton icon="keyboard" label="Keyboard shortcuts" onClick={() => setHelpOpen(true)} />
          {canConfigure && <IconButton icon="gear" label="Board settings" onClick={() => setSettingsOpen(true)} />}
          <IconButton icon="refresh" label="Refresh board" onClick={() => void load()} />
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

      {data && !empty && view === "table" && (
        <TableView tasks={shown} columns={columns} defs={shownDefs} people={people} today={today} sort={sort} canWrite={can.write} selected={openId}
          filtered={filtering} total={tasks.length} milestones={milestones} personal={personal} onSort={chooseSort} onOpen={(t) => setOpenId(t.id)} onStatus={(t, c) => void doMove(t.id, c)}
          addSlot={adding !== null ? <div class="tv-add"><QuickAdd column={columns.find((c) => c.id === adding)?.name ?? "the first column"} defs={requiredDefs} people={people} agents={agentNames(tasks, defs)} meId={meId} onSubmit={(t, v) => quickAdd(adding, t, v)} onClose={() => setAdding(null)} /></div> : undefined} />
      )}

      {data && !empty && view === "timeline" && (
        <TimelineView tasks={shown} milestones={timelineMs} columns={columns} today={today} selected={openId} filtered={filtering} total={tasks.length}
          onOpen={(t) => setOpenId(t.id)} onOpenMilestone={(m) => setMsManager({ focus: m.id })} />
      )}

      {data && !empty && view === "board" && (
        <div class="tb-cols" role="list" aria-label="Board columns" data-mini-region="columns" data-mini-region-label="Board columns">
          {columns.map((c) => (
            <ColumnView key={c.id} column={c} tasks={groups[c.id] ?? []} total={(groupByColumn(columns, tasks)[c.id] ?? []).length}
              heads={heads} cardDefs={cardDefs} people={people} msTitles={msTitles} personal={personal} requiredDefs={requiredDefs} agents={agentNames(tasks, defs)} meId={meId}
              filtered={filtering} today={today} selected={openId} drag={drag} dropIndex={dropAt?.column === c.id ? dropAt.index : null}
              canWrite={can.write} adding={adding === c.id} onAdd={() => setAdding(c.id)} onCloseAdd={() => setAdding(null)} onQuickAdd={(t, v) => quickAdd(c.id, t, v)}
              onOpen={(t) => setOpenId(t.id)} onRun={onRun} onDragStart={startDrag} onDragEnd={endDrag} onDragOver={(e) => overColumn(e, c.id)} onDrop={(e) => dropOn(e, c.id)} onKey={onKeyMove} />
          ))}
        </div>
      )}

      {data && open && (
        <TaskSheet presenceRoom={presenceRoom} key={open.id} task={open} data={data} meId={meId} api={api} today={today} agents={agentNames(tasks, defs)} milestones={milestones} canApprove={canApprove}
          onClose={() => setOpenId(null)} onSaved={afterSave} onOpenTask={setOpenId} onRunWithAgent={onRun} onBotAssigned={() => void drive()} {...(local ? { onStartWork: (t: Task) => void startWork(t), heldReport: async (t: Task) => (await local.work.held(t.id))?.text, onPostReport: (t: Task, text: string) => void postReport(t, text), onDeclineWork: (t: Task) => void declineWork(t) } : {})} onCommented={(id) => setData((d) => (d ? { ...d, tasks: d.tasks.map((x) => (x.id === id ? { ...x, commentCount: x.commentCount + 1 } : x)) } : d))}
          onDeleted={(id) => { setOpenId(null); setData((d) => (d ? { ...d, tasks: d.tasks.filter((x) => x.id !== id) } : d)); mini.ui.toast("Task deleted"); void sync(true); }} />
      )}
      {data && settingsOpen && <BoardSettings api={api} data={data} today={today} onClose={() => setSettingsOpen(false)} onSaved={() => void load()} />}
      {msManager && data && (
        <MilestoneManager milestones={milestones} tasks={tasks} doneColumn={doneColumn} api={api} canWrite={can.write} focus={msManager.focus}
          onClose={() => setMsManager(null)} onChanged={() => void load(true)} onOpenTask={(t) => { setMsManager(null); setOpenId(t.id); }} />
      )}
      {held && (
        <BlockedMoveDialog title={tasks.find((t) => t.id === held.id)?.title ?? "This task"} columnName={columns.find((c) => c.id === held.column)?.name ?? held.column} blockers={held.blockers}
          onCancel={() => setHeld(null)}
          onConfirm={canForce(can) && !held.refused ? () => { const h = held; setHeld(null); void applyMove(h.id, h.column, h.at, true, true); } : undefined} />
      )}
      {helpOpen && <ShortcutsDialog canWrite={can.write} onClose={() => setHelpOpen(false)} />}
      {data && shareOpen && !personal && (
        <ShareDialog api={api} board={data.board} shown={shown} total={tasks.length} view={view === "table" ? "table" : "board"} onClose={() => setShareOpen(false)}
          scope={{ workspaceId: data.board.workspaceId || bare(ctx.workspace), projectId: data.board.projectId || bare(ctx.project) || undefined }}
          filter={{ who: filter, query, quick, field: ffDef && fieldFilter?.value ? { name: ffDef.name, value: fieldChoices(ffDef, tasks, people).find((c) => c.value === fieldFilter.value)?.label ?? fieldFilter.value } : null }} />
      )}
      {undo && (
        <div class="tb-undo" role="group" aria-label="Undo move" key={undo.expires}>
          <span class="tb-undo-msg">{undoMessage(undo)}</span>
          <button type="button" class="tb-undo-btn" onClick={undoMove} aria-keyshortcuts="z">Undo <Kbd>Z</Kbd></button>
          <span class="tb-undo-bar" aria-hidden="true" style={{ animationDuration: `${UNDO_MS}ms` }} />
        </div>
      )}
      <div class="tb-sr" aria-live="polite" aria-atomic="true">{announce}</div>
    </div>
  );
}

function ColumnView(p: {
  column: Column; tasks: Task[]; total: number; filtered: boolean; today: string; selected: string | null; drag: { id: string } | null; dropIndex: number | null;
  heads: Map<string, TaskGroup>; cardDefs: FieldDef[]; people: Person[]; requiredDefs: FieldDef[]; agents: string[]; meId: string; msTitles: Map<string, string>; personal: boolean;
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
    items.push(<Card key={t.id} task={t} cardDefs={p.cardDefs} people={p.people} today={p.today} milestone={t.milestoneId ? p.msTitles.get(t.milestoneId) ?? null : null} personal={p.personal} selected={p.selected === t.id} dragging={dragged} canWrite={p.canWrite} onOpen={p.onOpen} onRun={p.onRun} onDragStart={p.onDragStart} onDragEnd={p.onDragEnd} onKey={p.onKey} />);
  }
  if (p.dropIndex !== null && p.dropIndex >= k) items.push(line);
  return (
    <section class={`col${p.dropIndex !== null ? " over" : ""}`} role="listitem" aria-label={`${p.column.name}, ${p.total} ${p.total === 1 ? "task" : "tasks"}`} onDragOver={p.onDragOver} onDrop={p.onDrop}>
      <div class="col-head">
        <span class="col-dot" aria-hidden="true" />
        <span class="name" title={p.column.name}>{p.column.name}</span>
        <span class="col-count num">{p.filtered && p.total !== p.tasks.length ? `${p.tasks.length}/${p.total}` : p.total}</span>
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

function Card({ task, cardDefs, people, today, milestone, personal, selected, dragging, canWrite, onOpen, onRun, onDragStart, onDragEnd, onKey }: {
  task: Task; cardDefs: FieldDef[]; people: Person[]; today: string; milestone: string | null; personal: boolean; selected: boolean; dragging: boolean; canWrite: boolean;
  onOpen: (t: Task) => void; onRun: (t: Task) => void; onDragStart: (e: DragEvent, t: Task) => void; onDragEnd: () => void; onKey: (e: KeyboardEvent, t: Task) => void;
}) {
  const due = dueInfo(task.due, today);
  const who = assigneeName(task);
  const titleId = `t-title-${task.id}`;
  const gate: AgentGate = agentGate(task, personal);
  const highRisk = task.risk === "high";
  const labels = (blockedByServer(task) ? task.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : task.labels).filter((l) => !(highRisk && l.trim().toLowerCase() === "high risk") && l.trim().toLowerCase() !== "decision");
  return (
    <div class={`task-wrap${dragging ? " dragging" : ""}`}>
    <button type="button" class={`task${selected ? " sel" : ""}${dragging ? " dragging" : ""}`} data-task={task.id} draggable={canWrite}
      aria-keyshortcuts={canWrite ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined}
      onClick={() => onOpen(task)} onDragStart={(e) => onDragStart(e, task)} onDragEnd={onDragEnd} onKeyDown={(e) => onKey(e, task)}>
      <span class="t-title" id={titleId}>{task.title}</span>
      {(labels.length > 0 || blockedByServer(task) || highRisk || isDecision(task)) && <span class="t-labels">{isDecision(task) && <Pill kind={reviewOverdue(task, today) ? "warn" : "agent"} icon="check">Decision{reviewOverdue(task, today) ? " · review due" : ""}</Pill>}<BlockedPill task={task} /><RiskPills task={task} personal={personal} />{labels.map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}</span>}
      {milestone && <MilestoneBadge title={milestone} />}
      {cardDefs.some((d) => !isEmptyValue(task.fields?.[d.id])) && <span class="t-cf">{cardDefs.map((d) => <CardField key={d.id} def={d} value={task.fields?.[d.id]} people={people} today={today} />)}</span>}
      <span class="t-meta">
        <AssigneeMark task={task} />
        <span class="who">{isBotTask(task) ? `Bot · ${who}` : who}</span>
        {task.work && <WorkPill work={task.work} />}
        {due && <span class={`due ${due.tone}`}>{due.label}</span>}
        {task.commentCount > 0 && <span class="cc" title={`${task.commentCount} comments`}><Icon name="note" size={12} /> {task.commentCount}</span>}
      </span>
    </button>
    {isBotTask(task) && <BotRun taskId={task.id} />}
    <button type="button" class="t-run" aria-label={gate === "open" ? "Run with Agent" : "Approval needed before running with Agent"} aria-describedby={titleId}
      title={gate === "open" ? "Run with Agent" : gate === "pending" ? "Approval pending" : "Needs approval before an agent runs it"} onClick={() => onRun(task)}>
      <Icon name={gate === "open" ? "agent" : "shield"} size={13} />
    </button>
    </div>
  );
}
