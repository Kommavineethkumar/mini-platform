// The three places of the app and the screens inside them. App holds what is on screen and what was read; every change goes
// through the worker's actions, and what the worker answers is what is shown.
import { type BroughtFile, useBrought } from "@mini/bring";
import { mini } from "@mini/sdk";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { crossing, tellFirstDone } from "@mini/sdk/firstDone";
import { asksFirstStep, Button, Dialog, EmptyPanel, ErrorNote, openedFrom, Skeleton, type StackToast, Tabs, ToastStack, UNDO_WINDOW_MS, useKeepFocus, Waiting } from "@mini/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type DishOut, toBuyText } from "./answers";
import { call, type Desk, type Done, type ToastExtra, type Undo, words } from "./api";
import { CookingLine } from "./CookingLine";
import { CookedPage, CookView, ShareDishesDialog, DishForm, DishPage, ExportDialog, ImportDialog, PantryPage, PlanDialog, SharedDish, ShoppingTab, WeekTab } from "./later";
import { type CookedOut, histories } from "./cooked";
import { addDays, dayOf, WEEK } from "./days";
import { type DishRow, findDishes } from "./dish";
import { DishesPage } from "./DishesPage";
import { DishesTab, type TeamActs } from "./DishesTab";
import { dinnerDays, type FirstDish } from "./firstDinners";
import { AHEAD_DAYS, type Around, around, LATELY_DAYS, useOrder, whenText } from "./lately";
import { freshLook } from "./look";
import { useSettled } from "./motion";
import { everyWeek, makeNote, openNote, useEveryWeek, useNotes } from "./neighbours";
import { focusSoon } from "./parts";
import { namedText } from "./notEaten";
import { NoteDialog } from "./NoteDialog";
import { type CookNow, covers } from "./pantry";
import { missingText, type Pantry, UsedUpDialog } from "./PantryPage";
import type { Side } from "./PlanDialog";
import { useRowStops } from "@mini/kit/src/rowStops";
import { readSent, type Sent } from "./sent";
import { counted } from "./sentences";
import { sharedTitle } from "./ShoppingTab";
import { useReminder } from "./RemindDialog";
import { TeamDishPage } from "./TeamDish";
import { type TeamRow, teamRow, toPlan } from "./teamDishes";
import { useDinners } from "./useDinners";
import { useNotEaten } from "./useNotEaten";
import { useSharedList } from "./useSharedList";
import { useTrips } from "./useTrips";
import { GONE_DISH, keepDish, useTeamDishes } from "./useTeamDishes";
import { useTeam } from "./useTeamRoom";
import { ownWeek } from "./WeekTab";
import type { ListOut, WeekOut } from "./worker";

type Tab = "dishes" | "week" | "shopping" | "home";
type Screen =
  | { at: "tab" }
  /** All that was cooked, by month. */
  | { at: "cooked"; id?: undefined }
  | { at: "dish"; id: string; servings?: number }
  | { at: "cook"; id: string; servings?: number }
  /** The dish of a dinner on the team's week. */
  | { at: "dinner"; id: string; servings?: number }
  /** One of the dishes the team keeps together. */
  | { at: "team dish"; id: string; servings?: number }
  /** A shared dish, and where it was opened. */
  | { at: "cook shared"; id: string; dish: DishOut; from: "dinner" | "team dish" }
  /** `id`: change this dish. `paste`: begin with a whole recipe as text. `name`: what a new one is called. `sent`: handed over by another app; `turn` tells one from the next. */
  | { at: "form"; id?: string; paste?: boolean; name?: string; sent?: Sent; turn?: number };
interface Data { dishes: DishRow[]; tags: { name: string; count: number }[]; week: WeekOut; list: ListOut; /** What is planned for the days around today. */ around: Around; pantry: Pantry; /** Every dish with what is missing for it, the best first. Empty while nothing is written down as at home. */ cookNow: CookNow[]; /** The days dishes were cooked, the newest first. */ cooked: CookedOut[] }

const TABS = [{ value: "dishes", label: "Dishes" }, { value: "week", label: "This week" }, { value: "shopping", label: "Shopping" }, { value: "home", label: "At home" }] as const;
/** The tab of each thing the team shares, by the name Mini knows it under. */
const SHARED_TABS: Partial<Record<string, Tab>> = { shopping: "shopping", dinners: "week", dishes: "dishes" };
const isTab = (v: unknown): v is Tab => TABS.some((t) => t.value === v);
/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;
const IN_THE_WAY = "Finish or close what is open in Cookbook first.";
/** From this many planned dinners on, the week is a plan. */
const A_FEW = 3;
/** What the SDK and @mini/sdk/teamCopy keep of the team's rooms, and what is half done (unfinished.ts). */
const BESIDE = /^(collab\/|me:|open:)/;
let ids = 0;

/** Today, also past midnight while the app stays open and after the computer slept. */
function useToday(): string {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = (): void => {
      const now = new Date();
      setToday(dayOf(now));
      clearTimeout(timer);
      timer = setTimeout(look, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 500);
    };
    look();
    const off = mini.on("visibility", (visible) => { if (visible) look(); });
    return () => { clearTimeout(timer); off(); };
  }, []);
  return today;
}

export function App() {
  const today = useToday();
  const [tab, setTab] = useState<Tab>("dishes"), [screen, setScreen] = useState<Screen>({ at: "tab" });
  const [weeksAway, setWeeksAway] = useState(0);
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState("");
  /** Goes up whenever something may have changed: an open dish reads itself again. */
  const [stamp, setStamp] = useState(0);
  /** Recipes coming in or going out as a file; `dish`: only this one. */
  const [files, setFiles] = useState<{ way: "import"; brought?: BroughtFile[] } | { way: "export"; dish?: { id: string; name: string } } | null>(null);
  const [planning, setPlanning] = useState<{ id: string; name: string; serves: number; /** One of the team's: it can only go on the shared week. */ team?: true } | null>(null);
  /** Asking before dishes go to the team: those the person chooses, or the one it was opened from. */
  const [sharing, setSharing] = useState<{ one?: { id: string; name: string } } | null>(null);
  /** A dish that was just finished gets a line for the next time. */
  const [jotting, setJotting] = useState<{ id: string; name: string } | null>(null);
  const [finished, setFinished] = useState<{ name: string; things: Pantry["things"] } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const [place, setPlace] = useState(mini.context?.workspace), [picked, setSide] = useState<Side | null>(null);
  const from = addDays(today, weeksAway * WEEK), team = useTeam(place), shared = useSharedList(team, today), pot = useTeamDishes(team), eaters = useNotEaten(team), trips = useTrips(team, today), dinners = useDinners(team, shared, pot, eaters, from, today);
  const potDishes = pot?.dishes, planned = dinners?.all, me = pot?.me ?? "";
  const teamRows = useMemo(() => findDishes((potDishes ?? []).map((d) => teamRow(d, planned ?? [], me, today))) as TeamRow[], [potDishes, planned, me, today]);
  // Until they pick, the dishes of the team when they have none of their own.
  const side: Side = picked ?? (tab === "dishes" && data && !data.dishes.length && teamRows.length ? "shared" : "yours");
  /** How often Mini asked for the first step (`startWith: "first"`). */
  const [first, setFirst] = useState(0);
  const [order, setOrder] = useOrder(place);
  const root = useRef<HTMLDivElement>(null), asked = useRef(0), workspace = useRef(mini.context?.workspace);
  useKeepFocus(root);
  useRowStops(root);
  /** What another part of Mini asked to open while a dish was being written: it waits for an answer. */
  const [held, setHeld] = useState<{ screen: Screen; tab?: Tab } | null>(null), unsaved = useRef(false);
  useBrought((take) => onBroughtFiles(mini, take), (brought) => {
    // Which dishes are here already is part of the preview, and something half done stays.
    if (!data) return false;
    if (files?.way === "export" || planning || sharing || held || jotting || finished) return IN_THE_WAY;
    setFiles({ way: "import", brought });
  });
  /** The note for next time that is being written: what another part of Mini asked to open does not take its place. */
  const noteOpen = useRef(false);
  noteOpen.current = !!jotting;
  const visit = (to: Parameters<typeof arrive>[0]): void => { if (unsaved.current) setHeld(to); else arrive(to); };
  const inTheWay = (): boolean => { if (noteOpen.current) mini.ui.toast(IN_THE_WAY); return noteOpen.current; };
  const notes = useNotes(), weekly = useEveryWeek(), reminding = useReminder(), noting = useRef(false);
  const arrive = ({ screen: to, tab: on }: { screen: Screen; tab?: Tab }): void => { setHeld(null); setPlanning(null); setSharing(null); setJotting(null); setFinished(null); if (on) setTab(on); go(to); if (to.at === "tab") lookAnew(); };
  // A teammate's link to the shared list, the shared week, the shared dishes, or one of either.
  const shareTo = (key: string): void => {
    const [, kind, id = ""] = /^(dinner|dish):([A-Za-z0-9_-]{1,60})$/.exec(key) ?? [], on = kind === "dinner" ? "week" : kind === "dish" ? "dishes" : SHARED_TABS[key];
    if (!on) return;
    const to: Parameters<typeof arrive>[0] = { screen: kind === "dinner" ? { at: "dinner", id } : kind === "dish" ? { at: "team dish", id } : { at: "tab" }, tab: on };
    if (inTheWay()) return;
    setSide("shared");
    visit(to);
  };
  /** One of the person's own dishes, from what it is linked to in another app: it waits for the list. */
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen((key) => { const id = mineId(key); if (id) setLinked(id); else shareTo(key); }), []);
  useEffect(() => {
    if (!linked || !data) return;
    setLinked(null);
    if (!data.dishes.some((d) => d.id === linked)) { fail(new Error("That dish is not there any more.")); return; }
    const to: Parameters<typeof arrive>[0] = { screen: { at: "dish", id: linked } };
    if (inTheWay()) return;
    setSide("yours");
    visit(to);
  }, [linked, data]);

  const wanted = useRef(from);
  wanted.current = from;
  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      const now = dayOf(new Date()), [d, week, list, past, ahead, pantry, ready, made] = await Promise.all([call("cookbook.dishes.search.v1", { limit: 1000 }), call("cookbook.week.get.v1", { from: wanted.current }), call("cookbook.shopping.list.v1", {}), call("cookbook.week.get.v1", { from: addDays(now, -LATELY_DAYS), days: LATELY_DAYS }), call("cookbook.week.get.v1", { from: now, days: AHEAD_DAYS }), call("cookbook.pantry.get.v1", {}), call("cookbook.cook.now.v1", { missing: 20, limit: 1000 }), call("cookbook.cooked.list.v1", { limit: 1500 })]);
      if (mine !== asked.current) return;
      setData({ dishes: d.dishes, tags: d.tags, week, list, around: around([...past.days, ...ahead.days], now), pantry, cookNow: ready.dishes, cooked: made.cooked });
      setStamp((n) => n + 1);
      setError("");
    } catch (e) { if (mine === asked.current) setError(words(e)); }
  }, []);

  useEffect(() => { void refresh(); }, [from, today, refresh]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    const offs = [
      // What is kept of the team's rooms beside it is no news of one's own cookbook. While rooms open that is written many times
      // over, and each time the page would ask for all of it again.
      mini.on("storage.changed", (e) => { if (typeof e?.key !== "string" || !BESIDE.test(e.key)) soon(); }),
       mini.on("events.lagged", soon), mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.on("context", (c) => {
        if (c.workspace === workspace.current) return;
        // Another workspace has its own cookbook: nothing of the last one stays on screen.
        workspace.current = c.workspace;
        setPlace(c.workspace); setSide(null);
        lookAnew(); setData(null); setToasts([]); setHeld(null); setLinked(null); setSharing(null); setPlanning(null); setJotting(null); setFinished(null); setScreen({ at: "tab" }); void refresh();
      }),
      // Opened from the launcher, the widget, Notes' shelf, or with something another app hands over.
      mini.onViewParams((p, handoff) => {
        if (asksFirstStep(p)) setFirst((n) => n + 1);
        // Something shared that the launcher or a widget names, called what a teammate's link calls it.
        if (typeof p.shared === "string") { shareTo(p.shared); return; }
        const servings = typeof p.servings === "number" ? p.servings : undefined, sent = readSent(p);
        const to: Parameters<typeof arrive>[0] | null = sent ? { screen: { at: "form", sent, turn: ++ids } }
          : typeof p.dish === "string" ? { screen: { at: p.cook === true ? "cook" : "dish", id: p.dish, servings } }
          : isTab(p.tab) ? { screen: { at: "tab" }, tab: p.tab } : null;
        // A pane that was drawn again is told what it was opened with once more: a dish that was handed over then is not a new one.
        if (!to || (sent && handoff?.resume)) return;
        if (inTheWay()) return;
        // Their own dish or list, also when the shared side was last in front.
        if (!sent) setSide("yours");
        visit(to);
      }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, []);

  // A few dinners of one's own, planned since Cookbook was opened: Mini may offer to show them in Schedule.
  const dinnersOn = weeksAway === 0 ? data?.week.days.filter((d) => d.meals.length > 0) ?? [] : [];
  const few = useRef(crossing()).current(place, weeksAway === 0 && !!data, dinnersOn.length >= A_FEW), firstOn = few ? dinnersOn[0]?.date : undefined;
  useEffect(() => tellFirstDone(few ? { what: "dinners.planned", ...(firstOn ? { day: firstOn } : {}) } : null), [few, firstOn]);
  // Asked for the first step with nothing here yet: the dishes to pick from. With a dish kept, the app stays where it is.
  const none = data ? data.dishes.length === 0 : null;
  useEffect(() => { if (first && none && !unsaved.current) { setTab("dishes"); setSide("yours"); setScreen({ at: "tab" }); } }, [first, none]);

  const week = side === "shared" && dinners ? dinners.plan?.week : data?.week;
  const tonight = week?.days.find((d) => d.date === today)?.meals[0]?.name, left = data?.list.left ?? 0;
  const state = !data ? undefined : tab === "home" ? (data.pantry.things.length ? `${counted(data.pantry.things.length, "thing")} at home` : undefined) : tab === "shopping" ? (shared && side === "shared" ? sharedTitle(shared) : toBuyText(left)) : tab === "week" ? (tonight ? `Today: ${tonight}` : undefined) : side === "shared" && potDishes ? counted(teamRows.length, "dish", "dishes") : data.dishes.length ? counted(data.dishes.length, "dish", "dishes") : undefined;
  useEffect(() => { mini.ui.setTitle("Cookbook", state); }, [state]);

  /** The last message, and its Undo, stay behind with the screen it was about. */
  const go = (to: Screen): void => { if (screen.at === "tab" && to.at !== "tab") { opener.current = openedFrom(); down.current = root.current?.parentElement?.scrollTop ?? 0; } setScreen(to); setToasts([]); root.current?.parentElement?.scrollTo?.({ top: 0 }); };
  /** How far down the list was, and what was looked for in each: Back finds the list as it was left. */
  const down = useRef(0), looks = useRef({ yours: freshLook(), shared: freshLook() });
  const lookAnew = (): void => { down.current = 0; looks.current = { yours: freshLook(), shared: freshLook() }; };
  /** Back to the lists, with the focus on the dish or the dinner the person was in, else on the button that brought them here. */
  const opener = useRef<ReturnType<typeof openedFrom> | null>(null);
  const leave = (id?: string): void => { const from = opener.current; go({ at: "tab" }); focusSoon(() => { if (root.current?.parentElement) root.current.parentElement.scrollTop = down.current; return (id ? root.current?.querySelector<HTMLElement>(`[data-dish="${CSS.escape(id)}"]`) : null) ?? from?.(root.current) ?? root.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]"); }); };

  const show = (text: string, actions: StackToast["actions"], icon: string): void => { const id = ++ids; setToasts([{ id, text, icon, duration: UNDO_WINDOW_MS, actions }]); };
  const fail = (e: unknown): void => show(words(e), undefined, "info");
  const tell = (text: string, undo?: Undo | (() => Promise<unknown>) | null, extra?: ToastExtra | readonly ToastExtra[]): void => {
    // Only the newest matters: two Undo buttons would be a guess.
    show(text, [
      ...(extra ? [extra].flat() as ToastExtra[] : []).map((x) => ({ label: x.label, run: () => { setToasts([]); x.run(); } })),
      ...(undo ? [{ label: "Undo", run: async () => {
        setToasts([]);
        try { if (typeof undo === "function") await undo(); else await mini.call(undo.action, undo.input); } catch (e) { fail(e); }
        await refresh();
      } }] : []),
    ], "check");
  };
  const onSide = (s: Side): void => { setSide(s); setToasts([]); };
  const showList = (on: Side): ToastExtra => ({ label: "Show list", run: () => { setTab("shopping"); setSide(on); go({ at: "tab" }); } });

  const desk: Desk = {
    today, tell, fail, refresh,
    openDish: (id, servings) => go({ at: "dish", id, servings }),
    editDish: (id) => go({ at: "form", id }),
    cook: (id, servings) => go({ at: "cook", id, servings }),
    planDish: setPlanning,
    bringIn: () => setFiles({ way: "import" }),
    takeOut: (dish) => setFiles({ way: "export", dish }),
    shareDish: pot?.mayWrite ? (dish) => setSharing({ one: dish }) : undefined,
    shopFor: async ({ id }, servings) => {
      const add = async (again: boolean): Promise<void> => {
        try {
          const r = await call("cookbook.shopping.add.v1", { dish: id, servings, again });
          if (r.already.length) tell(r.message, undefined, { label: "Add again", run: () => void add(true) });
          else tell(r.message, r.undo, r.added.length ? showList("yours") : undefined);
          await refresh();
        } catch (e) { fail(e); }
      };
      await add(false);
    },
    toNote: !notes ? undefined : async (text, done) => {
      if (noting.current) return;
      noting.current = true;
      try {
        const id = await makeNote(text, () => tell("Mini asks you first whether Cookbook may add a note."));
        tell(done, undefined, { label: "Open note", run: () => openNote(id) });
      } catch (e) { fail(e); } finally { noting.current = false; }
    },
    everyWeek: weekly ? everyWeek : undefined,
    deleteDish: async ({ id }) => {
      try {
        const r = await call("cookbook.dish.delete.v1", { id });
        if (screen.at !== "tab") leave();
        await refresh();
        tell(r.message, r.undo);
      } catch (e) { fail(e); }
    },
  };

  /** The dishes that were ticked, a dinner for each, and what to buy for them. Where one step fails, the ones before it are taken back. */
  async function planFirstWeek(picks: FirstDish[], people: number): Promise<void> {
    const undos: Undo[] = [], days = dinnerDays(today, new Date().getHours(), picks.length);
    const back = async (): Promise<void> => { for (const u of undos.reverse()) await mini.call(u.action, u.input); };
    const kept = <T extends { undo?: Undo | null }>(r: T): T => { if (r.undo) undos.push(r.undo); return r; };
    try {
      for (const [i, p] of picks.entries()) {
        const { dish } = kept(await call("cookbook.dish.add.v1", p));
        kept(await call("cookbook.week.plan.v1", { date: days[i], dish: dish.id, servings: people }));
      }
      const r = kept(await call("cookbook.shopping.add.v1", { from: today, days: WEEK }));
      setTab("week"); setSide("yours"); setWeeksAway(0);
      await refresh();
      tell(`Planned ${counted(picks.length, "dinner")} for ${people}. ${toBuyText(r.left)}.`, back, showList("yours"));
    } catch (e) { await back().catch(() => {}); await refresh(); fail(e); }
  }
  const saved = (d: DishOut, message: string, undo: Undo | undefined, isNew: boolean): void => { if (isNew) lookAnew(); void refresh(); go({ at: "dish", id: d.id }); tell(message, isNew && undo ? async () => { await mini.call(undo.action, undo.input); leave(); } : undo); };
  const change = async (work: () => Promise<Done> | undefined): Promise<void> => { try { const r = await work(); await refresh(); if (r) tell(r.message, r.undo); } catch (e) { fail(e); } };
  const teamActs: TeamActs = {
    open: (d) => go({ at: "team dish", id: d.id }),
    wish: (d, on) => void change(() => pot?.wish(d, on)),
    plan: dinners?.plan?.mayWrite ? ({ id, name, serves }) => setPlanning({ id, name, serves, team: true }) : undefined,
    keep: (d) => void change(async () => { const dish = pot?.value(d.id); if (!dish) throw new Error(GONE_DISH); return keepDish(dish); }),
    takeOff: (d) => void change(async () => { const r = await pot?.takeOff(d); if (screen.at === "team dish") leave(); return r as Done; }),
  };
  const dinnersOnDays = useMemo(() => { const on = new Map<string, string[]>(); for (const d of planned ?? []) on.set(d.date, [...(on.get(d.date) ?? []), d.name]); return on; }, [planned]);
  const row = (id: string): DishRow | undefined => data?.dishes.find((d) => d.id === id);
  /** What a dish took of what is at home: asked about once it is done. */
  const tookOf = (id: string): Pantry["things"] => { const items = row(id)?.items ?? []; return data?.pantry.things.filter((t) => items.some((i) => covers(t.name, i))) ?? []; };
  const cookedDays = data?.cooked, made = useMemo(() => histories((cookedDays ?? []).map((c, i) => ({ ...c, at: -i }))), [cookedDays]);
  const missingOf = (id: string): string => { const d = data?.cookNow.find((x) => x.id === id); return d ? missingText(d) : ""; };
  const isMine = (id: string): boolean => !!row(id);
  // Of what the team shares only a dish is named, never a dinner or the shopping list.
  const own = screen.at === "dish" || screen.at === "cook" ? row(screen.id) : undefined;
  const teams = screen.at === "team dish" || (screen.at === "cook shared" && screen.from === "team dish") ? teamRows.find((d) => d.id === screen.id) : undefined;
  const linkable = own ? { key: mineKey(own.id), title: own.name } : teams && { key: `dish:${teams.id}`, title: teams.name };
  useEffect(() => { mini.shared?.linkable?.(linkable ?? null); }, [linkable?.key, linkable?.title]);

  // Another place, dish or step settles under the tabs, and so does the list once the first dish is in it.
  const panel = useRef<HTMLDivElement>(null);
  useSettled(panel, screen.at === "tab" ? (tab === "dishes" && data && !data.dishes.length ? "first" : tab) : `${screen.at} ${screen.id ?? ""}`);

  return (
    <main class="cookbook mini-root">
      <div class="column" ref={root}>
        {screen.at === "tab" && <Tabs label="Cookbook" items={[...TABS]} value={tab} onChange={(t) => {
          setTab(t); setToasts([]); lookAnew();
          // Until they pick: the shared one when only that has something on it.
          if (picked || !data) return;
          if (t === "shopping" && !data.list.left && !data.list.ticked && shared?.shop?.list.left) setSide("shared");
          if (t === "week" && !data.week.days.some((d) => d.meals.length) && dinners?.plan?.week.days.some((d) => d.meals.length)) setSide("shared");
        }} />}
        {data && <ErrorNote error={error} />}
        {data && screen.at === "tab" && <CookingLine today={today} isMine={isMine} onCook={(id) => go({ at: "cook", id })} />}
        <div class="panel" ref={panel}>
        {!data ? (
          error ? <EmptyPanel kind="error" title="Your cookbook could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} />
            : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></Waiting>
        ) : screen.at === "dish" ? <DishPage key={screen.id} id={screen.id} name={row(screen.id)?.name ?? ""} servings={screen.servings} stamp={stamp} when={whenText(data.around.when.get(screen.id), today, true)} missing={missingOf(screen.id)} made={data.cooked.filter((c) => c.dish === screen.id)} desk={desk} onBack={() => leave(screen.id)} />
          : screen.at === "cook" ? <CookView key={screen.id} id={screen.id} name={row(screen.id)?.name ?? ""} servings={screen.servings} today={today} isMine={isMine} onOther={(id) => go({ at: "cook", id })} onBack={() => go({ at: "dish", id: screen.id, servings: screen.servings })} onFinish={(people) => { const { id, servings } = screen;
            // The day is kept by itself. The page of the dish asks how it was, and takes the day off again.
            void call("cookbook.cooked.add.v1", { dish: id, servings: people }).then(() => refresh(), fail);
            const name = row(id)?.name; go({ at: "dish", id, servings }); if (name) tell(`${name} is done.`, undefined, [...(tookOf(id).length ? [{ label: "Used something up", run: () => setFinished({ name, things: tookOf(id) }) }] : []), { label: "Add a note", run: () => setJotting({ id, name }) }]); }} />
          : screen.at === "dinner" ? <SharedDish key={screen.id} id={screen.id} servings={screen.servings} shared={dinners} eaters={eaters} desk={desk} onCook={(dish) => go({ at: "cook shared", id: screen.id, dish, from: "dinner" })} onBack={() => leave(screen.id)} />
          : screen.at === "team dish" ? <TeamDishPage key={screen.id} id={screen.id} servings={screen.servings} shared={pot} eaters={eaters} row={teamRows.find((d) => d.id === screen.id)} acts={teamActs} desk={desk} onCook={(dish) => go({ at: "cook shared", id: screen.id, dish, from: "team dish" })} onBack={() => leave(screen.id)} />
          : screen.at === "cook shared" ? <CookView key={screen.id} id={`${screen.from} ${screen.id}`} name={screen.dish.name} given={screen.dish} today={today} isMine={isMine} onOther={(id) => go({ at: "cook", id })} onBack={() => go({ at: screen.from, id: screen.id, servings: screen.dish.servings })} />
          : screen.at === "cooked" ? <CookedPage days={data.cooked} isMine={isMine} desk={desk} onBack={() => leave()} />
          : screen.at === "form" ? <DishForm key={screen.id ?? `new${screen.turn ?? ""}`} id={screen.id} paste={screen.paste} name={screen.name} sent={screen.sent} tags={data.tags} unsaved={unsaved} onSaved={saved} onBack={() => (screen.id ? go({ at: "dish", id: screen.id }) : leave())} />
          : tab === "dishes" ? <DishesTab look={looks.current.shared} shared={pot} rows={teamRows} side={side} onSide={onSide} own={data.dishes.length} acts={teamActs} onShare={() => setSharing({})}
              yours={<DishesPage look={looks.current.yours} dishes={data.dishes} tags={data.tags} desk={desk} order={order} onOrder={setOrder} around={data.around} made={made} onCooked={() => go({ at: "cooked" })} onAdd={(paste, name) => go({ at: "form", paste, name })} asked={first} onPlanWeek={planFirstWeek} />} />
          : tab === "week" ? <WeekTab week={data.week} onPick={none ? () => setTab("dishes") : undefined} shared={dinners} eaters={eaters} side={side} onSide={onSide} dishes={side === "shared" && dinners ? toPlan(data.dishes, teamRows) : data.dishes} rows={teamRows} away={weeksAway} onWeek={setWeeksAway} desk={desk} showList={showList} reminding={reminding}
              onDinner={(m, cook) => { const at = cook ? dinners?.dish(m.id) : null; go(at ? { at: "cook shared", id: m.id, dish: at.dish, from: "dinner" } : { at: "dinner", id: m.id }); }} />
          : tab === "home" ? <PantryPage pantry={data.pantry} dishes={data.cookNow} hasDishes={data.dishes.length > 0} desk={desk} onDishes={() => { setTab("dishes"); setSide("yours"); }} />
          : <ShoppingTab list={data.list} shared={shared} trips={trips} side={side} onSide={onSide} desk={desk} onList={(list) => setData({ ...data, list })} hasPlan={!!week?.days.some((d) => d.meals.some((m) => m.dish))} onPlan={() => setTab("week")} />}
        </div>
      </div>
      {files?.way === "import" && <ImportDialog dishes={data?.dishes ?? []} brought={files.brought} desk={desk} onClose={() => setFiles(null)} />}
      {files?.way === "export" && <ExportDialog dishes={data?.dishes ?? []} dish={files.dish} desk={desk} onClose={() => setFiles(null)} />}
      {planning && data && <PlanDialog dish={planning} side={planning.team ? "shared" : side} weeks={{ ...(planning.team ? {} : { yours: { plan: ownWeek(data.week, desk).plan, on: data.around.on, notFor: namedText(data.week.avoid ?? []) } }), ...(dinners?.plan?.mayWrite ? { shared: { plan: dinners.plan.plan, place: dinners.place, notFor: eaters?.notFor, on: dinnersOnDays } } : {}) }} dishes={planning.team ? teamRows : data.dishes} desk={desk} onClose={() => setPlanning(null)} />}
      {finished && <UsedUpDialog dish={finished.name} things={finished.things} desk={desk} onClose={() => setFinished(null)} />}
      {jotting && <NoteDialog dish={jotting} desk={desk} onClose={() => setJotting(null)} />}
      {sharing && pot && data && <ShareDishesDialog one={sharing.one} dishes={data.dishes} shared={pot} rows={teamRows} desk={desk} onClose={() => setSharing(null)} onDone={() => { setSharing(null); if (screen.at === "tab") setSide("shared"); }} />}
      {held && (
        <Dialog title={held.screen.at === "form" ? "Open the new dish?" : "Leave without saving?"} sub="The dish you are writing is not saved yet." width={380} onClose={() => setHeld(null)}
          footer={<><Button onClick={() => setHeld(null)}>Keep writing</Button><Button kind="danger" onClick={() => { unsaved.current = false; arrive(held); }}>{held.screen.at === "form" ? "Discard and open" : "Discard"}</Button></>} />
      )}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden items={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </main>
  );
}
