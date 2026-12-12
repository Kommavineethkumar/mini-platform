// A6 Recipes: gallery with categories, recipe detail (inputs, run), editor, routines with next run and history.
import { Button, Card, Dialog, Empty, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, Popover, Segmented, Skeleton, Tabs, Toggle, inShell } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Mode, type Recipe, CATEGORIES, KEY, isHeartbeat, MODE_INFO, describeSchedule, deviceTzOffset, deviceZone, formatWhen, isZoned, runFailure } from "../core";
import { type DeletedRoutine, NOTES_APP, type RoutineRow, api, explain } from "./api";
import { Detail } from "./Detail";
import { Editor } from "./Editor";
import { HeartbeatSheet } from "./Heartbeat";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { AppTiles, StatusPill, useData } from "./parts";
import { RoutineSheet } from "./RoutineSheet";
import { useSidebarRows } from "./sidebarRows";

type Tab = "recipes" | "routines";
/** The label of the Undo button on the toast after a routine is deleted; the shell sends it back as `command toast.action`. */
export const UNDO = "Undo";
type Panel =
  | { kind: "none" }
  | { kind: "detail"; id: string; inputs?: Record<string, string> }
  | { kind: "edit"; id?: string }
  | { kind: "routine"; recipeId: string; routineId?: string; inputs?: Record<string, string> }
  | { kind: "heartbeat"; routineId?: string; chat?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: Mode };

/** What another app (Bot Studio, the Portal, the Agent's run view) hands over when it opens Recipes. */
type Params = { inputs?: Record<string, string>; recipeId?: string; tab?: Tab; routineId?: string; conversationId?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: unknown };
type BotPreset = { chat: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: Mode };
const botPreset = (p: Params & { conversationId: string }): BotPreset => ({
  chat: p.conversationId, bot: p.bot, label: p.label, prompt: p.prompt, schedule: p.schedule,
  ...(p.mode === "read" || p.mode === "ask" || p.mode === "full" ? { mode: p.mode } : {}),
});

export function App() {
  const d = useData();
  const refresh = useRef(d.refresh);
  refresh.current = d.refresh;
  const params = (mini.view.params ?? {}) as Params;
  const [tab, setTab] = useState<Tab>(params.tab === "routines" ? "routines" : "recipes");
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");
  const [panel, setPanel] = useState<Panel>(params.recipeId ? { kind: "detail", id: params.recipeId, inputs: params.inputs } : params.conversationId ? { kind: "heartbeat", ...botPreset({ ...params, conversationId: params.conversationId }) } : { kind: "none" });
  const [pendingBot, setPendingBot] = useState<BotPreset | null>(null);
  const [open, paintOpen] = useState<string | null>(params.routineId ?? null);
  const historyVersion = useRef(0);
  const setOpen = (id: string | null) => { historyVersion.current++; paintOpen(id); };
  const [compact, setCompact] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // The routine deleted last from its row, for the toast's Undo (flow AGT-64). Only the latest delete can be undone, once.
  const deleted = useRef<DeletedRoutine | null>(null);
  const undoDelete = async () => {
    const d = deleted.current;
    if (!d) return;
    deleted.current = null;
    try {
      await api.restoreRoutine(d);
      mini.ui.toast(`Restored “${d.routine.label}”`);
      setTab("routines");
    } catch (e) {
      mini.ui.toastError(`Could not restore “${d.routine.label}”: ${explain(e)}`);
    }
    await refresh.current();
  };
  const undoRef = useRef(undoDelete);
  undoRef.current = undoDelete;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const next = e!.contentRect.width < 640;
      setCompact((prev) => (prev === next ? prev : next));
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const off = mini.on("command", (c) => {
      const args = (c?.args ?? {}) as Params & { params?: Params };
      const a = args.params ?? args;
      if (c?.name === "view.params" && a.conversationId) {
        const next = botPreset({ ...a, conversationId: a.conversationId });
        setPanel((current) => {
          if (current.kind === "none") return { kind: "heartbeat", ...next };
          setPendingBot(next);
          return current;
        });
      }
      if (c?.name === "view.params" && a.recipeId) {
        // "Open in Recipes" right after the Agent saved it: the list this view holds may not have it yet.
        void refresh.current();
        setPanel({ kind: "detail", id: a.recipeId, inputs: a.inputs });
      } else if (c?.name === "view.params" && a.inputs) {
        setPanel((current) => current.kind === "detail" ? { ...current, inputs: a.inputs } : current);
      }
      if (c?.name === "view.params" && a.tab) setTab(a.tab);
      if (c?.name === "view.params" && a.routineId) setOpen(a.routineId);
      if (c?.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO) void undoRef.current();
    });
    return () => { ro.disconnect(); off(); };
  }, []);

  // A recipe's row in Mini's sidebar (flow TAB-30) opens it here, as "Open in Recipes" does.
  useSidebarRows((recipeId) => {
    void refresh.current();
    setTab("recipes");
    setPanel({ kind: "detail", id: recipeId });
  });

  // The device's time zone is kept so routines made without one (by the agent, the CLI) still fire at local times.
  useEffect(() => {
    const tzOffsetMinutes = deviceTzOffset();
    const timeZone = deviceZone();
    void mini.kv.get<{ tzOffsetMinutes?: number; timeZone?: string }>(KEY.device)
      .catch(() => null)
      .then((cur) => {
        if (cur && cur.tzOffsetMinutes === tzOffsetMinutes && (cur.timeZone ?? undefined) === timeZone) return;
        return mini.kv.set(KEY.device, { tzOffsetMinutes, ...(timeZone ? { timeZone } : {}), at: Date.now() });
      })
      .catch(() => {});
  }, []);

  const routinesByRecipe = useMemo(() => {
    const m = new Map<string, RoutineRow[]>();
    for (const r of d.routines ?? []) {
      let list = m.get(r.recipeId);
      if (!list) { list = []; m.set(r.recipeId, list); }
      list.push(r);
    }
    return m;
  }, [d.routines]);

  const shown = useMemo(() => {
    let l = d.recipes ?? [];
    if (cat === "mine") l = l.filter((r) => !r.builtin);
    else if (cat !== "all") l = l.filter((r) => r.category === cat);
    const s = q.trim().toLowerCase();
    if (s) l = l.filter((r) => `${r.title} ${r.description}`.toLowerCase().includes(s));
    return l;
  }, [d.recipes, cat, q]);

  const find = (id: string) => d.recipes?.find((r) => r.id === id);
  // The shell names the app; the title reports what is open: the recipe or routine in a panel, else the tab.
  const activeTitle = activeContext(panel, tab, d.recipes ?? [], d.routines ?? []);
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Recipes"); } catch { /* not hosted */ } }, [activeTitle]);
  const tz = deviceTzOffset();
  const close = () => {
    setPanel(pendingBot ? { kind: "heartbeat", ...pendingBot } : { kind: "none" });
    setPendingBot(null);
  };

  // The bar knows the pane: a dry run of running a recipe or a routine, or pausing or resuming one, drawn from what the view
  // already holds (BarDryRun.tsx). It reads nothing, runs nothing and changes no tab or panel.
  const dryRun = useBarDryRun(() => ({
    recipes: d.recipes, routines: d.routines, actions: d.actions,
    openRecipeId: panel.kind === "detail" ? panel.id : panel.kind === "routine" ? panel.recipeId : panel.kind === "edit" ? panel.id ?? null : null,
    openRoutineId: (panel.kind === "routine" || panel.kind === "heartbeat" ? panel.routineId : undefined) ?? open,
    now: Date.now(), tz: deviceTzOffset(),
  }));
  const dryRecipe = dryRun?.target?.recipe ?? null;
  const dryRoutine = dryRun?.target?.routine ?? null;

  const embedded = inShell();
  const newButton = <Button kind="primary" icon="plus" onClick={() => setPanel({ kind: "edit" })}>New</Button>;
  const tabs = <Tabs<Tab> value={tab} onChange={setTab} items={[{ value: "recipes", label: "Recipes" }, { value: "routines", label: <>Routines{d.routines?.length ? <span class="rc-sub"> {d.routines.length}</span> : null}</> }]} />;

  return (
    <div ref={rootRef} class={`rc mini-root${embedded ? " embedded" : ""}${compact ? " compact" : ""}${dryRun ? " dry" : ""}`}>
      <div class="rc-scroll">
        <div class="rc-page">
          {embedded ? (
            <div class="rc-head" data-mini-region="header" data-mini-region-label="Header">{tabs}<span class="grow" />{newButton}</div>
          ) : (
            <>
              <PageHead icon="wand" title="Recipes" count={d.recipes?.length ?? undefined}
                sub="Reusable tasks for your agent and apps, and routines that run them on a schedule."
                right={newButton} />
              {tabs}
            </>
          )}

          {tab === "recipes" ? (
            <>
              <div class="rc-bar" data-mini-region="toolbar" data-mini-region-label="Category and search">
                <Segmented label="Category" value={cat} onChange={setCat} items={CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
                <span class="grow" />
                <Field value={q} onInput={setQ} placeholder="Search recipes" icon="search" width={compact ? "100%" : 220} />
              </div>
              {d.error && <ErrorNote error={d.error} />}
              {d.recipes === null ? (
                <div class="rc-grid" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2, 3].map((i) => <Card key={i}><Skeleton width="40%" height={12} /><div style={{ height: 10 }} /><Skeleton height={9} /><div style={{ height: 6 }} /><Skeleton width="70%" height={9} /></Card>)}</div>
              ) : shown.length === 0 ? (
                <Empty icon={q ? "search" : "wand"} title={q ? "No matches" : cat === "mine" ? "No recipes of your own yet" : "Nothing here"} sub={q ? `No recipe mentions “${q.trim()}”.` : "Make one from a task you repeat: give it inputs, steps and a prompt."}
                  action={<Button icon="plus" onClick={() => setPanel({ kind: "edit" })}>New recipe</Button>} />
              ) : (
                <div class="rc-grid" data-mini-region="recipe-grid" data-mini-region-label="Recipes">
                  {shown.map((r) => <RecipeCard key={r.id} r={r} routines={routinesByRecipe.get(r.id) ?? []} installed={d.installed} tz={tz} dry={dryRecipe === r.id}
                    onOpen={() => setPanel({ kind: "detail", id: r.id })} />)}
                </div>
              )}
            </>
          ) : (
            <Routines rows={d.routines} error={d.routineError} recipes={d.recipes ?? []} open={open} setOpen={setOpen} historyVersion={historyVersion} tz={tz} refresh={d.refresh} dry={dryRoutine}
              onEdit={(r) => {
                // A note's schedule is changed where the note is: its copy, inputs and time are set from the note's run block.
                if (r.note) mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: r.note.noteId } });
                else setPanel(isHeartbeat(r) ? { kind: "heartbeat", routineId: r.id } : { kind: "routine", recipeId: r.recipeId, routineId: r.id });
              }}
              onNew={() => setTab("recipes")} onHeartbeat={() => setPanel({ kind: "heartbeat" })}
              onDeleted={(d) => { deleted.current = d; mini.ui.toast(`Deleted “${d.routine.label}”`, UNDO); }} />
          )}
        </div>
      </div>

      {dryRun && <BarDryRunView run={dryRun.run} />}
      {pendingBot && <div role="status">A bot schedule is waiting. Close the current panel to open it.</div>}
      {panel.kind === "detail" && find(panel.id) && (
        <Detail key={panel.id} recipe={find(panel.id)!} presetInputs={panel.inputs} installed={d.installed} onClose={close}
          onEdit={() => setPanel({ kind: "edit", id: panel.id })}
          onRoutine={(inputs) => setPanel({ kind: "routine", recipeId: panel.id, inputs })} />
      )}
      {panel.kind === "edit" && (
        <Editor key={panel.id ?? "new"} recipe={panel.id ? find(panel.id) : undefined} actions={d.actions} routines={d.routines ?? []} onClose={close}
          onDeleted={() => { void d.refresh(); setPanel(current => current === panel ? { kind: "none" } : current); }}
          onSaved={(r) => { void d.refresh(); setPanel(current => current === panel ? { kind: "detail", id: r.id } : current); }} />
      )}
      {panel.kind === "heartbeat" && (
        <HeartbeatSheet key={panel.routineId ?? panel.chat ?? "new"} routine={d.routines?.find((x) => x.id === panel.routineId)} presetChat={panel.chat} bot={panel.bot === true} initialLabel={panel.label} initialPrompt={panel.prompt} initialSchedule={panel.schedule} initialMode={panel.mode}
          onClose={close} onSaved={() => { void d.refresh(); setTab("routines"); }} />
      )}
      {panel.kind === "routine" && find(panel.recipeId) && (
        <RoutineSheet key={panel.routineId ?? "new"} recipe={find(panel.recipeId)!} routine={d.routines?.find((x) => x.id === panel.routineId)} presetInputs={panel.inputs}
          actions={d.actions} installed={d.installed} onClose={close} onSaved={() => { void d.refresh(); setTab("routines"); }} />
      )}
    </div>
  );
}

function RecipeCard({ r, routines, installed, tz, dry, onOpen }: { r: Recipe; routines: RoutineRow[]; installed: Set<string>; tz: number; dry?: boolean; onOpen: () => void }) {
  const active = routines.find((x) => x.enabled);
  return (
    <div class={`card rc-card${dry ? " dry-mark" : ""}`} role="button" tabIndex={0} aria-label={`${r.title}. ${r.description}`} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <AppTiles recipe={r} installed={installed} />
        <span style={{ flex: 1 }} />
        <span class={`rc-kind${active ? " routine" : ""}`}>{active ? "Routine" : r.builtin ? "Sample" : "Yours"}</span>
      </div>
      <div class="title">{r.title}</div>
      <div class="desc">{r.description || "No description."}</div>
      <div class="meta">
        <span><Icon name="clock" size={11} />{active ? (active.host?.nextAt ? `Next ${formatWhen(active.host.nextAt, tz, Date.now())}` : describeSchedule(active.schedule)) : "On demand"}</span>
        <span><Icon name="shield" size={11} />{MODE_INFO[r.mode].label}</span>
        {r.steps.length > 0 && <span><Icon name="list" size={11} />{r.steps.length} {r.steps.length === 1 ? "step" : "steps"}</span>}
      </div>
      <div class="acts">
        {/* One button: the whole card opens the recipe too, where it can be tried or set to run. */}
        <Button size="sm" kind="primary" onClick={(e) => { e.stopPropagation(); onOpen(); }}>Open</Button>
      </div>
    </div>
  );
}

const MENU_WIDTH = 220;

function Routines({ rows, error, recipes, open, setOpen, historyVersion, tz, refresh, dry, onEdit, onNew, onHeartbeat, onDeleted }: {
  rows: RoutineRow[] | null; error: string | null; recipes: Recipe[]; open: string | null; setOpen: (id: string | null) => void; historyVersion: { current: number }; tz: number; refresh: () => Promise<void>; dry: string | null; onEdit: (r: RoutineRow) => void; onNew: () => void; onHeartbeat: () => void; onDeleted: (d: DeletedRoutine) => void;
}) {
  const running = useRef(new Set<string>());
  const [runningRows, setRunningRows] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<RoutineRow | null>(null);
  const deleting = useRef<string>();
  const toggling = useRef(new Set<string>());
  const [togglePending, setTogglePending] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => () => { historyVersion.current++; }, [historyVersion]);
  if (rows === null) return <div class="rc-list" aria-busy="true">{[0, 1].map((i) => <Card key={i}><Skeleton width="30%" height={12} /></Card>)}</div>;
  if (error && !rows.length) return <ErrorNote error={error} />;
  if (!rows.length) return <Empty icon="clock" title="No routines yet" sub="Open a recipe and choose “Make it a routine” to run it on a schedule while Mini is open." action={<><Button icon="wand" onClick={onNew}>Browse recipes</Button><Button icon="agent" onClick={onHeartbeat}>Continue a chat</Button></>} />;

  const runNow = async (r: RoutineRow) => {
    if (running.current.has(r.id) || deleting.current === r.id) return;
    const version = ++historyVersion.current;
    running.current.add(r.id);
    setRunningRows(new Set(running.current)); setErr(null);
    try {
      const res = await api.runNow(r.id);
      mini.ui.toast(res.skipped ? `${r.label} is already running, so this one was skipped.` : `${r.label}: ${res.record?.summary ?? "ran"}`);
      if (version === historyVersion.current) setOpen(r.id);
      await refresh();
    } catch (e) { setErr(explain(e)); } finally {
      running.current.delete(r.id);
      setRunningRows(new Set(running.current));
    }
  };
  const remove = async (r: RoutineRow) => {
    if (deleting.current || running.current.has(r.id) || toggling.current.has(r.id)) return;
    deleting.current = r.id;
    setBusy(r.id); setErr(null);
    try {
      const d = await api.deleteRoutine(r);
      setAsking(null);
      if (open === r.id) setOpen(null);
      onDeleted(d);
      await refresh();
    } catch (e) { setAsking(null); setErr(explain(e)); } finally { deleting.current = undefined; setBusy(null); }
  };
  const toggle = async (r: RoutineRow, on: boolean) => {
    if (deleting.current === r.id || toggling.current.has(r.id)) return;
    toggling.current.add(r.id);
    setTogglePending(new Set(toggling.current));
    setErr(null);
    try { await api.saveRoutine({ ...r, enabled: on, ...(on ? { pausedReason: undefined } : {}), updatedAt: Date.now() }); await refresh(); }
    catch (e) { setErr(explain(e)); }
    finally { toggling.current.delete(r.id); setTogglePending(new Set(toggling.current)); }
  };

  const otherBusy = busy;
  return (
    <div class="rc-list" data-mini-region="routine-list" data-mini-region-label="Routines">
      {err && <ErrorNote error={err} />}
      {rows.map((r) => {
        const busy = runningRows.has(r.id) ? r.id : otherBusy;
        const mutating = togglePending.has(r.id) || otherBusy === r.id;
        const hb = isHeartbeat(r);
        const note = r.note;
        const recipe = hb || note ? undefined : recipes.find((x) => x.id === r.recipeId);
        const editable = hb || !!recipe || !!note;
        const editLabel = note ? `Open the note of ${r.label} in Notes` : `Edit ${r.label}`;
        const paused = !r.enabled ? (r.pausedReason ?? r.host?.pausedReason ?? null) : null;
        const expanded = open === r.id;
        const last = r.history[0];
        const failed = runFailure(last);
        const runLabel = failed ? "Run again" : "Run now";
        return (
          <Card key={r.id} style={{ padding: 0 }}>
            <div class={`rc-row${dry === r.id ? " dry-mark" : ""}`}>
              <IconButton icon={expanded ? "down" : "right"} label={expanded ? `Hide history of ${r.label}` : `Show history of ${r.label}`} onClick={() => setOpen(expanded ? null : r.id)} />
              <div class="main">
                <div class="t">{r.label}</div>
                <div class="s">
                  <span><Icon name="clock" size={11} />{isZoned(r.schedule) ? describeSchedule(r.schedule) : r.host?.describe ?? describeSchedule(r.schedule)}</span>
                  <span>{r.enabled ? (r.host?.nextAt ? `Next ${formatWhen(r.host.nextAt, tz, Date.now(), r.schedule.timeZone)}` : "Not scheduled") : paused ? <span class="rc-err">{/^(paused|waiting)\b/i.test(paused) ? paused : `Paused: ${paused}`}</span> : "Paused"}</span>
                  {hb ? <span title={r.heartbeat?.prompt}><Icon name="agent" size={11} />{r.heartbeat?.chatTitle ?? r.heartbeat?.conversationId}: {clip(r.heartbeat?.prompt ?? "", 60)}</span>
                    : note ? <span title="Runs a copy of the note, taken when it was scheduled in Notes"><Icon name="note" size={11} />A recipe note in Notes</span>
                    : <span>{recipe ? recipe.title : <span class="rc-err">Recipe deleted</span>}</span>}
                  <span>{plural(r.host?.runs ?? r.history.length, "run")}</span>
                  {r.createdBy === "agent" && <span>Created by the agent</span>}
                  {r.createdBy?.startsWith("app:") && <span>Created by {r.createdBy.slice(4)}</span>}
                  {last?.note && <span>Last run: {last.note}</span>}
                </div>
              </div>
              <StatusPill status={last?.status ?? r.host?.lastStatus} />
              <Toggle on={r.enabled} disabled={mutating} label={r.enabled ? `Pause ${r.label}` : `Resume ${r.label}`} onChange={(v) => void toggle(r, v)} />
              <Button size="sm" icon={failed ? "refresh" : "play"} label={`${runLabel}: ${r.label}`} onClick={() => void runNow(r)} disabled={busy === r.id}>{busy === r.id ? "Running…" : runLabel}</Button>
              <IconButton icon={note ? "note" : "edit"} label={editLabel} onClick={() => onEdit(r)} disabled={!editable} />
              <IconButton icon="more" label={`More for ${r.label}`} haspopup="menu" expanded={menu?.id === r.id}
                onClick={(e) => {
                  const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu(menu?.id === r.id ? null : { id: r.id, x: b.right - MENU_WIDTH, y: b.bottom + 4 });
                }} />
            </div>
            {menu?.id === r.id && (
              <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${r.label}`} onClose={() => setMenu(null)}>
                <MenuItem icon={failed ? "refresh" : "play"} disabled={busy === r.id} onClick={() => { setMenu(null); void runNow(r); }}>{runLabel}</MenuItem>
                <MenuItem icon={r.enabled ? "pause" : "play"} disabled={mutating} onClick={() => { setMenu(null); void toggle(r, !r.enabled); }}>{r.enabled ? "Pause" : "Resume"}</MenuItem>
                <MenuItem icon={note ? "note" : "edit"} disabled={!editable} onClick={() => { setMenu(null); onEdit(r); }}>{note ? "Open the note" : "Edit"}</MenuItem>
                <MenuSep />
                <MenuItem icon="trash" danger disabled={busy === r.id || mutating} onClick={() => { if (running.current.has(r.id) || toggling.current.has(r.id)) return; setMenu(null); setAsking(r); }}>Delete…</MenuItem>
              </Popover>
            )}
            {expanded && failed && (
              <section class="rc-fail" aria-label={`Why ${r.label} did not finish`}>
                <div class="rc-fail-t">{failed.step ? `Step ${failed.step} ${failed.denied ? "was not allowed" : "failed"}: ${failed.label}` : "The run did not finish"}</div>
                <div class="rc-fail-why">{failed.reason}</div>
                {failed.action && failed.action !== failed.label && <code class="rc-mono">{failed.action}</code>}
                <div class="rc-fail-acts">
                  <Button size="sm" kind="primary" icon="refresh" onClick={() => void runNow(r)} disabled={busy === r.id}>{busy === r.id ? "Running…" : "Run again"}</Button>
                  <Button size="sm" icon={note ? "note" : "edit"} onClick={() => onEdit(r)} disabled={!editable}>{hb ? "Edit" : note ? "Open the note" : "Edit inputs"}</Button>
                </div>
              </section>
            )}
            {expanded && (
              <div class="rc-hist" aria-label={`History of ${r.label}`}>
                {r.history.length === 0 ? <div class="rc-sub">No runs yet.</div> : r.history.map((h) => (
                  <div class="h" key={h.id}>
                    <span class="when">{formatWhen(h.at, tz, Date.now())}</span>
                    <StatusPill status={h.status} />
                    <span class="sum">{h.note && h.note !== h.summary ? `${h.note}. ` : ""}{h.summary}{h.via === "schedule" ? "" : " · run by hand"}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        );
      })}
      {asking && (
        <Dialog title={`Delete “${asking.label}”?`} width={420} onClose={() => { if (!deleting.current) setAsking(null); }}
          sub="It stops running and its history is removed. Its recipe stays. You can undo this from the message that follows."
          footer={<><Button onClick={() => setAsking(null)} disabled={busy === asking.id}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void remove(asking)} disabled={busy === asking.id || runningRows.has(asking.id) || togglePending.has(asking.id)}>{busy === asking.id ? "Deleting…" : "Delete routine"}</Button></>} />
      )}
    </div>
  );
}

function activeContext(panel: Panel, tab: Tab, recipes: Recipe[], routines: RoutineRow[]): string {
  const recipeTitle = (id: string) => recipes.find((r) => r.id === id)?.title;
  const routineLabel = (id?: string) => (id ? routines.find((r) => r.id === id)?.label : undefined);
  switch (panel.kind) {
    case "detail": return recipeTitle(panel.id) ?? "Recipe";
    case "edit": return panel.id ? recipeTitle(panel.id) ?? "Edit recipe" : "New recipe";
    case "routine": return routineLabel(panel.routineId) ?? recipeTitle(panel.recipeId) ?? "New routine";
    case "heartbeat": return routineLabel(panel.routineId) ?? panel.label ?? "Chat routine";
    default: return tab === "routines" ? "Routines" : "Recipes";
  }
}

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
