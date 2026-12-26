// A6 Recipes: gallery by chore (Gallery.tsx), recipe detail (inputs, run), editor, routines with next run and history.
import { Button, Card, Chip, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, MenuItem, MenuSep, PageHead, Popover, Skeleton, Tabs, Toggle, ago, inShell, useListMotion, useSettle, SETTLE_SM, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Mode, type Recipe, type RunRecord, KEY, appInfo, isHeartbeat, deviceTzOffset, deviceZone, formatWhen, lastRan, midLine, runFailed, runFailure, slugify } from "../core";
import { followersOf, goneWords } from "../chain";
import { FINISHED, eventPast, fillFor, needsEvent, suggestedFill } from "../events";
import { waitWords, waitsOn } from "../when";
import { type ActionInfo, type DeletedRoutine, NOTES_APP, type RoutineRow, api, explain, openLibrary } from "./api";
import { Detail } from "./Detail";
import { type DeletedItem, UNDO } from "../recentlyDeleted";
import { newDraftKey, openAnother, useDrafts } from "./drafts";
import { Editor, type RecipeForm } from "./Editor";
import { type ForThing, inputsWith, readForThing, starterFor, starterFromWords } from "../forThing";
import { PickRecipe } from "./PickRecipe";
import { PickForSeveral } from "./PickForSeveral";
import { type Picked, readForThings, starterForAll, wayFor } from "../forThings";
import { asButton, nextTone } from "../button";
import { ButtonsTab } from "./ButtonsTab";
import { ChooseRecipe } from "./ChooseRecipe";
import { PagePicks } from "./PagePicks";
import { HeartbeatSheet } from "./Heartbeat";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { AskSheet } from "./Asks";
import { ResultSheet, ShareResultButton, ShareResultDialog } from "./Results";
import { Gallery, type GalleryHandle } from "./Gallery";
import { GroupsButton } from "./GroupsButton";
import { NoMatch } from "./NoMatch";
import { RunsToTell } from "./Runners";
import { useReady } from "./Ready";
import { SharedTab, TeamSheet, sharingNote } from "./Team";
import { mineKey } from "@mini/sdk/linked";
import { useLinkable, useSharedItem, useSharedOpen } from "./sharedItem";
import { isAskKey } from "../teamAsks";
import { isResultKey } from "../teamResults";
import { useTeam } from "./useTeam";
import { StatusPill, useData } from "./parts";
import { useRecipeFiles } from "./RecipeFile";
import { RoutineSheet } from "./RoutineSheet";
import { type Start, searchStarts, startsFor } from "../ready/starts";
import { deviceDays } from "../readInside";
import { happenedFor } from "../ready/happened";
import { useSidebarRows } from "./sidebarRows";
import { hasDetail } from "../runDiff";
import { RunRow } from "./RunDetail";
import { RunDid, RunDidFold, changedOf } from "./RunDid";
import { showHere } from "./showHere";
import { useLab } from "./useLab";
import type { IdeaNote } from "../ideas";
import { Ideas } from "./Ideas";
import { MadeIdeas } from "./MadeIdeas";
import type { MadeIdea } from "../madeIdeas";
import type { WatchRef } from "../pageChange";
import { PAGE_PICKS, type PagePick, pageStart } from "../ready/pages";
import { RoutineViewSwitch, Week, useRoutineWeek } from "./Week";
import { escapeClears, isSlashToFocus } from "./slash";
import { focusFell } from "./focus";
import { waitingIn } from "../question";
import { ended, nextRunOf, skipping } from "../skip";
import { type Cover, dayWords } from "../teamCover";
import { useCoverWords } from "./Cover";
import { AnswerSheet } from "./RunQuestion";
import { isOnce, onceLine, onceOver } from "../once";
import { RecentlyDeleted, putBackLine } from "./RecentlyDeleted";
import { NEAR_MAX, findRecipes } from "../find";
import { findRoutines } from "../findRoutines";
import { searchRecipes } from "../gallery";
import { useModel } from "./setup";
import { inWords, lastRunWords, startWords } from "../routineWords";
import { fixStep, plainWhy } from "../whyFailed";
import { howItWent, ownWords, pausedByFailing } from "../whyStopped";
import { FIX_ICON, type FixButton, type Fixing, OwnWords, doFix as goFix } from "./FixIt";
import { canUndo } from "../runDid";
import { type Begin, RoutineOffers, StartsFold, StartsFound } from "./RoutineOffers";
import { openSwitch } from "./AskToRead";
import { Away, useAway } from "./Away";
import { SkipRuns } from "./SkipRuns";
import { PausedLine, usePauseAll } from "./PauseAll";
import { SetUpRow, SetUpWeek } from "./SetUpWeek";
import { SET_UP_TITLE, typesForWeek } from "../setUpWeek";
import { type RoutineStart, readInputs, readRoutineStart } from "../offer";
import { withIntentThing } from "./intentThing";
import { useOnlyOne } from "./onlyOne";
import { type RunNote, fromRun, isFromRun } from "../fromRun";

type Tab = "recipes" | "buttons" | "routines" | "shared";
const TAB_TITLE: Record<Tab, string> = { recipes: "Recipes", buttons: "Buttons", routines: "Routines", shared: "Shared recipes" };
export { UNDO };
type Panel =
  | { kind: "none" }
  | { kind: "detail"; id: string; inputs?: Record<string, string>; names?: Record<string, string>; /** Several things to run it on. */ picked?: Picked; /** Said at the top: what did not work when it was saved. */ note?: string }
  /** "Run a recipe on this": what another app has on screen, waiting for a recipe. */
  | { kind: "pick"; thing: ForThing }
  /** "Run a recipe on these": several picked things. */
  | { kind: "several"; picked: Picked }
  /** A recipe the team shares. */
  | { kind: "shared"; key: string; /** To suggest the changes made to a copy of it. */ suggest?: boolean }
  /** What a teammate's run made. */
  | { kind: "result"; key: string }
  /** What someone asks the team. */
  | { kind: "ask"; key: string; /** Opened to answer it. */ answer?: boolean }
  /** "New routine": which recipe should run by itself. */
  | { kind: "choose"; /** "Then do…": the recipe it will run after. */ after?: string; /** What starts it, chosen where the person came from. */ start?: RoutineStart }
  /** `key` names the draft (drafts.ts): the recipe's id, or one of its own for a new recipe. */
  | { kind: "edit"; id?: string; key: string; draft?: RecipeForm; idea?: IdeaNote; /** What the Agent did, as steps. */ did?: RunNote; /** "Make it my own": the recipe it starts as. */ copyOf?: string; /** Made to run on this: it is filled in once the recipe is saved. */ thing?: ForThing; /** The same for several. */ picked?: Picked; /** `draft` is only a start, not kept until it is changed. */ starter?: boolean }
  /** A run that stopped to ask, waiting for the person. */
  | { kind: "answer"; runId: string; routineId?: string }
  /** `start`: what a link filled in (../offer.ts); `at` tells one such link from the next. */
  | { kind: "routine"; recipeId: string; routineId?: string; inputs?: Record<string, string>; start?: RoutineStart; at?: number; /** "Make a copy" of this one. */ like?: string; /** Opened to change the answer its last run stopped at. */ fixing?: Fixing }
  /** A ready idea for an app the person made, filled in and not kept yet. */
  | { kind: "made"; idea: MadeIdea }
  /** A ready-made one for a watched page (../ready/pages.ts). */
  | { kind: "page"; pick: PagePick; watch: WatchRef }
  /** A ready-made automation, not saved yet (../ready/starts.ts). */
  | { kind: "start"; start: Start }
  /** A teammate's ask for cover, looked over before the person says yes to it. */
  | { kind: "cover"; recipeId: string; cover: Cover }
  /** "Set up my week": a few ready-made routines on one sheet (../setUpWeek.ts). */
  | { kind: "week" }
  | { kind: "heartbeat"; routineId?: string; chat?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: Mode };

/** What another app (Bot Studio, the Portal, the Agent's run view) hands over when it opens Recipes. */
type Params = { inputs?: Record<string, string>; recipeId?: string; /** With `recipeId`: its new-routine sheet, filled in (../offer.ts). Nothing is saved until the person presses Save. */ routine?: unknown; tab?: Tab; routineId?: string; /** The run to show in that routine's history (a finished routine's message). */ runId?: string; /** That run asks something: show its question (../question.ts `answerParams`). */ answer?: boolean; conversationId?: string; bot?: boolean; label?: string; prompt?: string; schedule?: string; mode?: unknown; /** From this app's own views: a kept draft to go on with, or a new recipe. */ draft?: string; edit?: "new"; /** A recipe to change, by its id. */ editRecipe?: string; /** "Run a recipe on this" (../forThing.ts): the thing on screen in another app. */ forThing?: unknown; /** "Run a recipe on these" (../forThings.ts): what was picked in another app. */ forThings?: unknown; /** Open "Set up my week". Nothing is made until the person presses Turn on. */ setUp?: unknown; /** What the Agent just did, to keep as a recipe (../fromRun.ts): the editor, filled in. */ fromRun?: unknown };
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
  const team = useTeam(d.recipes);
  const [picked, setTab] = useState<Tab>(params.tab === "routines" || params.tab === "buttons" || params.tab === "shared" ? params.tab : "recipes");
  const tab: Tab = picked === "shared" && !team ? "recipes" : picked;
  // Another tab picked: its panel settles into place below the tabs.
  const tabPanel = useRef<HTMLDivElement>(null);
  useSettle(tabPanel, tab, SETTLE_SM);
  const [q, setQ] = useState("");
  const [headMenu, setHeadMenu] = useState<{ x: number; y: number } | null>(null);
  const [panel, setPanel] = useState<Panel>(() => answerFor(params) ?? (params.recipeId ? opened(params.recipeId, params) : params.conversationId ? { kind: "heartbeat", ...botPreset({ ...params, conversationId: params.conversationId }) } : params.editRecipe ? { kind: "edit", id: params.editRecipe, key: params.editRecipe } : params.edit === "new" ? { kind: "edit", key: newDraftKey() } : params.setUp === true ? { kind: "week" } : pickFor(params) ?? { kind: "none" }));
  // Another workspace, or access that ended: a shared recipe does not stay on screen.
  const teamGone = !team || team.phase === "failed";
  useEffect(() => { setPanel((p) => (p.kind === "shared" || p.kind === "result" || p.kind === "ask" || p.kind === "cover" ? { kind: "none" } : p)); }, [teamGone, team?.id]);
  const panelNow = useRef(panel);
  panelNow.current = panel;
  // Offered from another app ("Do this every week?"): a routine that does it already opens in place of a second one.
  const looking = useOnlyOne(panel, d, (routineId) => setPanel((p) => p !== panel || p.kind !== "routine" ? p : routineId ? { kind: "routine", recipeId: p.recipeId, routineId } : { ...p, start: { ...p.start, onlyOne: undefined } }));
  const [pendingBot, setPendingBot] = useState<BotPreset | null>(null);
  // Does the panel hold work that is not saved (a changed form, a run going on)? Then nothing else takes its place.
  const panelHeld = useRef(false);
  const onHeld = (now: boolean) => { panelHeld.current = now; };
  // What a run made, looked over before it goes to the team it was opened for.
  const [sharing, setSharing] = useState<{ team: string; recipe: Recipe; run: RunRecord } | null>(null);
  const sharingNow = team && sharing?.team === team.id ? sharing : null;
  useEffect(() => { if (sharing && !sharingNow) setSharing(null); }, [sharing, sharingNow]);
  const held = useRef((): boolean => false);
  held.current = () => panelHeld.current || !!sharingNow;
  const shareResult = (recipe: Recipe, run: RunRecord) => { if (team) setSharing({ team: team.id, recipe, run }); };
  // Between a yes to cover and the routine it turns on, there is nothing to tell of it yet.
  const saying = useRef<string | null>(null);
  if (d.routines?.some((r) => r.enabled && r.cover?.ask === saying.current)) saying.current = null;
  useCoverWords(team, d.routineError ? null : d.routines, saying);
  const pauseAll = usePauseAll(d.routines, d.refresh);
  const ready = useReady(team, d.recipes, d.routineError ? null : d.routines);
  const [asking, setAsking] = useState(false);
  const onShow = panel.kind === "shared" ? team?.items.find((t) => t.key === panel.key) : panel.kind === "detail" ? team?.own(panel.id) : undefined;
  const result = panel.kind === "result" ? team?.results.find((r) => r.key === panel.key) : undefined;
  const question = panel.kind === "ask" ? team?.asks.find((a) => a.key === panel.key) : undefined;
  const discuss = useSharedItem(result ?? (question && { key: question.key, title: question.text, waiting: question.waiting }) ?? (onShow && { key: onShow.key, title: onShow.opened.recipe.title, waiting: onShow.waiting }));
  /** One of the person's own that a link from another app names, once the lists are read again: it can be newer than what is here. */
  const [linked, setLinked] = useState<string | null>(null);
  const openShared = (key: string) => setPanel({ kind: isResultKey(key) ? "result" : isAskKey(key) ? "ask" : "shared", key });
  useSharedOpen({ team, ready: d.recipes !== null, held: () => held.current(), onWait: () => { setPanel({ kind: "none" }); setTab("shared"); }, onOpen: openShared, onMine: (id) => { void refresh.current().then(() => setLinked(id)); } });
  useEffect(() => {
    if (!linked || !d.recipes || !d.routines) return;
    setLinked(null);
    if (held.current()) return; // something was started meanwhile
    if (d.recipes.some((r) => r.id === linked)) { setTab("recipes"); setPanel({ kind: "detail", id: linked }); }
    else if (d.routines.some((r) => r.id === linked)) { setPanel({ kind: "none" }); setTab("routines"); setOpen(linked); }
    else if (!d.error && !d.routineError) mini.ui.toastError("That recipe or routine is not there any more.");
  }, [linked, d.recipes, d.routines]);
  const newRecipe = () => { setAsking(false); setPanel({ kind: "edit", key: newDraftKey() }); };
  /** "New button" (ButtonsTab.tsx): the same editor, with what it looks like on top. */
  const createButton = () => {
    setAsking(false); setTab("buttons");
    setPanel({ kind: "edit", key: newDraftKey(), draft: { ...starterFromWords(""), icon: "zap", tone: nextTone(d.recipes ?? []) }, starter: true });
  };
  /** A recipe that is there already, as a button too. */
  const makeButton = async (r: Recipe) => {
    try {
      await api.save(asButton(r, nextTone(d.recipes ?? []), Date.now()));
      undo.current = () => undoSaid(async () => { await api.save(r); return `“${r.title}” is no longer a button`; });
      mini.ui.toast(`“${r.title}” is a button now. It is in the command bar too`, UNDO);
      setPanel((now) => (now.kind === "detail" && now.id === r.id ? { kind: "none" } : now)); setTab("buttons");
    } catch (e) { mini.ui.toastError(explain(e)); }
    await refresh.current();
  };
  const drafts = useDrafts({
    held: () => held.current(),
    open: (key, draft) => { setAsking(false); setTab("recipes"); setPanel({ kind: "edit", key, id: draft.recipeId, draft: draft.form, copyOf: draft.copyOf }); },
    create: () => { setTab("recipes"); newRecipe(); },
    ask: () => setAsking(true),
  });
  /** Change a recipe: from the draft kept of it, if there is one, unless the person is typing by the time it is read. */
  const editRecipe = (id: string) => {
    const next: Panel = { kind: "edit", id, key: id };
    setAsking(false);
    setPanel(next);
    void drafts.read(id).then((kept) => { if (kept && panelNow.current === next && !held.current()) return drafts.open(id); }).catch(() => undefined);
  };
  const editNow = useRef(editRecipe);
  editNow.current = editRecipe;
  const draftGone = () => mini.ui.toastError("That recipe is not waiting to be saved any more.");
  useEffect(() => { if (params.draft) void drafts.open(params.draft).catch(() => undefined); }, []);
  // What the Agent did waits until it is known what the actions do, since that decides which steps ask first.
  const [ran, setRan] = useState<unknown>(() => (isFromRun(params.fromRun) ? params.fromRun : null));
  useEffect(() => {
    if (!ran || !d.actions.length) return;
    setRan(null);
    if (held.current()) { openAnother({ fromRun: ran }); return; }
    const made = fromRun(ran, d.actions);
    if (typeof made === "string") { mini.ui.toastError(`These steps can’t be kept as a recipe. ${made}`); return; }
    setAsking(false); setTab("recipes");
    setPanel({ kind: "edit", key: newDraftKey(), draft: made.form, did: made.note });
  }, [ran, d.actions]);
  const [open, paintOpen] = useState<string | null>(params.routineId ?? null);
  /** The routine that was just made: the list goes to it. */
  const [fresh, setFresh] = useState<string | null>(null);
  /** A routine's sheet saved: the list has it, and goes to it when it is new. */
  const routineSaved = (made?: string) => { void d.refresh(); setTab("routines"); if (made) setFresh(made); };
  const [shownRun, setShownRun] = useState<string | null>(params.runId ?? null);
  const historyVersion = useRef(0);
  const setOpen = (id: string | null) => { historyVersion.current++; paintOpen(id); };
  const ownRecipe = panel.kind === "detail" ? d.recipes?.find((r) => r.id === panel.id) : undefined;
  const ownRoutine = d.routines?.find((r) => r.id === (panel.kind === "routine" || panel.kind === "heartbeat" ? panel.routineId : panel.kind === "none" && tab === "routines" ? open : undefined));
  useLinkable(result ?? (panel.kind === "shared" && onShow ? { key: onShow.key, title: onShow.opened.recipe.title, waiting: onShow.waiting }
    : ownRecipe ? { key: mineKey(ownRecipe.id), title: ownRecipe.title } : ownRoutine && { key: mineKey(ownRoutine.id), title: ownRoutine.label }));
  // Labs, "Your week of routines": the Routines tab as a list or as a week.
  const week = useRoutineWeek(open, setOpen, tabPanel);
  const runDetail = useLab("labsRunDetail");
  const canWait = useLab("labsWhen");
  const readsInside = useLab("labsReadInside");
  const away = useAway(d.routines, tab === "routines");
  // Labs, "Share a recipe as a file": opening one, from More or by a drop on the gallery.
  const files = useRecipeFiles({
    ready: tab === "recipes" && panel.kind === "none", recipes: d.recipes ?? [],
    onAdded: (r) => { void d.refresh(); setPanel((current) => (current.kind === "none" ? { kind: "detail", id: r.id } : current)); },
  });
  // Ready-made automations, only once it is known which apps are here.
  const starts = useMemo(() => (canWait && d.actions.length ? startsFor(d.installed, d.actions, d.routines ?? [], readsInside) : []), [canWait, readsInside, d.installed, d.actions, d.routines]);
  const happened = useMemo(() => (d.actions.length && d.routines ? happenedFor(d.installed, d.actions, d.routines) : []), [d.installed, d.actions, d.routines]);
  const ideas = useLab("labsRecipeIdeas");
  const [compact, setCompact] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // What the toast's Undo takes back: what was deleted last (flow AGT-64), or a copy of a shared recipe updated. Only the latest
  // can be undone from the toast, once; every delete is under More.
  const undo = useRef<(() => Promise<void>) | null>(null);
  const undoLast = async () => {
    const back = undo.current;
    undo.current = null;
    await back?.();
  };
  const [showDeleted, setShowDeleted] = useState(false);
  // "Recently deleted…" is under More only when there is something in it.
  const [anyDeleted, setAnyDeleted] = useState(false);
  useEffect(() => {
    if (!d.recipes || !d.routines) return;
    let live = true;
    Promise.resolve().then(() => api.deleted({ recipes: d.recipes ?? [], routines: d.routines ?? [] })).then((x) => { if (live) setAnyDeleted(x.length > 0); }, () => undefined);
    return () => { live = false; };
  }, [d.recipes, d.routines]);
  /** What Recipes keeps after a delete (../recentlyDeleted.ts), by its name. */
  const putBack = async (kind: DeletedItem["kind"], id: string) => {
    try {
      const item = (await api.deleted()).find((x) => x.kind === kind && x.id === id);
      if (!item) throw new Error("It is no longer kept.");
      mini.ui.toast(putBackLine(item, await api.putBack(item)));
    } catch (e) { mini.ui.toastError(`Could not put it back: ${explain(e)}`); }
    await refresh.current();
  };
  /** A routine as its row had it. */
  const undoDelete = async (d: DeletedRoutine) => {
    try {
      await api.restoreRoutine(d);
      mini.ui.toast(`Restored “${d.routine.label}”`);
      setTab("routines");
    } catch (e) {
      mini.ui.toastError(`Could not restore “${d.routine.label}”: ${explain(e)}`);
    }
    await refresh.current();
  };
  const undoUpdate = async (r: Recipe, back: () => Promise<void>) => {
    try {
      await back();
      mini.ui.toast(`Put your earlier “${r.title}” back`);
    } catch (e) {
      mini.ui.toastError(`Could not put your earlier “${r.title}” back: ${explain(e)}`);
    }
    await refresh.current();
  };
  const undoSaid = async (back: () => Promise<string>) => {
    try { mini.ui.toast(await back()); } catch (e) { mini.ui.toastError(`Could not undo all of it: ${explain(e)}`); }
    await refresh.current();
  };
  const undoRef = useRef(undoLast);
  undoRef.current = undoLast;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const next = e.contentRect.width < 640;
      setCompact((prev) => (prev === next ? prev : next));
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const off = mini.on("command", (c) => {
      const args = (c?.args ?? {}) as Params & { params?: Params };
      const a = withIntentThing(args.params ?? args);
      if (c?.name === "view.params" && a.draft) { void drafts.open(a.draft).then((there) => { if (!there) draftGone(); }).catch(draftGone); return; }
      const picking = c?.name === "view.params" && !a.recipeId ? pickFor(a) : null;
      if (c?.name === "view.params" && held.current() && (picking || answerFor(a) || a.edit === "new" || (a.recipeId && (a.inputs || a.routine || !showsRecipe(panelNow.current, a.recipeId))))) { openAnother(a); return; }
      if (c?.name === "view.params" && isFromRun(a.fromRun)) { if (held.current()) openAnother(a); else setRan(a.fromRun); return; }
      if (c?.name === "view.params" && a.setUp === true) { if (held.current()) openAnother(a); else { void refresh.current(); setAsking(false); setPanel({ kind: "week" }); } return; }
      if (picking) { void refresh.current(); setAsking(false); setTab("recipes"); setPanel(picking); return; }
      const question = c?.name === "view.params" ? answerFor(a) : null;
      if (question) { void refresh.current(); setAsking(false); setPanel(question); }
      if (c?.name === "view.params" && a.edit === "new") newRecipe();
      if (c?.name === "view.params" && a.editRecipe) { if (held.current()) openAnother({ recipeId: a.editRecipe }); else editNow.current(a.editRecipe); return; }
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
        setPanel(opened(a.recipeId, a));
      } else if (c?.name === "view.params" && a.inputs) {
        setPanel((current) => current.kind === "detail" ? { ...current, inputs: a.inputs } : current);
      }
      if (c?.name === "view.params" && a.tab) setTab(a.tab);
      if (c?.name === "view.params" && a.routineId) { setOpen(a.routineId); if (a.runId) { setShownRun(a.runId); void refresh.current(); } }
      if (c?.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO) void undoRef.current();
    });
    return () => { ro.disconnect(); off(); };
  }, []);

  // "/" focuses the search of the tab on show when nothing else is open and the person is not typing.
  const barRef = useRef<HTMLDivElement>(null);
  const routineBar = useRef<HTMLDivElement>(null);
  const slashReady = useRef(false);
  slashReady.current = panel.kind === "none" && headMenu === null && !files.open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!slashReady.current || !isSlashToFocus(e)) return;
      const input = (routineBar.current ?? barRef.current)?.querySelector<HTMLInputElement>("input");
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
    if (held.current()) return showsRecipe(panelNow.current, recipeId) ? undefined : { another: { recipeId } };
    void refresh.current();
    setTab("recipes");
    setPanel({ kind: "detail", id: recipeId });
    return undefined;
  });

  // The device's time zone is kept so routines made without one (by the agent, the CLI) still fire at local times.
  useEffect(() => {
    const tzOffsetMinutes = deviceTzOffset();
    const timeZone = deviceZone();
    const days = readsInside ? deviceDays() : {}; // which way 03/04/2026 is read (readInside.ts)
    void mini.kv.get<{ tzOffsetMinutes?: number; timeZone?: string; dayOrder?: string }>(KEY.device)
      .catch(() => null)
      .then((cur) => {
        if (cur && cur.tzOffsetMinutes === tzOffsetMinutes && (cur.timeZone ?? undefined) === timeZone && (days.dayOrder ?? cur.dayOrder) === cur.dayOrder) return;
        return mini.kv.set(KEY.device, { tzOffsetMinutes, ...(timeZone ? { timeZone } : {}), ...(cur?.dayOrder ? { dayOrder: cur.dayOrder } : {}), ...days, at: Date.now() });
      })
      .catch(() => {});
  }, [readsInside]);

  const routinesByRecipe = useMemo(() => {
    const m = new Map<string, RoutineRow[]>();
    for (const r of d.routines ?? []) {
      let list = m.get(r.recipeId);
      if (!list) { list = []; m.set(r.recipeId, list); }
      list.push(r);
    }
    return m;
  }, [d.routines]);

  const model = useModel(d.recipes, d.actions, d.catalogue);
  const searching = q.trim() !== "";
  const shown = useMemo(() => (searching ? searchRecipes(d.recipes ?? [], q) : d.recipes ?? []), [d.recipes, q]);

  // What starts a ready-made routine is not in any recipe: those stand under Routines, and a search finds them from here.
  const shownStarts = useMemo(() => (searching ? searchStarts(starts, q) : []), [starts, q]);
  const pickStart = (start: Start) => setPanel({ kind: "start", start });
  // Nothing holds every word: what comes close, by the words that matter (../find.ts).
  const near = useMemo(() => (searching && !shown.length && !shownStarts.length ? findRecipes(d.recipes ?? [], q, NEAR_MAX).map((x) => x.recipe) : []), [d.recipes, q, shown, shownStarts]);
  const gallery = useRef<GalleryHandle | null>(null);

  // The search and the tabs stay in sight while the page scrolls, so what they bring is read from its top, not from the middle.
  const scroller = useRef<HTMLElement>(null), looked = useRef(`${tab} ${q.trim()}`);
  useLayoutEffect(() => {
    const now = `${tab} ${q.trim()}`;
    if (looked.current === now) return;
    looked.current = now;
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [tab, q]);

  // The button that clears a search goes away with it: typing goes on in the search field.
  const clearSearch = () => { setQ(""); barRef.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true }); };

  const find = (id: string) => d.recipes?.find((r) => r.id === id);
  const covered = panel.kind === "cover" ? find(panel.recipeId) : undefined;
  // The shell names the app; the title reports what is open: the recipe or routine in a panel, else the tab.
  const activeTitle = activeContext(panel, tab, d.recipes ?? [], d.routines ?? [], team?.items.find((t) => panel.kind === "shared" && t.key === panel.key)?.opened.recipe.title ?? result?.title ?? question?.text);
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
  // Under Routines, New makes a routine: first what runs, then when.
  const newButton = tab === "buttons" ? <Button kind="primary" icon="plus" onClick={createButton}>New button</Button>
    : tab === "routines" ? <Button kind="primary" icon="plus" onClick={() => setPanel({ kind: "choose" })}>New routine</Button>
    : <Button kind="primary" icon="plus" onClick={newRecipe}>New</Button>;
  // The one overflow menu of the header: anything that is not the primary action lives here.
  const moreButton = <IconButton icon="more" label="More" haspopup="menu" expanded={headMenu !== null}
    onClick={(e) => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setHeadMenu(headMenu ? null : { x: b.right - HEAD_MENU_WIDTH, y: b.bottom + 4 });
    }} />;
  const tabs = <Tabs<Tab> label="Recipes and routines" value={tab} onChange={setTab} items={[{ value: "recipes", label: "Recipes" }, { value: "buttons", label: "Buttons" }, { value: "routines", label: <>Routines{d.routines?.length ? <span class="rc-sub"> {d.routines.length}</span> : null}</> },
    ...(team ? [{ value: "shared" as const, label: <>Shared{team.items.length + team.results.length + team.asks.length ? <span class="rc-sub"> {team.items.length + team.results.length + team.asks.length}</span> : null}</> }] : [])]} />;

  // The search, and the way to a group, stay in sight while the recipes scroll.
  const head = `rc-head${tab === "recipes" && !compact ? " rc-stay" : ""}`;
  const search = tab === "recipes" && (
    <div ref={barRef} class={`rc-bar${compact ? " rc-stay" : ""}`}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the key is pressed in the field inside */}
      <div class="rc-search" title="Press / to search. Enter opens the recipe when only one matches, and Escape clears the search."
        onKeyDown={escapeClears(q, clearSearch)}>
        <Field value={q} onInput={setQ} placeholder="Search recipes" icon="search" width={compact ? "100%" : 220}
          onEnter={() => { const one = shown.length === 1 ? shown[0] : undefined, start = !shown.length && shownStarts.length === 1 ? shownStarts[0] : undefined; if (searching && one) setPanel({ kind: "detail", id: one.id }); else if (start) pickStart(start); }}
          trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={clearSearch} /> : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
      </div>
      {!searching && (d.recipes?.length ?? 0) > GROUPS_FROM && <GroupsButton gallery={gallery} />}
    </div>
  );

  const cards = (list: readonly Recipe[], title?: string) => (
    <Gallery recipes={list} q={q.trim()} searching={searching} title={title} actions={d.actions} routines={d.routines} routinesOf={routinesByRecipe} installed={d.installed} catalogue={d.catalogue} model={model} compact={compact} tz={tz} dry={dryRecipe} sharing={(r) => sharingNote(r, team)}
      handle={gallery} onSetUp={() => setPanel({ kind: "week" })} onOpen={(r) => setPanel({ kind: "detail", id: r.id })} />
  );

  // What a search found, said once the typing rests.
  const [found, setFound] = useState("");
  const hits = [...(typesForWeek(q) ? [`“${SET_UP_TITLE}”`] : []), ...(shown.length ? [plural(shown.length, "recipe")] : []), ...(shownStarts.length ? [plural(shownStarts.length, "ready-made routine")] : [])];
  const foundNow = tab === "recipes" && searching && d.recipes !== null ? (hits.length ? `${hits.length > 2 ? `${hits.slice(0, -1).join(", ")} and ${hits.at(-1)}` : hits.join(" and ")} found` : `No recipes found for ${q.trim()}${near.length ? `. ${near.length === 1 ? "One comes" : `${near.length} come`} close` : ""}`) : "";
  useEffect(() => {
    if (!foundNow) { setFound(""); return; }
    const t = setTimeout(() => setFound(foundNow), 500);
    return () => clearTimeout(t);
  }, [foundNow]);

  return (
    <div ref={rootRef} class={`rc mini-root${embedded ? " embedded" : ""}${compact ? " compact" : ""}${dryRun ? " dry" : ""}`}>
      <main ref={scroller} class="rc-scroll" {...files.drop}>
        {/* In Mini's shell the page's name is on the window's band only: here it is the heading a screen reader lands on. */}
        {embedded && <h1 class="sr-only">{TAB_TITLE[tab]}</h1>}
        <div class="sr-only" role="status">{found}</div>
        <div class="rc-page">
          {embedded ? (
            <div class={head} data-mini-region="header" data-mini-region-label="Header">{tabs}<span class="grow" />{!compact && search}{newButton}{moreButton}</div>
          ) : (
            <>
              <PageHead icon="wand" title="Recipes" count={d.recipes?.length || undefined}
                sub="Reusable tasks for your agent and apps, and routines that run them on a schedule."
                right={<>{newButton}{moreButton}</>} />
              <div class={head}>{tabs}<span class="grow" />{!compact && search}</div>
            </>
          )}
          {compact && search}
          {headMenu && (
            <Popover x={headMenu.x} y={headMenu.y} width={HEAD_MENU_WIDTH} label="More" onClose={() => setHeadMenu(null)}>
              <MenuItem icon="agent" onClick={() => { setHeadMenu(null); setPanel({ kind: "heartbeat" }); }}>Continue a chat on a schedule…</MenuItem>
              {tab === "routines" && <MenuItem icon="cal" onClick={() => { setHeadMenu(null); setPanel({ kind: "week" }); }}>{SET_UP_TITLE}…</MenuItem>}
              {tab === "routines" && !pauseAll.paused && d.routines?.some((r) => r.enabled) && <MenuItem icon="pause" disabled={pauseAll.busy} onClick={() => { setHeadMenu(null); void pauseAll.pause(); }}>Pause all routines</MenuItem>}
              {anyDeleted && <MenuItem icon="trash" onClick={() => { setHeadMenu(null); setShowDeleted(true); }}>Recently deleted…</MenuItem>}
              {files.on && <MenuItem icon="upload" onClick={() => { setHeadMenu(null); files.choose(); }}>Open a recipe file…</MenuItem>}
            </Popover>
          )}

          <div ref={tabPanel} class="rc-tab">
          {tab === "shared" && team ? (
            <SharedTab team={team} ready={ready} onShareRun={shareResult} recipes={d.recipes} installed={d.installed} catalogue={d.catalogue} compact={compact} bar={barRef} onOpen={openShared} onAsk={(key, answer) => setPanel({ kind: "ask", key, answer })} onMine={() => { setQ(""); setTab("recipes"); }} />
          ) : tab === "buttons" ? (
            d.recipes === null ? <>{d.error && <ErrorNote error={d.error} />}<Waiting class="rb-grid" aria-busy="true" aria-label="Loading buttons">{[0, 1, 2].map((i) => <Card key={i}><Skeleton width="28px" height={28} /><div style={{ height: 14 }} /><Skeleton width="70%" height={12} /></Card>)}</Waiting></>
              : <ButtonsTab recipes={d.recipes} routines={d.routines ?? []} installed={d.installed} catalogue={d.catalogue} onNew={createButton} onOpen={(id) => setPanel({ kind: "detail", id })} onEdit={editRecipe}
                onCopy={(r) => setPanel({ kind: "edit", key: newDraftKey(), copyOf: r.id })} onChanged={d.refresh} onUndo={(back) => { undo.current = () => undoSaid(back); }} />
          ) : tab === "recipes" ? (
            <>
              {d.error && <ErrorNote error={d.error} />}
              {ideas && <Ideas recipes={d.recipes} actions={d.actions} ready={d.catalogue === "checked"} hidden={searching}
                onMake={(draft, idea) => setPanel({ kind: "edit", key: newDraftKey(), draft, idea })} />}
              {d.recipes === null ? (
                <Waiting class="rc-grid" aria-busy="true" aria-label="Loading recipes">{[0, 1, 2, 3, 4, 5].map((i) => <Card key={i}><Skeleton width="40%" height={12} /><div style={{ height: 10 }} /><Skeleton width="80%" height={9} /></Card>)}</Waiting>
              ) : searching && typesForWeek(q) ? (
                <div class="sw-found"><SetUpRow onOpen={() => setPanel({ kind: "week" })} />{shown.length > 0 && cards(shown)}</div>
              ) : shown.length === 0 && !searching ? (
                <Empty icon="wand" title="Nothing here" sub="Make one from a task you repeat: give it inputs, steps and a prompt." action={<Button icon="plus" onClick={newRecipe}>New recipe</Button>} />
              ) : shown.length === 0 ? (
                <NoMatch q={q.trim()} close={near.length > 0 || shownStarts.length > 0} onClear={clearSearch}
                  onNew={() => { setAsking(false); setPanel({ kind: "edit", key: newDraftKey(), draft: starterFromWords(q), starter: true }); }}>
                  {shownStarts.length > 0 && <StartsFound starts={shownStarts} onStart={pickStart} />}
                  {near.length > 0 && cards(near, "No matches, but these come close")}
                </NoMatch>
              ) : <>{!searching && <MadeIdeas recipes={d.recipes} actions={d.actions} onOpen={(idea) => setPanel({ kind: "made", idea: { ...idea, recipe: { ...idea.recipe, id: `${slugify(idea.recipe.title).slice(0, 34)}-${Date.now().toString(36).slice(-6)}` } } })} />}{cards(shown)}{shownStarts.length > 0 && <StartsFound starts={shownStarts} onStart={pickStart} />}</>}
            </>
          ) : (<>
            {d.routines && <PausedLine p={pauseAll} rows={d.routines} />}
            {team?.phase === "open" && d.recipes && d.routines && !d.routineError && <RunsToTell team={team} recipes={d.recipes} routines={d.routines} onChanged={d.refresh} />}
            {week.on && !!d.routines?.length && <RoutineViewSwitch week={week} />}
            {week.view === "week" && d.routines?.length ? (<>
              <Away away={away} actions={d.actions} refresh={d.refresh} button={(r) => ({ label: "Show in list", icon: "right", press: () => week.openInList(r.id) })} />
              <Week rows={d.routines} onOpen={week.openInList} onList={() => week.setView("list")} onRecipes={() => setTab("recipes")} />
            </>) : <Routines bar={routineBar} fresh={fresh} onFresh={() => setFresh(null)} onRecipe={(r) => setPanel({ kind: "detail", id: r.recipeId, inputs: r.inputs })} onCopy={(r) => setPanel({ kind: "routine", recipeId: r.recipeId, like: r.id })} away={away} rows={d.routines} error={d.routineError} recipes={d.recipes ?? []} open={open} setOpen={setOpen} historyVersion={historyVersion} tz={tz} refresh={d.refresh} dry={dryRoutine} runDetail={runDetail} actions={d.actions} shownRun={shownRun} onShowRun={setShownRun} starts={[...happened, ...starts]} onStart={(s) => setPanel("event" in s ? { kind: "routine", recipeId: s.recipe.id, start: { label: s.title, event: s.event, eventInputs: s.eventInputs } } : { kind: "start", start: s })}
              share={(recipe, run) => <ShareResultButton run={run} team={team} onShare={(r) => shareResult(recipe, r)} />}
              installed={d.installed} onLookDeleted={() => setShowDeleted(true)}
              onEdit={(r, fixing) => {
                // A note's schedule is changed where the note is: its copy, inputs and time are set from the note's run block.
                if (r.note) mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: r.note.noteId } });
                else setPanel(isHeartbeat(r) ? { kind: "heartbeat", routineId: r.id } : { kind: "routine", recipeId: r.recipeId, routineId: r.id, ...(fixing ? { fixing } : {}) });
              }}
              onNew={() => setTab("recipes")} onOffer={(r) => setPanel({ kind: "routine", recipeId: r.id })} onAnswer={(run) => setPanel({ kind: "answer", runId: run.id, ...(run.routineId ? { routineId: run.routineId } : {}) })}
              onDeleted={(d) => { undo.current = () => undoDelete(d); mini.ui.toast(`Deleted “${d.routine.label}”`, UNDO); }} />}
          </>)}
          </div>
        </div>
      </main>

      {files.view}
      {dryRun && <BarDryRunView run={dryRun.run} />}
      {pendingBot && <div class="rc-wait" role="status">A bot schedule is waiting. Close the current panel to open it.</div>}
      {panel.kind === "detail" && find(panel.id) && (
        <Detail key={`${panel.id}${panel.picked ? " several" : ""}`} recipe={find(panel.id)!} presetInputs={panel.inputs} note={panel.note} picked={panel.picked} onOther={panel.picked && (() => { if (panel.picked) setPanel({ kind: "several", picked: panel.picked }); })} names={panel.names} routines={routinesByRecipe.get(panel.id)} allRoutines={d.routines ?? undefined} onThen={() => setPanel({ kind: "choose", after: panel.id })} onOpenRoutine={(r) => setPanel({ kind: "routine", recipeId: r.recipeId, routineId: r.id })} actions={d.actions} model={model} onRunsChanged={d.refresh} installed={d.installed} catalogue={d.catalogue} onClose={close} onHeld={onHeld}
          team={team} onShared={(key, suggest) => setPanel({ kind: "shared", key, suggest })}
          onShareResult={shareResult} onButton={(r) => void makeButton(r)} onEdit={() => editRecipe(panel.id)} onOwn={() => { setAsking(false); setPanel({ kind: "edit", key: newDraftKey(), copyOf: panel.id }); }}
          onRoutine={(inputs) => setPanel({ kind: "routine", recipeId: panel.id, inputs })} />
      )}
      {panel.kind === "choose" && (
        <ChooseRecipe after={panel.after ? find(panel.after) : undefined} when={panel.start && waitWords({ triggerOnEvent: panel.start.event, watch: panel.start.watch })} recipes={d.recipes} installed={d.installed} catalogue={d.catalogue} onClose={close}
          onPick={(r) => { const first = panel.after ? find(panel.after) : undefined; setPanel({ kind: "routine", recipeId: r.id, ...(first ? { start: { event: FINISHED, after: { recipeId: first.id, title: first.title } } } : panel.start ? { start: { ...panel.start, eventInputs: suggestedFill(panel.start.event ?? "", r.inputs, {}) } } : {}) }); }} onMessage={() => setPanel({ kind: "heartbeat" })} onMake={newRecipe} without={panel.start?.watch && PAGE_PICKS.map((p) => p.id)}
          first={((watch) => watch && <PagePicks watch={watch} actions={d.actions} catalogue={d.catalogue} installed={d.installed} recipes={d.recipes ?? []} routines={d.routines ?? []}
            onPick={(pick) => setPanel({ kind: "page", pick, watch })} onOpen={(r) => setPanel({ kind: "routine", recipeId: r.recipeId, routineId: r.id })} />)(panel.start?.watch)} />
      )}
      {panel.kind === "pick" && (
        <PickRecipe thing={panel.thing} recipes={d.recipes} installed={d.installed} catalogue={d.catalogue} onClose={close}
          onPick={(r) => setPanel(onThing(r, panel.thing))}
          onMake={() => setPanel({ kind: "edit", key: newDraftKey(), draft: starterFor(panel.thing), thing: panel.thing })} />
      )}
      {panel.kind === "several" && (
        <PickForSeveral picked={panel.picked} recipes={d.recipes} installed={d.installed} catalogue={d.catalogue} onClose={close}
          onPick={(r) => setPanel({ kind: "detail", id: r.id, picked: panel.picked })}
          onOnly={(things) => setPanel({ kind: "several", picked: { ...panel.picked, things } })}
          onMake={() => setPanel({ kind: "edit", key: newDraftKey(), draft: starterForAll(panel.picked.things), picked: panel.picked })} />
      )}
      {panel.kind === "shared" && team && d.recipes && (
        <TeamSheet key={`${team.id} ${panel.key}`} itemKey={panel.key} suggest={panel.suggest} team={team} discuss={discuss} recipes={d.recipes} routines={d.routineError ? null : d.routines} ready={ready} onShareRun={shareResult} onClose={close} onOpen={(id) => setPanel({ kind: "detail", id })} onResult={openShared}
          onHeld={onHeld} onChanged={d.refresh} onSay={(text, back) => { undo.current = back ? () => undoSaid(back) : null; mini.ui.toast(text, back && UNDO); void d.refresh(); }}
          onCover={(copy, cover) => setPanel({ kind: "cover", recipeId: copy.id, cover })}
          onAdded={(r) => { void d.refresh(); setPanel({ kind: "detail", id: r.id }); }}
          onUpdated={(r, back) => {
            undo.current = back ? () => undoUpdate(r, back) : null;
            mini.ui.toast(`Updated “${r.title}”`, back && UNDO);
            void d.refresh();
            setPanel((current) => (current === panel ? { kind: "detail", id: r.id } : current));
          }} />
      )}
      {panel.kind === "answer" && (
        <AnswerSheet key={panel.runId} at={panel} actions={d.actions} share={(run) => { const of = find(run.recipeId); return of && <ShareResultButton run={run} team={team} onShare={(x) => shareResult(of, x)} />; }} onClose={close} onHeld={onHeld} onChanged={d.refresh}
          title={(run) => d.routines?.find((r) => r.id === panel.routineId)?.label ?? (run && find(run.recipeId)?.title) ?? "Recipe"} />
      )}
      {panel.kind === "result" && team && <ResultSheet key={team.id} itemKey={panel.key} team={team} discuss={discuss} onOpen={openShared} onClose={close} />}
      {panel.kind === "ask" && team && <AskSheet key={`${team.id} ${panel.key}`} itemKey={panel.key} answer={panel.answer} team={team} recipes={d.recipes ?? []} discuss={discuss} onHeld={onHeld} onRecipe={(id) => setPanel({ kind: "detail", id })} onClose={close} />}
      {panel.kind === "edit" && ((!panel.id && !panel.copyOf) || d.recipes) && (
        <Editor key={`${panel.key}${panel.draft ? " kept" : ""}`} recipe={panel.id ? find(panel.id) : undefined} copyOf={panel.copyOf ? find(panel.copyOf) : undefined} draft={panel.draft} idea={panel.idea} did={panel.did} starter={!!panel.thing || !!panel.picked || panel.starter} actions={d.actions} routines={d.routines ?? undefined} recipes={d.recipes ?? undefined} installed={d.installed}
          onHeld={onHeld} asking={asking} onKeep={() => setAsking(false)}
          onDraft={(form) => drafts.changed(panel.key, form && { recipeId: panel.id, ...(panel.copyOf ? { copyOf: panel.copyOf } : {}), form, title: form.title.trim() || (panel.id && find(panel.id)?.title) || "New recipe" })}
          onClose={() => { drafts.drop(panel.key); setAsking(false); close(); }}
          onDeleted={() => { const { id } = panel; if (id) undo.current = () => putBack("recipe", id); drafts.drop(panel.key); void d.refresh(); setPanel(current => current === panel ? { kind: "none" } : current); }}
          onSaved={(r, more) => {
            drafts.drop(panel.key); void d.refresh();
            const { back, failed } = more ?? {}, isNew = !panel.id;
            if (back) undo.current = () => undoSaid(async () => { const said = await back(); if (isNew) setPanel((now) => (now.kind === "detail" && now.id === r.id ? { kind: "none" } : now)); return said; });
            const note = failed && `The recipe is saved, but it does not run by itself yet. ${failed}`;
            if (note && panelNow.current !== panel) mini.ui.toastError(note);
            if (r.button && isNew && !failed) { setTab("buttons"); setPanel((current) => (current === panel ? { kind: "none" } : current)); return; }
            setPanel(current => current === panel ? { ...(panel.thing ? onThing(r, panel.thing) : panel.picked ? onSeveral(r, panel.picked) : { kind: "detail", id: r.id }), ...(note ? { note } : {}) } as Panel : current);
          }} />
      )}
      {panel.kind === "heartbeat" && (
        <HeartbeatSheet key={panel.routineId ?? panel.chat ?? "new"} routine={d.routines?.find((x) => x.id === panel.routineId)} presetChat={panel.chat} bot={panel.bot === true} initialLabel={panel.label} initialPrompt={panel.prompt} initialSchedule={panel.schedule} initialMode={panel.mode}
          onHeld={onHeld} onClose={close} onSaved={routineSaved} />
      )}
      {panel.kind === "routine" && !looking && find(panel.recipeId) && (
        <RoutineSheet key={panel.routineId ?? `new ${panel.at ?? ""} ${panel.like ?? ""}`} like={panel.like ? d.routines?.find((x) => x.id === panel.like) : undefined} recipe={find(panel.recipeId)!} start={panel.start} recipes={d.recipes ?? undefined} routines={d.routines ?? undefined} routine={d.routines?.find((x) => x.id === panel.routineId)} fixing={panel.fixing} presetInputs={panel.inputs} team={team}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={routineSaved} onDeleted={(id) => { undo.current = () => putBack("routine", id); }} />
      )}
      {panel.kind === "cover" && team && covered && (
        <RoutineSheet key={`cover ${team.id} ${panel.cover.id}`} recipe={covered} cover={panel.cover} onKeep={async () => { saying.current = panel.cover.id; try { await team.coverFor(panel.cover); } catch (e) { saying.current = null; throw e; } return async () => { await team.stopCovering(panel.cover); saying.current = null; }; }} recipes={d.recipes ?? undefined} routines={d.routines ?? undefined}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={routineSaved} />
      )}
      {panel.kind === "start" && (
        <RoutineSheet key={`start ${panel.start.id}`} recipe={find(panel.start.recipe.id) ?? panel.start.recipe} ready={panel.start} recipes={d.recipes ?? undefined} routines={d.routines ?? undefined} onKeep={find(panel.start.recipe.id) ? undefined : () => api.keepNew(panel.start.recipe)}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={routineSaved} />
      )}
      {panel.kind === "page" && (
        <RoutineSheet key={`page ${panel.pick.id} ${panel.watch.id}`} recipe={find(panel.pick.id) ?? panel.pick.recipe} start={pageStart(panel.pick, panel.watch, find(panel.pick.id))} idea recipes={d.recipes ?? undefined} routines={d.routines ?? undefined} team={team} onKeep={find(panel.pick.id) ? undefined : () => api.keepNew(panel.pick.recipe)}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={routineSaved} />
      )}
      {panel.kind === "made" && (
        <RoutineSheet key={`made ${panel.idea.key}`} recipe={panel.idea.recipe} start={panel.idea.start} idea recipes={d.recipes ?? undefined} routines={d.routines ?? undefined} team={team} onKeep={() => api.keepNew(panel.idea.recipe)}
          actions={d.actions} installed={d.installed} catalogue={d.catalogue} onHeld={onHeld} onClose={close} onSaved={routineSaved} />
      )}
      {panel.kind === "week" && d.recipes && d.routines && (d.actions.length > 0 || d.catalogue !== "pending") && (
        <SetUpWeek recipes={d.recipes} routines={d.routines} actions={d.actions} starts={starts} onHeld={onHeld} onChanged={() => void d.refresh()} onClose={close} onOther={() => setPanel({ kind: "choose" })} onDone={() => { close(); setTab("routines"); }} />
      )}
      {team && sharingNow && <ShareResultDialog key={sharingNow.run.id} team={team} recipe={sharingNow.recipe} run={sharingNow.run} onDone={() => setSharing(null)} />}
      {showDeleted && <RecentlyDeleted onClose={() => setShowDeleted(false)} onPutBack={() => void d.refresh()} />}
    </div>
  );
}

/** The question of a run that waits, or null when these params are about something else. */
const answerFor = (p: Params): Extract<Panel, { kind: "answer" }> | null => (p.answer === true && typeof p.runId === "string" ? { kind: "answer", runId: p.runId, ...(p.routineId ? { routineId: p.routineId } : {}) } : null);
/** What to choose a recipe for: what another app handed over, or a page that is watched. Null when nothing known was named. */
function pickFor(p: Params): Panel | null {
  const picked = readForThings(p.forThings);
  if (picked) return { kind: "several", picked };
  const thing = readForThing(p.forThing);
  if (thing) return { kind: "pick", thing };
  // From a page the person watches in the Browser: what starts it is known, and the recipe is chosen here.
  const start = p.recipeId ? undefined : readRoutineStart(p.routine);
  return start?.watch ? { kind: "choose", start } : null;
}
/** A recipe's sheet with the thing in the input that takes it. */
const onThing = (r: Recipe, thing: ForThing): Panel => ({ kind: "detail", id: r.id, inputs: inputsWith(r, thing), names: { [thing.value]: thing.title } });

/** A recipe just made for several things, on them; one that takes only one at a time goes back to the choice, which says why. */
const onSeveral = (r: Recipe, picked: Picked): Panel => (["together", "each"].includes(wayFor(r, picked.things)?.how ?? "") ? { kind: "detail", id: r.id, picked } : { kind: "several", picked });

/** What a link to a recipe opens: its new-routine sheet when it says when, else the recipe. Filled in with what fits, and no more than that. */
function opened(recipeId: string, p: Params): Panel {
  const inputs = readInputs(p.inputs), start = readRoutineStart(p.routine);
  return start ? { kind: "routine", recipeId, inputs, start, at: Date.now() } : { kind: "detail", id: recipeId, inputs };
}

/** Is this recipe already open to run? */
const showsRecipe = (panel: Panel, recipeId: string) => panel.kind === "detail" && panel.id === recipeId;

const MENU_WIDTH = 220;
/** A row shows a status pill only when the last run needs the person: the rest is in the row's history. */
const ATTENTION: ReadonlySet<string> = new Set(["error", "denied", "pending", "partial"]);
const HEAD_MENU_WIDTH = 260;
/** With this many routines or fewer all of them are in sight, and a search is one more thing to read. */
const SEARCH_FROM = 7;
/** How long the row of a routine that was just made is marked. */
const MADE_MS = 4000;
/** With this many recipes or fewer, there is nowhere to go to that is not in sight. */
const GROUPS_FROM = 12;

function Routines({ bar, fresh, onFresh, onRecipe, onCopy, away, rows, error, recipes, open, setOpen, historyVersion, tz, refresh, dry, runDetail, actions, shownRun, onShowRun, share, starts, onStart, onEdit, onNew, onOffer, onAnswer, onDeleted, installed, onLookDeleted }: {
  /** The apps with an action here; empty while it is not known. */ installed: ReadonlySet<string>; /** Open Recently deleted. */ onLookDeleted: () => void;
  /** Where its search stands, for "/". */ bar: { current: HTMLDivElement | null }; /** The one just made, until the list has gone to it. */ fresh: string | null; onFresh: () => void; /** Open the recipe it runs, with its answers. */ onRecipe: (r: RoutineRow) => void; onCopy: (r: RoutineRow) => void;
  away: ReturnType<typeof useAway>; rows: RoutineRow[] | null; error: string | null; recipes: Recipe[]; open: string | null; setOpen: (id: string | null) => void; historyVersion: { current: number }; tz: number; refresh: () => Promise<void>; dry: string | null; runDetail: boolean; actions: ActionInfo[]; shownRun: string | null; onShowRun: (id: string) => void; /** The button that shares what a run of the recipe made. */ share: (recipe: Recipe, run: RunRecord) => ComponentChildren; /** Labs: ready-made ones that something starts. */ starts: readonly Begin[]; onStart: (s: Begin) => void; onEdit: (r: RoutineRow, fixing?: Fixing) => void; onNew: () => void; /** Set up the routine of one of the recipes offered to somebody with none. */ onOffer: (r: Recipe) => void; onAnswer: (run: RunRecord) => void; onDeleted: (d: DeletedRoutine) => void;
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
  // So does what ran while nobody watched, once it is dismissed.
  const [q, setQ] = useState(""), [needsOnly, setNeedsOnly] = useState(false);
  /** Waits for an answer, or its last run did not finish. */
  const needs = (r: RoutineRow): boolean => !!waitingIn(r.history, Date.now()) || !!runFailure(lastRan(r.history));
  const needing = (rows ?? []).filter(needs).length, onlyNeeding = needsOnly && needing > 0;
  const shown = findRoutines(onlyNeeding ? (rows ?? []).filter(needs) : rows ?? [], q, recipes), narrowed = !!q.trim() || onlyNeeding;
  const showAll = () => { setQ(""); setNeedsOnly(false); };
  // One that is opened from somewhere else, or was just made, is there whatever was looked for before.
  useEffect(() => { if (open && rows?.some((r) => r.id === open) && !shown.some((r) => r.id === open)) showAll(); }, [open]);
  const [made, setMade] = useState<string | null>(null);
  useEffect(() => {
    if (!fresh || !rows?.some((r) => r.id === fresh)) return;
    showAll(); setMade(fresh); onFresh();
    // Once the sheet is gone and has given the keyboard back.
    const t = setTimeout(() => {
      const at = list.current?.querySelector<HTMLElement>(`.rc-row-open[aria-describedby="routine-${CSS.escape(fresh)}-when"]`);
      at?.focus({ preventScroll: true }); at?.closest(".card")?.scrollIntoView?.({ block: "center" });
    }, 50);
    timers.current = [t, setTimeout(() => setMade(null), MADE_MS)];
  }, [fresh, rows]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  useListMotion(list, [...(rows && away.news && !narrowed ? ["away"] : []), ...shown.map((r) => r.id)], { selector: ":scope > :is(.rc-away, .card)", layout: open ?? "", view: `${q.trim()}|${onlyNeeding}` });
  if (rows === null) return <div class="rc-list" aria-busy="true">{[0, 1].map((i) => <Card key={i}><Skeleton width="30%" height={12} /></Card>)}</div>;
  if (error && !rows.length) return <ErrorNote error={error} />;
  if (!rows.length) return <RoutineOffers recipes={recipes} actions={actions} starts={starts} onOffer={onOffer} onStart={onStart} onBrowse={onNew} />;

  /** `on`: an earlier run to do again on what that one was for. */
  const runNow = async (r: RoutineRow, on?: RunRecord) => {
    if (running.current.has(r.id) || deleting.current === r.id) return;
    const version = ++historyVersion.current;
    running.current.add(r.id);
    setRunningRows(new Set(running.current)); setErr(null);
    try {
      const res = await showHere<{ skipped?: boolean; record?: RunRecord }>(r.id, () => (on ? api.runAgain(r.id, on.id).then((record) => ({ record })) : api.runNow(r.id)));
      if (res.record?.status === "waiting") { onAnswer(res.record); await refresh(); return; }
      // It was off only because it kept failing, and now it worked: it runs by itself again, and says so.
      if (res.record && pausedByFailing(r) && !runFailed(res.record) && res.record.status !== "skipped" && !onceOver(r, Date.now())) {
        const { failures: _in, ...ok } = r;
        await api.saveRoutine({ ...ok, enabled: true, pausedReason: undefined, updatedAt: Date.now() });
        mini.ui.toast(`“${r.label}” worked, so it is turned back on`);
      }
      // Its history opens at the run, which says how it went. A pop-up is for when it does not.
      const shows = version === historyVersion.current;
      if (shows) { setOpen(r.id); if (res.record) onShowRun(res.record.id); }
      if (res.skipped || !res.record || !shows) mini.ui.toast(res.skipped ? `${r.label} is already running, so this one was skipped.` : `${r.label}: ${res.record?.summary ?? "ran"}`);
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
      deletedAt.current = shown.findIndex((x) => x.id === r.id);
      setAsking(null);
      if (open === r.id) setOpen(null);
      onDeleted(d);
      await refresh();
    } catch (e) { setAsking(null); setErr(explain(e)); } finally { deleting.current = undefined; setBusy(null); }
  };
  const toggle = async (r: RoutineRow, on: boolean) => {
    if (deleting.current === r.id || toggling.current.has(r.id)) return;
    // A one-time routine whose day is over takes a new date first.
    if (on && onceOver(r, Date.now())) { onEdit(r); return; }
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

  /** The history, with what this run did unfolded: "Undo this run" is there, beside what it will do. */
  const showLast = (id: string, run: string) => { onShowRun(""); setOpen(id); setTimeout(() => onShowRun(run), 0); };

  /** Can it be edited, can it be run by hand, and what puts its last run right. */
  const aboutRow = (r: RoutineRow) => {
    const recipe = isHeartbeat(r) || r.note ? undefined : recipes.find((x) => x.id === r.recipeId);
    const editable = isHeartbeat(r) || !!recipe || !!r.note;
    const last = lastRan(r.history), failed = waitingIn(r.history, Date.now()) ? null : runFailure(last);
    const step = failed && (editable || failed.fail?.cause === "recipe") ? fixStep(failed, recipe, { inputs: r.inputs, installed }) : null;
    /** Nothing here helps, and another try would stop at the same thing: no button is offered under the sentence. */
    const stuck = step?.kind === "none";
    const fix: FixButton | null = step?.kind === "none" ? null : step;
    /** The last run did not finish, and what it was for is still there to run on. */
    const on = last?.again ? last : undefined;
    // it takes an answer from what happens, so there is nothing to run it with by hand
    const waits = !on && !!recipe && needsEvent(waitsOn(r), recipe.inputs, r.inputs, fillFor(waitsOn(r), recipe.inputs, r.eventInputs)) !== null;
    const doFix = () => { if (fix) goFix(fix, { edit: (input) => onEdit(r, input ? { input, was: failed?.fail?.value ?? "", at: Date.now() } : undefined), deleted: onLookDeleted }); };
    return { recipe, editable, failed, fix, stuck, last, on, waits, doFix };
  };
  /** The same one step as in the routine's own row, which leaves it out while the section on top has it. */
  const putRight = (r: RoutineRow) => {
    const { fix, stuck, on, waits, doFix } = aboutRow(r), going = runningRows.has(r.id);
    if (fix) return { label: fix.label, icon: FIX_ICON[fix.kind], press: doFix };
    return waits || stuck ? null : { label: going ? "Running…" : "Run again", icon: "refresh", busy: going, press: () => void runNow(r, on) };
  };
  const told = new Set(away.news?.rows.flatMap((x) => (x.failed ? [x.routine.id] : [])));

  const otherBusy = busy;
  return (<>
    {(rows.length > SEARCH_FROM || narrowed) && (
      <div ref={bar} class="rc-bar rc-find">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the key is pressed in the field inside */}
        <div class="rc-search" onKeyDown={escapeClears(q, () => setQ(""))}>
          <Field value={q} onInput={setQ} ariaLabel="Search routines" placeholder="Search routines" icon="search" width="100%"
            onEnter={() => { const only = shown.length === 1 && q.trim() ? shown[0] : undefined; if (only) setOpen(only.id); }}
            trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={() => { setQ(""); bar.current?.querySelector("input")?.focus(); }} /> : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
        </div>
        {needing > 0 && needing < rows.length && <Chip pressed={onlyNeeding} count={needing} onClick={() => setNeedsOnly(!needsOnly)}>Needs you</Chip>}
      </div>
    )}
    {(rows.length > SEARCH_FROM || narrowed) && <div class="sr-only" role="status">{narrowed ? (shown.length ? `${plural(shown.length, "routine")} found` : "") : ""}</div>}
    {!shown.length && <Empty icon="search" title={`No routines fit “${q.trim()}”`} sub="Try a word of its name, its recipe or when it runs." action={<Button onClick={() => { showAll(); bar.current?.querySelector("input")?.focus(); }}>Show all routines</Button>} />}
    <div ref={list} class="rc-list" data-mini-region="routine-list" data-mini-region-label="Routines">
      {!narrowed && <Away away={away} actions={actions} refresh={refresh} button={putRight} />}
      {err && <ErrorNote error={err} />}
      {!narrowed && starts.length > 0 && <StartsFold starts={starts} onStart={onStart} />}
      {shown.map((r) => {
        const busy = runningRows.has(r.id) ? r.id : otherBusy;
        const mutating = togglePending.has(r.id) || otherBusy === r.id;
        const hb = isHeartbeat(r);
        const note = r.note;
        const { recipe, editable, failed, fix, stuck, last, on, waits, doFix } = aboutRow(r);
        const paused = !r.enabled ? (r.pausedReason ?? r.host?.pausedReason ?? null) : null;
        const heldNow = !!r.held && r.enabled && (r.held.until === undefined || r.held.until > Date.now());
        const skipped = heldNow ? undefined : skipping(r, Date.now());
        const next = nextRunOf(r, Date.now());
        const expanded = open === r.id;
        const lastStatus = (last && howItWent(last)) ?? r.host?.lastStatus;
        // Files that arrive together are one start for the host and a run each here.
        const kept = r.history.filter((h) => !h.missed).length, runs = r.when || r.triggerOnEvent ? Math.max(r.host?.runs ?? 0, kept) : r.host?.runs ?? kept;
        const createdBy = r.createdBy === "agent" ? "Created by the agent" : r.createdBy?.startsWith("app:") ? `Created by ${appInfo(r.createdBy.slice(4)).name}` : "";
        const asks = waitingIn(r.history, Date.now());
        // it ran by itself with nobody there, so its row says why it stopped and offers the one step that puts it right
        const why = failed && (failed.say ?? plainWhy(failed.reason));
        const again = failed || on;
        const runLabel = again ? "Run again" : "Run now";
        const did = menu?.id === r.id && last ? changedOf(last, actions) : null;
        return (
          <Card key={r.id} style={{ padding: 0 }}>
            <div class={`rc-row${dry === r.id ? " dry-mark" : ""}${runningRows.has(r.id) ? " busy" : ""}${menu?.id === r.id ? " menu-open" : ""}${expanded ? " open" : ""}${made === r.id ? " made" : ""}`}>
              {/* The row's words are the history toggle. Pause and Run now show on hover or focus; More holds every row action. */}
              <button type="button" class="rc-row-open" aria-label={expanded ? `Hide history of ${r.label}` : `Show history of ${r.label}`} aria-describedby={`routine-${r.id}-when`} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.id)}>
                <span class="chev"><Icon name={expanded ? "down" : "right"} size={14} /></span>
                <span class="main">
                  <span class="t" title={r.label}>{r.label}</span>
                  <span class="s" id={`routine-${r.id}-when`}>
                    <span title={r.when ? undefined : r.host?.describe ?? undefined}><Icon name="clock" size={12} />{r.after?.gone ? <span class="rc-err">{startWords(r)}</span> : startWords(r)}</span>
                    {(r.schedule.kind !== "event" || !r.enabled) && <span>{skipped !== undefined ? `Skipping runs until ${midLine(formatWhen(next ?? skipped, tz, Date.now(), r.schedule.timeZone))}` : heldNow && next === undefined ? (isOnce(r) ? (r.held?.until === undefined ? "Will not run if its day comes during the pause" : "Its day comes during the pause, so it will not run") : "Waits until routines are back on") : r.enabled ? (isOnce(r) && next ? "" : next ? `Next run ${inWords(next, tz, Date.now(), r.schedule.timeZone)}` : r.cover ? "No run left" : "Not scheduled") : r.cover && ended(r, Date.now()) ? "Off, as the cover is over" : onceLine(r) ?? (paused ? <span class="rc-err">{/^(paused|waiting|missed)\b/i.test(paused) ? paused : `Paused: ${paused}`}</span> : "Paused")}</span>}
                    {r.cover && <span><Icon name="users" size={12} />{ended(r, Date.now()) ? "Covered" : "Covers"} for <bdi>{r.cover.name}</bdi> until {dayWords(r.cover.day)}</span>}
                    {hb ? <span title={r.heartbeat?.prompt}><Icon name="agent" size={12} /><span title={r.heartbeat?.chatTitle ? undefined : r.heartbeat?.conversationId}>{r.heartbeat?.chatTitle ?? "A chat"}</span>: {clip(r.heartbeat?.prompt ?? "", 60)}</span>
                      : note ? <span title="Runs a copy of the note, taken when it was scheduled in Notes"><Icon name="note" size={12} />A recipe note in Notes</span>
                      : recipe ? recipe.title !== r.label && <span>{recipe.title}</span> : <span class="rc-err">Recipe deleted</span>}
                    {last && <span title={new Date(last.at).toLocaleString()}>{lastLine(last)}</span>}
                  </span>
                </span>
              </button>
              {asks ? <StatusPill status="waiting" /> : ATTENTION.has(lastStatus ?? "") && <StatusPill status={lastStatus} />}
              <div class="rc-row-acts">
                <Toggle on={r.enabled} disabled={mutating} label={r.schedule.kind === "event" ? `Run ${r.label} by itself` : `Run ${r.label} on its schedule`} onChange={(v) => void toggle(r, v)} />
                {asks ? <Button size="sm" icon="hand" label={`Answer the question of ${r.label}`} onClick={() => onAnswer(asks)}>Answer</Button> : !waits && <Button size="sm" icon={again ? "refresh" : "play"} label={`${runLabel}: ${r.label}`} title={on ? againLabel(on) : undefined} onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : runLabel}</Button>}
              </div>
              <IconButton icon="more" label={`More for ${r.label}`} haspopup="menu" expanded={menu?.id === r.id}
                onClick={(e) => {
                  const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu(menu?.id === r.id ? null : { id: r.id, x: b.right - MENU_WIDTH, y: b.bottom + 4 });
                }} />
            </div>
            {menu?.id === r.id && (
              <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${r.label}`} onClose={() => setMenu(null)}>
                {asks ? <MenuItem icon="hand" onClick={() => { setMenu(null); onAnswer(asks); }}>Answer its question</MenuItem>
                  : !waits && <MenuItem icon={again ? "refresh" : "play"} disabled={busy === r.id} onClick={() => { setMenu(null); void runNow(r, on); }}>{runLabel}</MenuItem>}
                {did && last && <MenuItem icon={canUndo(did).length ? "undo" : "history"} onClick={() => { setMenu(null); showLast(r.id, last.id); }}>{canUndo(did).length ? "Undo last run…" : "What the last run did"}</MenuItem>}
                <MenuItem icon={r.enabled ? "pause" : "play"} disabled={mutating} onClick={() => { setMenu(null); void toggle(r, !r.enabled); }}>{r.enabled ? "Pause" : onceOver(r, Date.now()) ? "Choose a new date" : "Resume"}</MenuItem>
                {skipped !== undefined ? <MenuItem icon="clock" disabled={mutating} onClick={() => { setMenu(null); void stopSkipping(r); }}>Stop skipping runs</MenuItem>
                  : r.enabled && next && !isOnce(r) ? <MenuItem icon="clock" disabled={mutating} onClick={() => { setMenu(null); setSkipFor(r); }}>Skip runs…</MenuItem> : null}
                <MenuItem icon={note ? "note" : "edit"} disabled={!editable} onClick={() => { setMenu(null); onEdit(r); }}>{note ? "Open the note" : "Edit"}</MenuItem>
                {recipe && <MenuItem icon={recipe.icon} onClick={() => { setMenu(null); onRecipe(r); }}>Open its recipe</MenuItem>}
                {recipe && !r.cover && <MenuItem icon="copy" onClick={() => { setMenu(null); onCopy(r); }}>Make a copy…</MenuItem>}
                <MenuSep />
                <MenuItem icon="trash" danger disabled={busy === r.id || mutating} onClick={() => { if (running.current.has(r.id) || toggling.current.has(r.id)) return; setMenu(null); setAsking(r); }}>Delete…</MenuItem>
              </Popover>
            )}
            {expanded && asks && (
              <section class="rc-fail waits mini-settle-sm" aria-label={`What ${r.label} asks`}>
                <div class="rc-fail-t">Waiting for your answer</div>
                <div class="rc-fail-why">{asks.waiting?.question}</div>
                <div class="rc-sub">Its other runs are skipped until you answer.</div>
                <div class="rc-fail-acts"><Button size="sm" kind="primary" icon="hand" onClick={() => onAnswer(asks)}>Answer</Button></div>
              </section>
            )}
            {failed && !expanded && !told.has(r.id) && (
              <div class="rc-row-fix">
                <span>{why}</span>
                {fix ? <Button size="sm" icon={FIX_ICON[fix.kind]} label={`${fix.label}, for ${r.label}`} onClick={doFix}>{fix.label}</Button>
                  : !waits && !stuck && <Button size="sm" icon="refresh" label={`Run ${r.label} again`} onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : "Run again"}</Button>}
              </div>
            )}
            {expanded && failed && (
              <section class="rc-fail mini-settle-sm" aria-label={`Why ${r.label} did not finish`}>
                <div class="rc-fail-t">{failed.step ? `Step ${failed.step} ${failed.denied ? "was not allowed" : "failed"}: ${failed.label}` : "The run did not finish"}</div>
                <div class="rc-fail-why">{why}</div>
                <OwnWords words={failed.fail && last ? ownWords(last) : ""} action={failed.action !== failed.label ? failed.action : undefined} />
                {failed.fail ? (fix || (!waits && !stuck)) && <div class="rc-fail-acts">{fix
                  ? <Button size="sm" icon={FIX_ICON[fix.kind]} onClick={doFix}>{fix.label}</Button>
                  : <Button size="sm" icon="refresh" class="rc-again" onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : on ? againLabel(on) : "Run again"}</Button>}</div>
                : <div class="rc-fail-acts">
                  {fix && fix.kind !== "edit" && <Button size="sm" icon={FIX_ICON[fix.kind]} onClick={doFix}>{fix.label}</Button>}
                  {!waits && <Button size="sm" icon="refresh" class="rc-again" onClick={() => void runNow(r, on)} disabled={busy === r.id}>{busy === r.id ? "Running…" : on ? againLabel(on) : "Run again"}</Button>}
                  <Button size="sm" icon={note ? "note" : "edit"} onClick={() => onEdit(r)} disabled={!editable}>{hb ? "Edit" : note ? "Open the note" : fix?.kind === "edit" ? fix.label : recipe?.inputs.length ? "Edit inputs" : "Edit"}</Button>
                </div>}
              </section>
            )}
            {expanded && (
              // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
              <div class="rc-hist mini-settle-sm" role="group" aria-label={`History of ${r.label}`}>
                {(runs > 0 || createdBy) && <div class="rc-sub">{[runs > 0 ? plural(runs, "run") : "", createdBy].filter(Boolean).join(" · ")}</div>}
                {r.history.length === 0 ? <div class="rc-sub">No runs yet.</div> : r.history.map((h) => {
                  const line = <>
                    <span class="when">{formatWhen(h.at, tz, Date.now())}</span>
                    <StatusPill status={howItWent(h)} />
                    <span class="sum">{h.note && h.note !== h.summary ? `${h.note}. ` : ""}{h.status === "error" ? h.summary.replace(/^Failed: /, "") : h.summary}{h.why || h.missed || h.via === "schedule" ? "" : h.event ? ` · ${h.after ? `after “${h.after.title}”` : eventPast(h.event)}` : " · run by hand"}{h.why && <span class="rc-why">{h.why}</span>}</span>
                  </>;
                  const row = runDetail && hasDetail(h) ? <RunRow key={h.id} run={h} history={r.history} tz={tz} start={h.id === shownRun} did={changedOf(h, actions) ? <RunDid run={h} actions={actions} onUndone={refresh} /> : undefined} share={recipe && share(recipe, h)}>{line}</RunRow>
                    : <RunDidFold key={h.id} run={h} actions={actions} onUndone={refresh} start={h.id === shownRun}>{line}</RunDidFold>;
                  // The last run's is with why it did not finish, above.
                  return h.again && !asks && !(h === last && failed) ? <div key={h.id} class="wh-again">{row}<Button size="sm" class="rc-again" icon="refresh" disabled={busy === r.id} onClick={() => void runNow(r, h)}>{againLabel(h)}</Button></div> : row;
                })}
              </div>
            )}
          </Card>
        );
      })}
      {skipFor && <SkipRuns routine={skipFor} onClose={() => setSkipFor(null)} onSkipped={() => void refresh()} />}
      {asking && (
        <Dialog title={`Delete “${asking.label}”?`} width={420} onClose={() => { if (!deleting.current) setAsking(null); }}
          sub={["It stops running and its history is removed. Its recipe stays.", goneWords(followersOf(rows, { routineId: asking.id })), "You can undo this from the message that follows."].filter(Boolean).join(" ")}
          footer={<><Button onClick={() => setAsking(null)} disabled={busy === asking.id}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void remove(asking)} disabled={busy === asking.id || runningRows.has(asking.id) || togglePending.has(asking.id)}>{busy === asking.id ? "Deleting…" : "Delete routine"}</Button></>} />
      )}
    </div>
  </>);
}

function activeContext(panel: Panel, tab: Tab, recipes: Recipe[], routines: RoutineRow[], shared?: string): string {
  const recipeTitle = (id: string) => recipes.find((r) => r.id === id)?.title;
  const routineLabel = (id?: string) => (id ? routines.find((r) => r.id === id)?.label : undefined);
  switch (panel.kind) {
    case "detail": return recipeTitle(panel.id) ?? "Recipe";
    case "choose": return panel.after ? `Then, after ${recipeTitle(panel.after) ?? "a recipe"}` : "New routine";
    case "pick": return `Run a recipe on ${panel.thing.title}`;
    case "answer": return routineLabel(panel.routineId) ?? "A question for you";
    case "edit": return panel.id ? recipeTitle(panel.id) ?? "Edit recipe" : panel.draft?.tone ? "New button" : "New recipe";
    case "start": return panel.start.title;
    case "week": return SET_UP_TITLE;
    case "routine": return routineLabel(panel.routineId) ?? recipeTitle(panel.recipeId) ?? "New routine";
    case "heartbeat": return routineLabel(panel.routineId) ?? panel.label ?? "Chat routine";
    case "shared": case "result": case "ask": return shared ?? TAB_TITLE.shared;
    default: return TAB_TITLE[tab];
  }
}

/** "Run again on invoice-88.pdf". */
const againLabel = (h: RunRecord) => `Run again${h.again?.name ? ` on ${clip(h.again.name, 48)}` : ""}`;
/** "Last run 5 min ago, worked". One that needs the person says how it went on its mark. */
function lastLine(run: RunRecord): string {
  const when = ago(run.at, Math.max(Date.now(), run.at)), how = lastRunWords(run);
  return `Last run ${/^(Just now|Yesterday)$/.test(when) ? when.toLowerCase() : when}${how ? `, ${how}` : ""}`;
}

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
