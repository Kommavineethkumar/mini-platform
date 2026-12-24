// A6 Recipes: gallery with categories, recipe detail (inputs, run), editor, routines with next run and history.
import { Badge, Button, Card, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, MenuItem, MenuSep, PageHead, Popover, Segmented, Skeleton, Tabs, Toggle, inShell, useListMotion, useRovingGrid, useSettle, SETTLE_SM, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Mode, type Recipe, type RunRecord, CATEGORIES, KEY, appInfo, isHeartbeat, describeRoutine, describeSchedule, deviceTzOffset, deviceZone, formatWhen, isZoned, lastRan, runFailure } from "../core";
import { type ActionInfo, type DeletedRoutine, NOTES_APP, type RoutineRow, api, explain } from "./api";
import { Detail } from "./Detail";
import { type DeletedItem, UNDO } from "../recentlyDeleted";
import { newDraftKey, openAnother, useDrafts } from "./drafts";
import { Editor, type RecipeForm } from "./Editor";
import { type ForThing, inputsWith, readForThing, starterFor } from "../forThing";
import { PickRecipe } from "./PickRecipe";
import { HeartbeatSheet } from "./Heartbeat";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { AppTiles, type CatalogueStatus, StatusPill, useData } from "./parts";
import { useRecipeFiles } from "./RecipeFile";
import { RoutineSheet } from "./RoutineSheet";
import { type Start, startsFor } from "../ready/starts";
import { Starts, StartsFold } from "./Starts";
import { useSidebarRows } from "./sidebarRows";
import { hasDetail } from "../runDiff";
import { RunRow } from "./RunDetail";
import { RunDid, RunDidFold, changedOf } from "./RunDid";
import { useLab } from "./useLab";
import { usesEvent } from "../whenFire";
import type { IdeaNote } from "../ideas";
import { Ideas } from "./Ideas";
import { RoutineViewSwitch, Week, useRoutineWeek } from "./Week";
import { isSlashToFocus } from "./slash";
import { focusFell } from "./focus";
import { nextRunOf, skipping } from "../skip";
import { RecentlyDeleted, putBackLine } from "./RecentlyDeleted";
import { SkipRuns } from "./SkipRuns";
import { isNewRecipe, lastRunLine } from "./fresh";
import { withIntentThing } from "./intentThing";

type Tab = "recipes" | "routines";
export { UNDO };
type Panel =
  | { kind: "none" }
  | { kind: "detail"; id: string; inputs?: Record<string, string>; names?: Record<string, string> }
  /** "Run a recipe on this": what another app has on screen, waiting for a recipe. */
  | { kind: "pick"; thing: ForThing }
  /** `key` names the draft (drafts.ts): the recipe's id, or one of its own for a new recipe. */
  | { kind: "edit"; id?: string; key: string; draft?: RecipeForm; idea?: IdeaNote; /** Made to run on this: it is filled in once the recipe is saved. */ thing?: ForThing }
  | { kind: "routine"; recipeId: string; routineId?: string; inputs?: Record<string, string> }
  /** A ready-made automation, not saved yet (../ready/starts.ts). */
  | { kind: "start"; start: Start }
  | { kind: "heartbeat"; routineId?: string; chat?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: Mode };

/** What another app (Bot Studio, the Portal, the Agent's run view) hands over when it opens Recipes. */
type Params = { inputs?: Record<string, string>; recipeId?: string; tab?: Tab; routineId?: string; /** The run to show in that routine's history (a finished routine's message). */ runId?: string; conversationId?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: unknown; /** From this app's own views: a kept draft to go on with, or a new recipe. */ draft?: string; edit?: "new"; /** "Run a recipe on this" (../forThing.ts): the thing on screen in another app. */ forThing?: unknown };
type BotPreset = { chat: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: Mode };
const botPreset = (p: Params & { conversationId: string }): BotPreset => ({
  chat: p.conversationId, bot: p.bot, label: p.label, prompt: p.prompt, schedule: p.schedule,
  ...(p.mode === "read" || p.mode === "ask" || p.mode === "full" ? { mode: p.mode } : {}),
});

export function App() {
  const d = useData();
  const refresh = useRef(d.refresh);
  refresh.current = d.refresh;
  const params = withIntentThing((mini.view.params ?? {}) as Params);
  const [tab, setTab] = useState<Tab>(params.tab === "routines" ? "routines" : "recipes");
  // Another tab picked: its panel settles into place below the tabs.
  const tabPanel = useRef<HTMLDivElement>(null);
  useSettle(tabPanel, tab, SETTLE_SM);
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");
  const [headMenu, setHeadMenu] = useState<{ x: number; y: number } | null>(null);
  const [panel, setPanel] = useState<Panel>(() => params.recipeId ? { kind: "detail", id: params.recipeId, inputs: params.inputs } : params.conversationId ? { kind: "heartbeat", ...botPreset({ ...params, conversationId: params.conversationId }) } : params.edit === "new" ? { kind: "edit", key: newDraftKey() } : pickFor(params) ?? { kind: "none" });
  const panelNow = useRef(panel);
  panelNow.current = panel;
  const [pendingBot, setPendingBot] = useState<BotPreset | null>(null);
  // Does the panel hold work that is not saved (a changed form, a run going on)? Then nothing else takes its place.
  const held = useRef(false);
  const onHeld = (now: boolean) => { held.current = now; };
  const [asking, setAsking] = useState(false);
  const newRecipe = () => { setAsking(false); setPanel({ kind: "edit", key: newDraftKey() }); };
  const drafts = useDrafts({
    held: () => held.current,
    open: (key, draft) => { setAsking(false); setTab("recipes"); setPanel({ kind: "edit", key, id: draft.recipeId, draft: draft.form }); },
    create: () => { setTab("recipes"); newRecipe(); },
    ask: () => setAsking(true),
  });
  /** Change a recipe: from the draft kept of it, if there is one, unless the person is typing by the time it is read. */
  const editRecipe = (id: string) => {
    const next: Panel = { kind: "edit", id, key: id };
    setAsking(false);
    setPanel(next);
    void drafts.read(id).then((kept) => { if (kept && panelNow.current === next && !held.current) return drafts.open(id); }).catch(() => undefined);
  };
  const draftGone = () => mini.ui.toastError("That recipe is not waiting to be saved any more.");
  useEffect(() => { if (params.draft) void drafts.open(params.draft).catch(() => undefined); }, []);
  const [open, paintOpen] = useState<string | null>(params.routineId ?? null);
  const [shownRun, setShownRun] = useState<string | null>(params.runId ?? null);
  const historyVersion = useRef(0);
  const setOpen = (id: string | null) => { historyVersion.current++; paintOpen(id); };
  // Labs, "Your week of routines": the Routines tab as a list or as a week.
  const week = useRoutineWeek(open, setOpen, tabPanel);
  const runDetail = useLab("labsRunDetail");
  const canWait = useLab("labsWhen");
  // Labs, "Share a recipe as a file": opening one, from More or by a drop on the gallery.
  const files = useRecipeFiles({
    ready: tab === "recipes" && panel.kind === "none", recipes: d.recipes ?? [],
    onAdded: (r) => { void d.refresh(); setPanel((current) => (current.kind === "none" ? { kind: "detail", id: r.id } : current)); },
  });
  // Ready-made automations, only once it is known which apps are here.
  const starts = useMemo(() => (canWait && d.actions.length ? startsFor(d.installed, d.actions, d.routines ?? []) : []), [canWait, d.installed, d.actions, d.routines]);
  const ideas = useLab("labsRecipeIdeas");
  const [compact, setCompact] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // What was deleted last, for the toast's Undo (flow AGT-64): a routine as its row had it, or the name of what Recipes keeps
  // (../recentlyDeleted.ts). Only the latest delete can be undone from the toast, once; the rest are under More.
  const deleted = useRef<DeletedRoutine | Pick<DeletedItem, "kind" | "id"> | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  // "Recently deleted…" is under More only when there is something in it.
  const [anyDeleted, setAnyDeleted] = useState(false);
  useEffect(() => {
    if (!d.recipes || !d.routines) return;
    let live = true;
    Promise.resolve().then(() => api.deleted({ recipes: d.recipes ?? [], routines: d.routines ?? [] })).then((x) => { if (live) setAnyDeleted(x.length > 0); }, () => undefined);
    return () => { live = false; };
  }, [d.recipes, d.routines]);
  const undoDelete = async () => {
    const d = deleted.current;
    if (!d) return;
    deleted.current = null;
    if ("kind" in d) {
      try {
        const item = (await api.deleted()).find((x) => x.kind === d.kind && x.id === d.id);
        if (!item) throw new Error("It is no longer kept.");
        mini.ui.toast(putBackLine(item, await api.putBack(item)));
      } catch (e) { mini.ui.toastError(`Could not put it back: ${explain(e)}`); }
      await refresh.current();
      return;
    }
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
      const a = withIntentThing(args.params ?? args);
      if (c?.name === "view.params" && a.draft) { void drafts.open(a.draft).then((there) => { if (!there) draftGone(); }).catch(draftGone); return; }
      const picking = c?.name === "view.params" && !a.recipeId ? pickFor(a) : null;
      if (c?.name === "view.params" && held.current && (picking || a.edit === "new" || (a.recipeId && (a.inputs || !showsRecipe(panelNow.current, a.recipeId))))) { openAnother(a); return; }
      if (picking) { void refresh.current(); setAsking(false); setTab("recipes"); setPanel(picking); return; }
      if (c?.name === "view.params" && a.edit === "new") newRecipe();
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
      if (c?.name === "view.params" && a.routineId) { setOpen(a.routineId); if (a.runId) { setShownRun(a.runId); void refresh.current(); } }
      if (c?.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO) void undoRef.current();
    });
    return () => { ro.disconnect(); off(); };
  }, []);

  // "/" focuses the recipe search when nothing else is open and the person is not typing.
  const barRef = useRef<HTMLDivElement>(null);
  const slashReady = useRef(false);
  slashReady.current = tab === "recipes" && panel.kind === "none" && headMenu === null && !files.open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!slashReady.current || !isSlashToFocus(e)) return;
      const input = barRef.current?.querySelector<HTMLInputElement>("input");
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // A recipe's row in Mini's sidebar (flow TAB-30) opens it here, as "Open in Recipes" does, or in a view of its own while
  // this one holds unsaved work. (The drafts' rows are answered first, by useDrafts.)
  useSidebarRows((recipeId) => {
    if (held.current) return showsRecipe(panelNow.current, recipeId) ? undefined : { another: { recipeId } };
    void refresh.current();
    setTab("recipes");
    setPanel({ kind: "detail", id: recipeId });
    return undefined;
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
  const grid = useRovingGrid(shown.length);
  useListMotion(grid.props.ref, shown.map((r) => r.id), { view: `${cat}|${q}` });

  // The buttons that clear or widen a search go away with it: typing goes on in the search field.
  const backToSearch = () => barRef.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  const clearSearch = () => { setQ(""); backToSearch(); };

  // Only the categories that hold a recipe are offered (and the selected one, so the person can go back to "All").
  // A choice needs two real options: with one category or none there is nothing to pick.
  const filters = useMemo(() => {
    const has = (v: string) => v === cat || (d.recipes ?? []).some((r) => (v === "mine" ? !r.builtin : r.category === v));
    const items = FILTERS.filter((c) => c.value === "all" || has(c.value));
    return items.length >= 3 || cat !== "all" ? items : [];
  }, [d.recipes, cat]);

  // How many recipes each category chip holds, shown quietly beside its name.
  const counts = useMemo(() => {
    const m: Record<string, number> = { all: d.recipes?.length ?? 0 };
    for (const r of d.recipes ?? []) {
      m[r.category] = (m[r.category] ?? 0) + 1;
      if (!r.builtin) m.mine = (m.mine ?? 0) + 1;
    }
    return m;
  }, [d.recipes]);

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
  const newButton = <Button kind="primary" icon="plus" onClick={newRecipe}>New</Button>;
  // The one overflow menu of the header: anything that is not the primary action lives here.
  const moreButton = <IconButton icon="more" label="More" haspopup="menu" expanded={headMenu !== null}
    onClick={(e) => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setHeadMenu(headMenu ? null : { x: b.right - HEAD_MENU_WIDTH, y: b.bottom + 4 });
    }} />;
  const tabs = <Tabs<Tab> value={tab} onChange={setTab} items={[{ value: "recipes", label: "Recipes" }, { value: "routines", label: <>Routines{d.routines?.length ? <span class="rc-sub"> {d.routines.length}</span> : null}</> }]} />;

  // What a search found, said once the typing rests.
  const [found, setFound] = useState("");
  const foundNow = tab === "recipes" && q.trim() && d.recipes !== null ? (shown.length ? `${plural(shown.length, "recipe")} found` : `No recipes found for ${q.trim()}`) : "";
  useEffect(() => {
    if (!foundNow) { setFound(""); return; }
    const t = setTimeout(() => setFound(foundNow), 500);
    return () => clearTimeout(t);
  }, [foundNow]);

  return (
    <div ref={rootRef} class={`rc mini-root${embedded ? " embedded" : ""}${compact ? " compact" : ""}${dryRun ? " dry" : ""}`}>
      <main class="rc-scroll" {...files.drop}>
        {/* In Mini's shell the page's name is on the window's band only: here it is the heading a screen reader lands on. */}
        {embedded && <h1 class="sr-only">{tab === "routines" ? "Routines" : "Recipes"}</h1>}
        <div class="sr-only" role="status">{found}</div>
        <div class="rc-page">
          {embedded ? (
            <div class="rc-head" data-mini-region="header" data-mini-region-label="Header">{tabs}<span class="grow" />{newButton}{moreButton}</div>
          ) : (
            <>
              <PageHead icon="wand" title="Recipes" count={d.recipes?.length || undefined}
                sub={`Reusable tasks for your agent and apps, and routines that run them on a schedule${canWait ? " or when something happens" : ""}.`}
                right={<>{newButton}{moreButton}</>} />
              {tabs}
            </>
          )}
          {headMenu && (
            <Popover x={headMenu.x} y={headMenu.y} width={HEAD_MENU_WIDTH} label="More" onClose={() => setHeadMenu(null)}>
              <MenuItem icon="agent" onClick={() => { setHeadMenu(null); setPanel({ kind: "heartbeat" }); }}>Continue a chat on a schedule…</MenuItem>
              {anyDeleted && <MenuItem icon="clock" onClick={() => { setHeadMenu(null); setShowDeleted(true); }}>Recently deleted…</MenuItem>}
              {files.on && <MenuItem icon="upload" onClick={() => { setHeadMenu(null); files.choose(); }}>Open a recipe file…</MenuItem>}
            </Popover>
          )}

          <div ref={tabPanel} class="rc-tab">
          {tab === "recipes" ? (
            <>
              <div ref={barRef} class="rc-bar" data-mini-region="toolbar" data-mini-region-label="Category and search">
                {filters.length > 0 && <Segmented label="Category" value={cat} onChange={setCat} items={filters.map((c) => ({ value: c.value, label: <>{c.label}{counts[c.value] ? <span class="rc-sub rc-n"> {counts[c.value]}</span> : null}</> }))} />}
                <span class="grow" />
                <div class="rc-search" title="Press / to search. Enter opens the recipe when only one matches.">
                  <Field value={q} onInput={setQ} placeholder="Search recipes" icon="search" width={compact ? "100%" : 220}
                    onEnter={() => { const one = shown.length === 1 ? shown[0] : undefined; if (q.trim() && one) setPanel({ kind: "detail", id: one.id }); }}
                    trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={clearSearch} /> : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
                </div>
              </div>
              {d.error && <ErrorNote error={d.error} />}
              {ideas && <Ideas recipes={d.recipes} actions={d.actions} ready={d.catalogue === "checked"} hidden={!!q.trim() || cat !== "all"}
                onMake={(draft, idea) => setPanel({ kind: "edit", key: newDraftKey(), draft, idea })} />}
              {d.recipes === null ? (
                <Waiting class="rc-grid" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2, 3].map((i) => <Card key={i}><Skeleton width="40%" height={12} /><div style={{ height: 10 }} /><Skeleton height={9} /><div style={{ height: 6 }} /><Skeleton width="70%" height={9} /></Card>)}</Waiting>
              ) : shown.length === 0 ? (
                <Empty icon={q ? "search" : "wand"} title={q ? "No matches" : cat === "mine" ? "No recipes of your own yet" : "Nothing here"}
                  sub={q ? `No recipe${cat === "all" ? "" : " in this category"} mentions “${q.trim()}”.` : "Make one from a task you repeat: give it inputs, steps and a prompt."}
                  action={q && cat !== "all" && (d.recipes ?? []).some((r) => `${r.title} ${r.description}`.toLowerCase().includes(q.trim().toLowerCase()))
                    ? <Button icon="search" onClick={() => { setCat("all"); backToSearch(); }}>Search all recipes</Button>
                    : q ? <Button icon="x" onClick={clearSearch}>Clear search</Button>
                    : <Button icon="plus" onClick={newRecipe}>New recipe</Button>} />
              ) : (
                <div {...grid.props} class="rc-grid" data-mini-region="recipe-grid" data-mini-region-label="Recipes">
                  {shown.map((r, i) => <RecipeCard key={r.id} r={r} tabIndex={grid.tabIndex(i)} routines={routinesByRecipe.get(r.id) ?? []} installed={d.installed} catalogue={d.catalogue} tz={tz} dry={dryRecipe === r.id}
                    onOpen={() => setPanel({ kind: "detail", id: r.id })} />)}
                </div>
              )}
            </>
          ) : (<>
            {week.on && !!d.routines?.length && <RoutineViewSwitch week={week} />}
            {week.view === "week" && d.routines?.length ? (
              <Week rows={d.routines} onOpen={week.openInList} onList={() => week.setView("list")} onRecipes={() => setTab("recipes")} />
            ) : <Routines rows={d.routines} error={d.routineError} recipes={d.recipes ?? []} open={open} setOpen={setOpen} historyVersion={historyVersion} tz={tz} refresh={d.refresh} dry={dryRoutine} runDetail={runDetail} actions={d.actions} shownRun={shownRun} onShowRun={setShownRun} canWait={canWait} starts={starts} onStart={(start) => setPanel({ kind: "start", start })}
              onEdit={(r) => {
                // A note's schedule is changed where the note is: its copy, inputs and time are set from the note's run block.
                if (r.note) mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: r.note.noteId } });
                else setPanel(isHeartbeat(r) ? { kind: "heartbeat", routineId: r.id } : { kind: "routine", recipeId: r.recipeId, routineId: r.id });
              }}
              onNew={() => setTab("recipes")}
              onDeleted={(d) => { deleted.current = d; mini.ui.toast(`Deleted “${d.routine.label}”`, UNDO); }} />}
          </>)}
          </div>
        </div>
      </main>

      {files.view}
      {dryRun && <BarDryRunView run={dryRun.run} />}
      {pendingBot && <div class="rc-wait" role="status">A bot schedule is waiting. Close the current panel to open it.</div>}
      {panel.kind === "detail" && find(panel.id) && (
        <Detail key={panel.id} recipe={find(panel.id)!} presetInputs={panel.inputs} names={panel.names} routines={routinesByRecipe.get(panel.id)} actions={d.actions} onRunsChanged={d.refresh} installed={d.installed} catalogue={d.catalogue} onClose={close} onHeld={onHeld}
          onEdit={() => editRecipe(panel.id)}
          onRoutine={(inputs) => setPanel({ kind: "routine", recipeId: panel.id, inputs })} />
      )}
      {panel.kind === "pick" && (
        <PickRecipe thing={panel.thing} recipes={d.recipes} installed={d.installed} catalogue={d.catalogue} onClose={close}
          onPick={(r) => setPanel(onThing(r, panel.thing))}
          onMake={() => { const draft = starterFor(panel.thing); if (draft) setPanel({ kind: "edit", key: newDraftKey(), draft, thing: panel.thing }); }} />
      )}
      {panel.kind === "edit" && (!panel.id || d.recipes) && (
        <Editor key={`${panel.key}${panel.draft ? " kept" : ""}`} recipe={panel.id ? find(panel.id) : undefined} draft={panel.draft} idea={panel.idea} starter={!!panel.thing} actions={d.actions} routines={d.routines ?? []}
          onHeld={onHeld} asking={asking} onKeep={() => setAsking(false)}
          onDraft={(form) => drafts.changed(panel.key, form && { recipeId: panel.id, form, title: form.title.trim() || (panel.id && find(panel.id)?.title) || "New recipe" })}
          onClose={() => { drafts.drop(panel.key); setAsking(false); close(); }}
          onDeleted={() => { if (panel.id) deleted.current = { kind: "recipe", id: panel.id }; drafts.drop(panel.key); void d.refresh(); setPanel(current => current === panel ? { kind: "none" } : current); }}
          onSaved={(r) => { drafts.drop(panel.key); void d.refresh(); setPanel(current => current === panel ? (panel.thing ? onThing(r, panel.thing) : { kind: "detail", id: r.id }) : current); }} />
      )}
      {panel.kind === "heartbeat" && (
        <HeartbeatSheet key={panel.routineId ?? panel.chat ?? "new"} routine={d.routines?.find((x) => x.id === panel.routineId)} presetChat={panel.chat} bot={panel.bot === true} initialLabel={panel.label} initialPrompt={panel.prompt} initialSchedule={panel.schedule} initialMode={panel.mode}
          onHeld={onHeld} onClose={close} onSaved={() => { void d.refresh(); setTab("routines"); }} />
      )}
      {panel.kind === "routine" && find(panel.recipeId) && (
        <RoutineSheet key={panel.routineId ?? "new"} recipe={find(panel.recipeId)!} routine={d.routines?.find((x) => x.id === panel.routineId)} presetInputs={panel.inputs}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={() => { void d.refresh(); setTab("routines"); }} onDeleted={(id) => { deleted.current = { kind: "routine", id }; }} />
      )}
      {panel.kind === "start" && (
        <RoutineSheet key={`start ${panel.start.id}`} recipe={find(panel.start.recipe.id) ?? panel.start.recipe} start={panel.start} onKeep={find(panel.start.recipe.id) ? undefined : () => api.keepNew(panel.start.recipe)}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={() => { void d.refresh(); setTab("routines"); }} />
      )}
      {showDeleted && <RecentlyDeleted onClose={() => setShowDeleted(false)} onPutBack={() => void d.refresh()} />}
    </div>
  );
}

/** The picker for what another app handed over, or null when nothing (or nothing known) was. */
function pickFor(p: Params): Panel | null {
  const thing = readForThing(p.forThing);
  return thing && { kind: "pick", thing };
}
/** A recipe's sheet with the thing in the input that takes it. */
const onThing = (r: Recipe, thing: ForThing): Panel => ({ kind: "detail", id: r.id, inputs: inputsWith(r, thing), names: { [thing.value]: thing.title } });

/** Is this recipe already open to run? */
const showsRecipe = (panel: Panel, recipeId: string) => panel.kind === "detail" && panel.id === recipeId;

function RecipeCard({ r, routines, installed, catalogue, tz, dry, tabIndex, onOpen }: { r: Recipe; tabIndex: number; routines: RoutineRow[]; installed: Set<string>; catalogue?: CatalogueStatus; tz: number; dry?: boolean; onOpen: () => void }) {
  const active = routines.find((x) => x.enabled);
  const fresh = isNewRecipe(r, Date.now());
  const lastRun = lastRunLine(routines, Date.now());
  return (
    <div data-flip-key={r.id} class={`card rc-card${dry ? " dry-mark" : ""}`} role="button" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={`${r.title}${fresh ? " (new)" : ""}. ${r.description}`} aria-describedby={`recipe-${r.id}-meta`} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <AppTiles recipe={r} installed={installed} catalogue={catalogue} />
        <span style={{ flex: 1 }} />
        {fresh && <span class="rc-new"><Badge kind="progress">New</Badge></span>}
        {active && <span class="rc-kind routine">Routine</span>}
      </div>
      <div class="title">{r.title}</div>
      {r.description && <div class="desc">{r.description}</div>}
      {/* The whole card opens the recipe, where it can be tried or set to run. The meta says only what is worth knowing. */}
      <div class="meta" id={`recipe-${r.id}-meta`}>
        {active && <span><Icon name={active.when ? "zap" : "clock"} size={11} />{active.when ? describeRoutine(active) : active.host?.nextAt ? `Next ${formatWhen(nextRunOf(active, Date.now()) ?? active.host.nextAt, tz, Date.now())}` : describeSchedule(active.schedule)}</span>}
        {r.mode === "full" && <span><Icon name="shield" size={11} />Full mode</span>}
        {r.steps.length > 0 && <span><Icon name="list" size={11} />{r.steps.length} {r.steps.length === 1 ? "step" : "steps"}</span>}
        {lastRun && <span title={new Date(lastRun.at).toLocaleString()}>{lastRun.text}</span>}
      </div>
    </div>
  );
}

const MENU_WIDTH = 220;
/** A row shows a status pill only when the last run needs the person: the rest is in the row's history. */
const ATTENTION: ReadonlySet<string> = new Set(["error", "denied", "pending", "partial"]);
const HEAD_MENU_WIDTH = 240;
/** Category filters: the core list with "Other" before "Yours", so a recipe saved as "Other" can be found too. */
const FILTERS: typeof CATEGORIES = CATEGORIES.flatMap((c) => (c.value === "mine" ? [{ value: "other", label: "Other" }, c] : [c]));

function Routines({ rows, error, recipes, open, setOpen, historyVersion, tz, refresh, dry, runDetail, actions, shownRun, onShowRun, canWait, starts, onStart, onEdit, onNew, onDeleted }: {
  rows: RoutineRow[] | null; error: string | null; recipes: Recipe[]; open: string | null; setOpen: (id: string | null) => void; historyVersion: { current: number }; tz: number; refresh: () => Promise<void>; dry: string | null; runDetail: boolean; actions: ActionInfo[]; shownRun: string | null; onShowRun: (id: string) => void; /** Labs: a routine can also start when something happens. */ canWait: boolean; starts: Start[]; onStart: (s: Start) => void; onEdit: (r: RoutineRow) => void; onNew: () => void; onDeleted: (d: DeletedRoutine) => void;
}) {
  const running = useRef(new Set<string>());
  const [runningRows, setRunningRows] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<RoutineRow | null>(null);
  const [skipFor, setSkipFor] = useState<RoutineRow | null>(null);
  const deleting = useRef<string>();
  const toggling = useRef(new Set<string>());
  const [togglePending, setTogglePending] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => () => { historyVersion.current++; }, [historyVersion]);
  // A deleted routine takes the More button the question came from with it: focus goes to the routine now in its place.
  const list = useRef<HTMLDivElement>(null);
  const deletedAt = useRef<number>();
  useLayoutEffect(() => {
    if (deletedAt.current === undefined || !focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>(".card:not([data-exit]) .rc-row-open") ?? [];
    (left[Math.min(deletedAt.current, left.length - 1)] ?? document.querySelector<HTMLElement>(".rc-tab .btn"))?.focus({ preventScroll: true });
    deletedAt.current = undefined;
  }, [rows]);
  // A run that finished takes its "Run again" with it: focus goes to the routine it was for.
  const ranAgain = useRef<string>();
  useLayoutEffect(() => {
    const id = ranAgain.current;
    if (id === undefined || running.current.has(id)) return;
    ranAgain.current = undefined;
    if (focusFell()) list.current?.querySelector<HTMLElement>(`.rc-row-open[aria-describedby="routine-${CSS.escape(id)}-when"]`)?.focus({ preventScroll: true });
  }, [runningRows]);
  // A deleted routine leaves and the rest close up; opening one's history slides the ones under it down instead of dropping them.
  useListMotion(list, (rows ?? []).map((r) => r.id), { selector: ":scope > .card", layout: open ?? "" });
  if (rows === null) return <div class="rc-list" aria-busy="true">{[0, 1].map((i) => <Card key={i}><Skeleton width="30%" height={12} /></Card>)}</div>;
  if (error && !rows.length) return <ErrorNote error={error} />;
  if (!rows.length && starts.length) return <Starts starts={starts} onPick={onStart} onBrowse={onNew} />;
  if (!rows.length) return <Empty icon="clock" title="No routines yet" sub={canWait ? "Open a recipe and choose “Make it a routine”. It can run at a time, or start when something happens: a file arrives, an event is about to start, a download finishes." : "Open a recipe and choose “Make it a routine” to run it on a schedule while Mini is open."} action={<Button kind="primary" icon="wand" onClick={onNew}>Browse recipes</Button>} />;

  /** `on`: an earlier run to do again on what that one was for. */
  const runNow = async (r: RoutineRow, on?: RunRecord) => {
    if (running.current.has(r.id) || deleting.current === r.id) return;
    const version = ++historyVersion.current;
    running.current.add(r.id);
    setRunningRows(new Set(running.current)); setErr(null);
    try {
      const res: { skipped?: boolean; record?: RunRecord } = on ? { record: await api.runAgain(r.id, on.id) } : await api.runNow(r.id);
      mini.ui.toast(res.skipped ? `${r.label} is already running, so this one was skipped.` : `${r.label}: ${res.record?.summary ?? "ran"}`);
      if (version === historyVersion.current) { setOpen(r.id); if (res.record) onShowRun(res.record.id); }
      await refresh();
    } catch (e) { setErr(explain(e)); } finally {
      if (on) ranAgain.current = r.id;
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
      deletedAt.current = rows.findIndex((x) => x.id === r.id);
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
    try { await api.saveRoutine({ ...r, enabled: on, ...(on ? { pausedReason: undefined, skipUntil: undefined } : {}), updatedAt: Date.now() }); await refresh(); }
    catch (e) { setErr(explain(e)); }
    finally { toggling.current.delete(r.id); setTogglePending(new Set(toggling.current)); }
  };

  const stopSkipping = async (r: RoutineRow) => {
    setErr(null);
    try { await api.skipRuns(r.id); mini.ui.toast(`“${r.label}” runs on its schedule again`); await refresh(); }
    catch (e) { setErr(explain(e)); }
  };

  const otherBusy = busy;
  return (
    <div ref={list} class="rc-list" data-mini-region="routine-list" data-mini-region-label="Routines">
      {err && <ErrorNote error={err} />}
      {starts.length > 0 ? <StartsFold starts={starts} onPick={onStart} /> : canWait && <div class="rc-sub wh-lead">A routine runs at a time, or when something happens. Open a recipe and choose “Make it a routine” to add one.</div>}
      {rows.map((r) => {
        const busy = runningRows.has(r.id) ? r.id : otherBusy;
        const mutating = togglePending.has(r.id) || otherBusy === r.id;
        const hb = isHeartbeat(r);
        const note = r.note;
        const recipe = hb || note ? undefined : recipes.find((x) => x.id === r.recipeId);
        const editable = hb || !!recipe || !!note;
        const paused = !r.enabled ? (r.pausedReason ?? r.host?.pausedReason ?? null) : null;
        const skipped = skipping(r, Date.now());
        const next = nextRunOf(r, Date.now());
        const expanded = open === r.id;
        const last = lastRan(r.history);
        const lastStatus = last?.status ?? r.host?.lastStatus;
        // Files that arrive together are one start for the host and a run each here.
        const runs = Math.max(r.host?.runs ?? 0, r.history.filter((h) => !h.missed).length);
        const createdBy = r.createdBy === "agent" ? "Created by the agent" : r.createdBy?.startsWith("app:") ? `Created by ${appInfo(r.createdBy.slice(4)).name}` : "";
        const failed = runFailure(last);
        /** The last run did not finish, and what it was for is still there to run on. */
        const on = last?.again ? last : undefined;
        const again = failed || on;
        const runLabel = again ? "Run again" : "Run now";
        /** It works on what happened, so there is nothing for a press to run on. */
        const waits = !!r.when && usesEvent(r.inputs) && !on;
        return (
          <Card key={r.id} style={{ padding: 0 }}>
            <div class={`rc-row${dry === r.id ? " dry-mark" : ""}${runningRows.has(r.id) ? " busy" : ""}${menu?.id === r.id ? " menu-open" : ""}${expanded ? " open" : ""}`}>
              {/* The row's words are the history toggle. Pause and Run now show on hover or focus; More holds every row action. */}
              <button type="button" class="rc-row-open" aria-label={expanded ? `Hide history of ${r.label}` : `Show history of ${r.label}`} aria-describedby={`routine-${r.id}-when`} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.id)}>
                <span class="chev"><Icon name={expanded ? "down" : "right"} size={14} /></span>
                <span class="main">
                  <span class="t">{r.label}</span>
                  <span class="s" id={`routine-${r.id}-when`}>
                    <span><Icon name={r.when ? "zap" : "clock"} size={11} />{r.when ? describeRoutine(r) : isZoned(r.schedule) ? describeSchedule(r.schedule) : r.host?.describe ?? describeSchedule(r.schedule)}</span>
                    {r.when && r.enabled ? null : <span>{skipped !== undefined ? `Skipping runs until ${formatWhen(next ?? skipped, tz, Date.now(), r.schedule.timeZone)}` : r.enabled ? (next ? `Next ${formatWhen(next, tz, Date.now(), r.schedule.timeZone)}` : "Not scheduled") : paused ? <span class="rc-err">{/^(paused|waiting)\b/i.test(paused) ? paused : `Paused: ${paused}`}</span> : "Paused"}</span>}
                    {hb ? <span title={r.heartbeat?.prompt}><Icon name="agent" size={11} /><span title={r.heartbeat?.chatTitle ? undefined : r.heartbeat?.conversationId}>{r.heartbeat?.chatTitle ?? "A chat"}</span>: {clip(r.heartbeat?.prompt ?? "", 60)}</span>
                      : note ? <span title="Runs a copy of the note, taken when it was scheduled in Notes"><Icon name="note" size={11} />A recipe note in Notes</span>
                      : <span>{recipe ? recipe.title : <span class="rc-err">Recipe deleted</span>}</span>}
                  </span>
                </span>
              </button>
              {ATTENTION.has(lastStatus ?? "") && <StatusPill status={lastStatus} />}
              <div class="rc-row-acts">
                <Toggle on={r.enabled} disabled={mutating} label={r.when ? `Run ${r.label} by itself` : `Run ${r.label} on its schedule`} onChange={(v) => void toggle(r, v)} />
                {!waits && <Button size="sm" icon={again ? "refresh" : "play"} label={`${runLabel}: ${r.label}`} title={on ? againLabel(on) : undefined} onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : runLabel}</Button>}
              </div>
              <IconButton icon="more" label={`More for ${r.label}`} haspopup="menu" expanded={menu?.id === r.id}
                onClick={(e) => {
                  const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu(menu?.id === r.id ? null : { id: r.id, x: b.right - MENU_WIDTH, y: b.bottom + 4 });
                }} />
            </div>
            {menu?.id === r.id && (
              <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${r.label}`} onClose={() => setMenu(null)}>
                {!waits && <MenuItem icon={again ? "refresh" : "play"} disabled={busy === r.id} onClick={() => { setMenu(null); void runNow(r, on); }}>{runLabel}</MenuItem>}
                <MenuItem icon={r.enabled ? "pause" : "play"} disabled={mutating} onClick={() => { setMenu(null); void toggle(r, !r.enabled); }}>{r.enabled ? "Pause" : "Resume"}</MenuItem>
                {skipped !== undefined ? <MenuItem icon="clock" disabled={mutating} onClick={() => { setMenu(null); void stopSkipping(r); }}>Stop skipping runs</MenuItem>
                  : r.enabled && next ? <MenuItem icon="clock" disabled={mutating} onClick={() => { setMenu(null); setSkipFor(r); }}>Skip runs…</MenuItem> : null}
                <MenuItem icon={note ? "note" : "edit"} disabled={!editable} onClick={() => { setMenu(null); onEdit(r); }}>{note ? "Open the note" : "Edit"}</MenuItem>
                <MenuSep />
                <MenuItem icon="trash" danger disabled={busy === r.id || mutating} onClick={() => { if (running.current.has(r.id) || toggling.current.has(r.id)) return; setMenu(null); setAsking(r); }}>Delete…</MenuItem>
              </Popover>
            )}
            {expanded && failed && (
              <section class="rc-fail mini-settle-sm" aria-label={`Why ${r.label} did not finish`}>
                <div class="rc-fail-t">{failed.step ? `Step ${failed.step} ${failed.denied ? "was not allowed" : "failed"}: ${failed.label}` : "The run did not finish"}</div>
                <div class="rc-fail-why">{failed.reason}</div>
                {failed.action && failed.action !== failed.label && (
                  <details class="rc-more"><summary>Technical details</summary><code class="rc-mono">{failed.action}</code></details>
                )}
                <div class="rc-fail-acts">
                  {!waits && <Button size="sm" icon="refresh" class="rc-again" onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : on ? againLabel(on) : "Run again"}</Button>}
                  <Button size="sm" icon={note ? "note" : "edit"} onClick={() => onEdit(r)} disabled={!editable}>{hb ? "Edit" : note ? "Open the note" : "Edit inputs"}</Button>
                </div>
              </section>
            )}
            {expanded && (
              // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
              <div class="rc-hist mini-settle-sm" role="group" aria-label={`History of ${r.label}`}>
                {(runs > 0 || createdBy) && <div class="rc-sub">{[runs > 0 ? plural(runs, "run") : "", createdBy].filter(Boolean).join(" · ")}</div>}
                {r.history.length === 0 ? <div class="rc-sub">No runs yet.</div> : r.history.map((h) => {
                  const line = <>
                    <span class="when">{formatWhen(h.at, tz, Date.now())}</span>
                    <StatusPill status={h.status} />
                    <span class="sum">{h.note && h.note !== h.summary ? `${h.note}. ` : ""}{h.summary}{h.why || h.missed || h.via === "schedule" ? "" : h.via === "event" ? " · started by an event" : " · run by hand"}{h.why && <span class="rc-why">{h.why.text}</span>}</span>
                  </>;
                  const row = runDetail && hasDetail(h) ? <RunRow key={h.id} run={h} history={r.history} tz={tz} start={h.id === shownRun} did={changedOf(h, actions) ? <RunDid run={h} actions={actions} onUndone={refresh} /> : undefined}>{line}</RunRow>
                    : <RunDidFold key={h.id} run={h} actions={actions} onUndone={refresh} start={h.id === shownRun}>{line}</RunDidFold>;
                  // The last run's is with why it did not finish, above.
                  return h.again && !(h === last && failed) ? <div key={h.id} class="wh-again">{row}<Button size="sm" class="rc-again" icon="refresh" disabled={busy === r.id} onClick={() => void runNow(r, h)}>{againLabel(h)}</Button></div> : row;
                })}
              </div>
            )}
          </Card>
        );
      })}
      {skipFor && <SkipRuns routine={skipFor} onClose={() => setSkipFor(null)} onSkipped={() => void refresh()} />}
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
    case "pick": return `Run a recipe on ${panel.thing.title}`;
    case "edit": return panel.id ? recipeTitle(panel.id) ?? "Edit recipe" : "New recipe";
    case "start": return panel.start.title;
    case "routine": return routineLabel(panel.routineId) ?? recipeTitle(panel.recipeId) ?? "New routine";
    case "heartbeat": return routineLabel(panel.routineId) ?? panel.label ?? "Chat routine";
    default: return tab === "routines" ? "Routines" : "Recipes";
  }
}

/** "Run again on invoice-88.pdf". */
const againLabel = (h: RunRecord) => `Run again${h.again?.name ? ` on ${clip(h.again.name, 48)}` : ""}`;
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
