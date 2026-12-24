// The three places of the app and the screens inside them. App holds what is on screen and what was read; every change goes
// through the worker's actions, and what the worker answers is what is shown.
import { mini } from "@mini/sdk";
import { EmptyPanel, ErrorNote, Skeleton, type StackToast, Tabs, ToastStack, UNDO_WINDOW_MS, useKeepFocus } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { type DishOut, toBuyText } from "./answers";
import { call, type Desk, type ToastExtra, type Undo, words } from "./api";
import { CookView } from "./CookView";
import { addDays, dayOf, WEEK } from "./days";
import type { DishRow } from "./dish";
import { DishesPage } from "./DishesPage";
import { DishForm } from "./DishForm";
import { DishPage } from "./DishPage";
import { ExportDialog } from "./ExportDialog";
import { ImportDialog } from "./ImportDialog";
import { focusSoon } from "./parts";
import { PlanDialog } from "./PlanDialog";
import { SAMPLES } from "./samples";
import { counted } from "./sentences";
import { ShoppingPage } from "./ShoppingPage";
import { WeekPage } from "./WeekPage";
import type { ListOut, WeekOut } from "./worker";

type Tab = "dishes" | "week" | "shopping";
type Screen =
  | { at: "tab" }
  | { at: "dish"; id: string; servings?: number }
  | { at: "cook"; id: string; servings?: number }
  /** `id`: change this dish. `paste`: begin with a whole recipe as text. */
  | { at: "form"; id?: string; paste?: boolean };
interface Data { dishes: DishRow[]; tags: { name: string; count: number }[]; week: WeekOut; list: ListOut }

const TABS = [{ value: "dishes", label: "Dishes" }, { value: "week", label: "This week" }, { value: "shopping", label: "Shopping" }] as const;
const isTab = (v: unknown): v is Tab => TABS.some((t) => t.value === v);
/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;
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
  const [planning, setPlanning] = useState<{ id: string; name: string; serves: number } | null>(null);
  /** Recipes coming in or going out as a file; `dish`: only this one. */
  const [files, setFiles] = useState<{ way: "import" } | { way: "export"; dish?: { id: string; name: string } } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const root = useRef<HTMLDivElement>(null), asked = useRef(0), workspace = useRef(mini.context?.workspace);
  useKeepFocus(root);

  const from = addDays(today, weeksAway * WEEK), wanted = useRef(from);
  wanted.current = from;
  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      const [d, week, list] = await Promise.all([call("cookbook.dishes.search.v1", { limit: 1000 }), call("cookbook.week.get.v1", { from: wanted.current }), call("cookbook.shopping.list.v1", {})]);
      if (mine !== asked.current) return;
      setData({ dishes: d.dishes, tags: d.tags, week, list });
      setStamp((n) => n + 1);
      setError("");
    } catch (e) { if (mine === asked.current) setError(words(e)); }
  }, []);

  useEffect(() => { void refresh(); }, [from, today, refresh]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    const offs = [
      mini.on("storage.changed", soon), mini.on("events.lagged", soon), mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.on("context", (c) => {
        if (c.workspace === workspace.current) return;
        // Another workspace has its own cookbook: nothing of the last one stays on screen.
        workspace.current = c.workspace;
        setData(null); setToasts([]); setScreen({ at: "tab" }); void refresh();
      }),
      // Opened from the launcher or the widget.
      mini.onViewParams((p) => {
        const servings = typeof p.servings === "number" ? p.servings : undefined;
        if (typeof p.dish === "string") setScreen({ at: p.cook === true ? "cook" : "dish", id: p.dish, servings });
        else if (isTab(p.tab)) { setTab(p.tab); setScreen({ at: "tab" }); }
      }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, []);

  const tonight = data?.week.days.find((d) => d.date === today)?.meals[0]?.name, left = data?.list.left ?? 0;
  const state = !data ? undefined : tab === "shopping" ? toBuyText(left) : tab === "week" ? (tonight ? `Today: ${tonight}` : undefined) : data.dishes.length ? counted(data.dishes.length, "dish", "dishes") : undefined;
  useEffect(() => { mini.ui.setTitle("Cookbook", state); }, [state]);

  /** The last message, and its Undo, stay behind with the screen it was about. */
  const go = (to: Screen): void => { setScreen(to); setToasts([]); root.current?.parentElement?.scrollTo?.({ top: 0 }); };
  /** Back to the lists, with the focus on the dish the person was in. */
  const leave = (id?: string): void => { go({ at: "tab" }); focusSoon(() => (id ? root.current?.querySelector<HTMLElement>(`[data-dish="${CSS.escape(id)}"]`) : null) ?? root.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")); };

  const show = (text: string, actions: StackToast["actions"], icon: string): void => { const id = ++ids; setToasts([{ id, text, icon, duration: UNDO_WINDOW_MS, actions }]); };
  const fail = (e: unknown): void => show(words(e), undefined, "info");
  const tell = (text: string, undo?: Undo | (() => Promise<unknown>), extra?: ToastExtra): void => {
    // Only the newest matters: two Undo buttons would be a guess.
    show(text, [
      ...(extra ? [{ label: extra.label, run: () => { setToasts([]); extra.run(); } }] : []),
      ...(undo ? [{ label: "Undo", run: async () => {
        setToasts([]);
        try { if (typeof undo === "function") await undo(); else await mini.call(undo.action, undo.input); } catch (e) { fail(e); }
        await refresh();
      } }] : []),
    ], "check");
  };
  const showList: ToastExtra = { label: "Show list", run: () => { setTab("shopping"); go({ at: "tab" }); } };

  const desk: Desk = {
    today, tell, fail, refresh,
    openDish: (id, servings) => go({ at: "dish", id, servings }),
    editDish: (id) => go({ at: "form", id }),
    cook: (id, servings) => go({ at: "cook", id, servings }),
    planDish: setPlanning,
    bringIn: () => setFiles({ way: "import" }),
    takeOut: (dish) => setFiles({ way: "export", dish }),
    shopFor: async ({ id }, servings) => {
      const add = async (again: boolean): Promise<void> => {
        try {
          const r = await call("cookbook.shopping.add.v1", { dish: id, servings, again });
          if (r.already.length) tell(r.message, undefined, { label: "Add again", run: () => void add(true) });
          else tell(r.message, r.undo, r.added.length ? showList : undefined);
          await refresh();
        } catch (e) { fail(e); }
      };
      await add(false);
    },
    deleteDish: async ({ id }) => {
      try {
        const r = await call("cookbook.dish.delete.v1", { id });
        if (screen.at !== "tab") leave();
        await refresh();
        tell(r.message, r.undo);
      } catch (e) { fail(e); }
    },
  };

  async function addSamples(): Promise<void> {
    const undos: Undo[] = [];
    try {
      for (const s of SAMPLES) { const r = await call("cookbook.dish.add.v1", s); if (r.undo) undos.push(r.undo); }
      await refresh();
      tell(`Added ${counted(SAMPLES.length, "dish", "dishes")}. Delete the ones you do not want.`, async () => { for (const u of undos.reverse()) await mini.call(u.action, u.input); });
      focusSoon(() => root.current?.querySelector<HTMLElement>("[data-dish]"));
    } catch (e) { await refresh(); fail(e); }
  }
  const saved = (d: DishOut, message: string, undo: Undo | undefined, isNew: boolean): void => { void refresh(); go({ at: "dish", id: d.id }); tell(message, isNew && undo ? async () => { await mini.call(undo.action, undo.input); leave(); } : undo); };
  const row = (id: string): DishRow | undefined => data?.dishes.find((d) => d.id === id);

  return (
    <main class="cookbook mini-root">
      <div class="column" ref={root}>
        {screen.at === "tab" && <Tabs label="Cookbook" items={[...TABS]} value={tab} onChange={(t) => { setTab(t); setToasts([]); }} />}
        {data && <ErrorNote error={error} />}
        {!data ? (
          error ? <EmptyPanel kind="error" title="Your cookbook could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} />
            : <div class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></div>
        ) : screen.at === "dish" ? <DishPage key={screen.id} id={screen.id} name={row(screen.id)?.name ?? ""} servings={screen.servings} stamp={stamp} desk={desk} onBack={() => leave(screen.id)} />
          : screen.at === "cook" ? <CookView key={screen.id} id={screen.id} name={row(screen.id)?.name ?? ""} servings={screen.servings} today={today} onBack={() => go({ at: "dish", id: screen.id, servings: screen.servings })} />
          : screen.at === "form" ? <DishForm key={screen.id ?? "new"} id={screen.id} paste={screen.paste} tags={data.tags} onSaved={saved} onPaste={(paste) => setScreen({ at: "form", paste })} onBack={() => (screen.id ? go({ at: "dish", id: screen.id }) : leave())} />
          : tab === "dishes" ? <DishesPage dishes={data.dishes} tags={data.tags} desk={desk} onAdd={(paste) => go({ at: "form", paste })} onSamples={() => void addSamples()} />
          : tab === "week" ? <WeekPage week={data.week} dishes={data.dishes} away={weeksAway} onWeek={setWeeksAway} desk={desk} showList={showList} />
          : <ShoppingPage list={data.list} desk={desk} onList={(list) => setData({ ...data, list })} hasPlan={data.week.days.some((d) => d.meals.some((m) => m.dish))} onPlan={() => setTab("week")} />}
      </div>
      {planning && <PlanDialog dish={planning} dishes={data?.dishes ?? []} desk={desk} onClose={() => setPlanning(null)} />}
      {files?.way === "import" && <ImportDialog dishes={data?.dishes ?? []} desk={desk} onClose={() => setFiles(null)} />}
      {files?.way === "export" && <ExportDialog dishes={data?.dishes ?? []} dish={files.dish} desk={desk} onClose={() => setFiles(null)} />}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden items={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </main>
  );
}
