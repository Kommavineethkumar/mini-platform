// The three places of the app and the screens inside them. App holds what is on screen and what was read; every change goes
// through the worker's actions, and what the worker answers is what is shown.
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { mineId } from "@mini/sdk/linked";
import { asksFirstStep, Button, Dialog, EmptyPanel, ErrorNote, openedFrom, Segmented, Select, Skeleton, type StackToast, Tabs, ToastStack, UNDO_WINDOW_MS, useFirstField, useKeepFocus, useSettle, SETTLE_SM, Waiting } from "@mini/kit";
import type { RefObject } from "preact";
import { homeWeek } from "@mini/types/region";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PlanOut, WorkoutOut } from "./answers";
import { copyText } from "@mini/kit/src/copyText";
import { call, type CurrentOut, type Desk, type ExerciseOut, isGone, messageOf, newBests, saveFile, type SetupOut, type StartFrom, type TakeBack } from "./api";
import { ASIDE_TEXT, asideKeys, newlyAside } from "./aside";
import { CopiesDialog } from "./CopiesDialog";
import { dayOf } from "./days";
import { EntryLine } from "./EntryLine";
import { ExercisePage, ExercisesTab, ImportWorkouts, Now, PlanForm, PlansTab, EditWorkout, WorkoutPage } from "./later";
import { focusSoon, More, restsWith, Rows, under } from "./parts";
import type { PlanDraft } from "./Plans";
import { useRowStops } from "@mini/kit/src/rowStops";
import { counted, guessUnits } from "./sets";
import { WorkoutsTab } from "./WorkoutsTab";

type Tab = "workouts" | "plans" | "exercises";
type Screen = { at: "tab" } | { at: "now" } | { at: "workout"; id: string } | { at: "edit"; workout: WorkoutOut } | { at: "exercise"; id: string } | { at: "plan"; plan: PlanDraft };
interface Data { setup: SetupOut; workouts: WorkoutOut[]; thisWeek: number; more: boolean; plans: PlanOut[]; exercises: ExerciseOut[]; current: CurrentOut }

const TABS = [{ value: "workouts", label: "Workouts" }, { value: "plans", label: "Plans" }, { value: "exercises", label: "Exercises" }] as const;
/** Workouts read at first and with every "Show earlier", and the most one call gives. */
const PAGE = 30, CALL_MAX = 200;
/** Several stored values change together: they are read once. */
const SETTLE_MS = 120;
/** How long the workout just added stays marked. */
const MARK_MS = 4000;
/** Plans in the menu of "Start"; the rest are on their own tab. */
const MENU_PLANS = 7;
let ids = 0;

/** The newest workouts, as many as wanted, and whether there are more. */
async function readWorkouts(wanted: number): Promise<Pick<Data, "workouts" | "thisWeek" | "more">> {
  const { workouts, thisWeek, next } = await call("workouts.recent.v1", { limit: Math.min(wanted, CALL_MAX) }), all = [...workouts];
  let before = next;
  while (before !== undefined && all.length < wanted) {
    const r = await call("workouts.recent.v1", { limit: Math.min(wanted - all.length, CALL_MAX), before });
    all.push(...r.workouts);
    before = r.next;
  }
  return { workouts: all, thisWeek, more: before !== undefined };
}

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
function timeZone(): string | undefined { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } }

/** Before anything is written down: the keyboard goes to the line. */
function First({ page, asked }: { page: RefObject<HTMLElement>; asked: number }) { useFirstField(page, asked); return null; }

export function App() {
  const today = useToday();
  const [tab, setTab] = useState<Tab>("workouts"), [trail, setTrail] = useState<Screen[]>([]), screen: Screen = trail[trail.length - 1] ?? { at: "tab" };
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [stamp, setStamp] = useState(0), [limit, setLimit] = useState(PAGE);
  const [text, setText] = useState(""), [newest, setNewest] = useState<string | null>(null), [toasts, setToasts] = useState<StackToast[]>([]), [said, setSaid] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [settings, setSettings] = useState(false), [copies, setCopies] = useState({ any: false, open: false }), [first, setFirst] = useState(0), [wish, setWish] = useState<StartFrom | "now" | null>(null);
  const [linked, setLinked] = useState<{ key: string } | { plan: string } | null>(null), typed = useRef(false);
  const [importing, setImporting] = useState<{ files?: BroughtFile[] } | null>(null);
  const page = useRef<HTMLElement>(null), column = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), line = useRef<HTMLInputElement>(null), asked = useRef(0), wanted = useRef(limit);
  wanted.current = limit;
  // The column is there from the first drawing on, also while it only waits: both of these are set up once.
  useKeepFocus(column);
  useRowStops(column);

  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      let setup = await call("workouts.setup.get.v1", {});
      // The worker guesses from the time zone; where that says nothing, the language does. It stays a guess, so the first unit
      // the person types is the one that shows.
      if (!setup.decided) { const u = guessUnits(navigator.languages ?? [navigator.language], timeZone()); if (u.weight !== setup.weightUnit || u.distance !== setup.distanceUnit) setup = await call("workouts.setup.set.v1", { weightUnit: u.weight, distanceUnit: u.distance, guess: true }); }
      const { first } = homeWeek();
      if (first !== setup.weekStart) setup = await call("workouts.setup.set.v1", { weekStart: first });
      const [r, plans, exercises, current] = await Promise.all([readWorkouts(wanted.current), call("workouts.plan.list.v1", {}), call("workouts.exercise.list.v1", {}), call("workouts.current.get.v1", {})]);
      if (mine !== asked.current) return;
      setData({ setup, ...r, plans: plans.plans, exercises: exercises.exercises, current });
      setStamp((n) => n + 1);
      setError("");
    } catch (e) { if (mine === asked.current) setError(messageOf(e)); }
  }, []);
  useEffect(() => { void refresh(); }, [today, limit, refresh]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    // Every number typed in the workout under way is saved: then only that workout is read again.
    const onlyCurrent = (): void => { call("workouts.current.get.v1", {}).then((current) => setData((d) => d && { ...d, current }), () => {}); };
    const offs = [
      mini.on("storage.changed", (e) => { if (e?.key === "current") onlyCurrent(); else soon(); }), mini.on("events.lagged", soon), mini.on("visibility", (visible) => { if (visible) soon(); }), mini.on("context", soon),
      // Opened from the launcher or the widget.
      mini.onViewParams((p, handoff) => {
        if (asksFirstStep(p)) setFirst((n) => n + 1);
        if (typeof p.workout === "string") setTrail([{ at: "workout", id: p.workout }]);
        // The way back from an event in Schedule. A pane that is drawn again stays where the person went since.
        if (typeof p.plan === "string" && !handoff?.resume) setLinked({ plan: p.plan });
        if (p.plans === true) { setTab("plans"); setTrail([]); }
        if (typeof p.exercise === "string") setTrail([{ at: "exercise", id: p.exercise }]);
        // A pane that is drawn again hears what it was opened with once more: that begins no second workout.
        if (typeof p.start === "string" && !handoff?.resume && !handoff?.redelivered) setWish(p.start ? { plan: p.start } : {});
        if (p.current === true) setWish("now");
      }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [refresh]);

  /** What could not be read was put aside: that is said once, and as long as there are copies the menu leads to them. */
  async function lookAside(): Promise<void> {
    const cap: Parameters<typeof asideKeys>[0] = (...a) => mini.cap(...a), keys = await asideKeys(cap);
    setCopies((c) => (c.any === keys.length > 0 ? c : { ...c, any: keys.length > 0 }));
    if (await newlyAside(cap, keys)) show(ASIDE_TEXT, [{ label: "See copies", run: () => { setToasts([]); setCopies({ any: true, open: true }); } }], true);
  }
  useEffect(() => { if (stamp) lookAside().catch(() => { /* asked again with the next change */ }); }, [stamp]);
  useEffect(() => { if (!newest) return; const t = setTimeout(() => setNewest(null), MARK_MS); return () => clearTimeout(t); }, [newest]);

  const work = data?.current.current ?? null;
  // The app opens where the person left off: in the workout under way. A workout that is no longer there closes its screen.
  const opened = useRef(false);
  useEffect(() => {
    if (!data) return;
    if (!opened.current) { opened.current = true; if (work && !trail.length && !wish) setTrail([{ at: "now" }]); }
    if (!work && trail.some((s) => s.at === "now")) setTrail((t) => t.filter((s) => s.at !== "now"));
    if (wish) { setWish(null); if (work) setTrail([{ at: "now" }]); else if (wish !== "now") start(wish); }
  }, [data, wish]);

  const state = !data ? undefined : work ? "Under way" : data.thisWeek ? `${data.thisWeek} this week` : undefined;
  // While the person rests, the title of the pane counts down too: they may be looking at something else in Mini meanwhile.
  const resting = useRef<string | null>(null), stands = useRef(state);
  stands.current = state;
  const band = useCallback((text: string | null): void => { if (resting.current === text) return; resting.current = text; mini.ui.setTitle("Workouts", text ?? stands.current); }, []);
  useEffect(() => { mini.ui.setTitle("Workouts", resting.current ?? state); }, [state]);
  const where = `${screen.at} ${"id" in screen ? screen.id : ""} ${screen.at === "tab" ? tab : ""}`;
  useSettle(panel, where, SETTLE_SM);

  const show = (t: string, actions: StackToast["actions"], bad = false): void => { const id = ++ids; setToasts([{ id, text: t, duration: UNDO_WINDOW_MS, ...(bad ? { kind: "warn" as const, icon: "warn" } : { icon: "check" }), actions }]); };
  const fail = (e: unknown): void => show(messageOf(e), undefined, true);
  // Only the newest matters: two Undo buttons would be a guess.
  const tell = (message: string, undo?: TakeBack): void => show(message, undo && [{ label: "Undo", run: async () => {
    setToasts([]);
    try { if (typeof undo === "function") await undo(); else await mini.call(undo.action, undo.input); setSaid("Undone."); } catch (e) { fail(e); }
    await refresh();
  } }]);

  // Every screen remembers what it was opened from, so the way back gives the keyboard to it.
  const openers = useRef<ReturnType<typeof openedFrom>[]>([]);
  const top = (): void => { page.current?.scrollTo?.({ top: 0 }); };
  const go = (to: Screen): void => { openers.current.push(openedFrom()); setTrail((t) => [...t, to]); setToasts([]); top(); };
  const back = (): void => {
    const from = openers.current.pop();
    // What was taken out of a form goes back into that form only: its Undo leaves with it.
    if (screen.at === "plan" || screen.at === "edit") setToasts([]);
    setTrail((t) => t.slice(0, -1));
    top();
    focusSoon(() => from?.(column.current) ?? column.current?.querySelector<HTMLElement>("h1[tabindex], [role=tab][aria-selected=true]"));
  };
  const home = (): void => { openers.current = []; setTrail([]); setTab("workouts"); top(); focusSoon(() => column.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")); };

  // One that is linked to something in another app, or the plan an event is for, once the lists are here.
  useEffect(() => mini.shared?.onOpen((key) => setLinked({ key })), []);
  useEffect(() => {
    if (linked === null || !data) return;
    const named = "plan" in linked, id = named ? linked.plan : mineId(linked.key), plan = data.plans.find((p) => p.id === id), missing = new Error(`That ${named ? "plan" : "workout"} is not there any more.`);
    // A workout under way stays under it: the way back leads there.
    const to = (there: Screen): void => { openers.current = []; setTrail(work ? [{ at: "now" }, there] : [there]); setTab(plan ? "plans" : "workouts"); setToasts([]); top(); };
    setLinked(null);
    if (typed.current || windowOpen()) fail(new Error("Finish or close what is open in Workouts first."));
    else if (plan) to({ at: "plan", plan });
    else if (named) { if (!work) setTab("plans"); fail(missing); }
    else if (!id) fail(missing);
    else call("workouts.get.v1", { id }).then(() => to({ at: "workout", id }), (e) => fail(isGone(e) ? missing : e));
  }, [linked, data]);

  function start(from: StartFrom): void {
    call("workouts.start.v1", from).then((current) => { setData((d) => d && { ...d, current }); openers.current = []; setTrail([{ at: "now" }]); setToasts([]); top(); void refresh(); }).catch(fail);
  }
  async function finish(): Promise<void> {
    try {
      const r = await call("workouts.finish.v1", {});
      setNewest(r.workout.id);
      home();
      const [bests] = await Promise.all([newBests(r.workout), refresh()]);
      tell(r.message + bests, async () => { if (r.undo) await mini.call(r.undo.action, r.undo.input); setTrail([{ at: "now" }]); });
    } catch (e) { fail(e); }
  }
  /** `quiet`: nothing was in it, so there is nothing to say or to bring back. */
  async function discard(quiet = false): Promise<void> {
    try { const r = await call("workouts.discard.v1", {}); home(); await refresh(); if (!quiet) tell(r.message, async () => { if (r.undo) await mini.call(r.undo.action, r.undo.input); setTrail([{ at: "now" }]); }); } catch (e) { fail(e); }
  }
  const remove = async (w: WorkoutOut): Promise<void> => {
    try { const r = await call("workouts.delete.v1", { id: w.id }); if (screen.at === "workout") back(); await refresh(); tell(r.message, r.undo); } catch (e) { fail(e); }
  };
  async function takeOut(way: "save" | "copy"): Promise<void> {
    try {
      const f = await call("workouts.export.v1", {}), what = counted(f.workouts, "workout");
      if (!(way === "save" ? saveFile(f.name, f.csv) : await copyText(f.csv))) throw new Error(`The table could not be ${way === "save" ? "saved" : "copied"} from this window.`);
      show(way === "save" ? `Saved ${what} as ${f.name}.` : `Copied ${what} as a table.`, undefined);
    } catch (e) { fail(e); }
  }

  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!data) return false;
    if (importing === null && (windowOpen() || screen.at === "edit" || screen.at === "plan")) return "Finish what is open in Workouts first.";
    setImporting({ files });
    return undefined;
  });

  const units = useMemo(() => ({ weight: data?.setup.weightUnit ?? "kg", distance: data?.setup.distanceUnit ?? "km" }) as const, [data?.setup.weightUnit, data?.setup.distanceUnit]);
  if (!data) {
    return (
      <main class="workouts mini-root" aria-busy={!error}><div ref={column} class="column">
        <h1 class="sr-only">Workouts</h1>
        {error ? <EmptyPanel kind="error" title="Your workouts could not be read" body={error} action={{ label: "Try again", onClick: () => void refresh() }} />
          : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton height={34} /><Skeleton height={44} /><Skeleton height={44} /></Waiting>}
      </div></main>
    );
  }
  const desk: Desk = {
    today, units, setup: data.setup, exercises: data.exercises, busy: work !== null, tell, fail, refresh, start, band, say: setSaid, typing: (on) => { typed.current = on; },
    openWorkout: (id) => go({ at: "workout", id }), openExercise: (id) => go({ at: "exercise", id }), edit: (workout) => go({ at: "edit", workout }), remove: (w) => void remove(w),
  };
  const none = data.workouts.length === 0, startMenu = (e: MouseEvent): void => { if (data.plans.length) setMenu(under(e)); else start({}); };
  const plansInMenu = data.plans.length > MENU_PLANS + 1 ? data.plans.slice(0, MENU_PLANS) : data.plans;

  return (
    <main ref={page} class="workouts mini-root" data-page-scroll="">
      <div ref={column} class="column">
        {screen.at === "tab" && <h1 class="sr-only">Workouts</h1>}
        {screen.at === "tab" && (
          <header class="head">
            <Tabs label="Workouts" items={[...TABS]} value={tab} onChange={(t) => { setTab(t); setToasts([]); }} />
            <span class="top-acts">
              {work ? <Button kind="primary" onClick={() => go({ at: "now" })}>Continue workout</Button> : !(none && tab === "workouts") && <Button kind={tab === "plans" && !data.plans.length ? undefined : "primary"} haspopup={data.plans.length ? "menu" : undefined} expanded={menu !== null} onClick={startMenu}>Start a workout</Button>}
              <More label="More" items={[
                { label: "Units and rest timer", icon: "sliders", sub: `${units.weight}, ${units.distance}`, onSelect: () => setSettings(true) },
                { label: "Import workouts", icon: "upload", onSelect: () => setImporting({}) },
                ...(none ? [] : [{ label: "Copy everything as a table", icon: "copy" as const, onSelect: () => void takeOut("copy") }, { label: "Save everything as a file", icon: "download" as const, onSelect: () => void takeOut("save") }]),
                ...(copies.any ? [{ label: "Kept copies", icon: "history" as const, onSelect: () => setCopies({ any: true, open: true }) }] : []),
              ]} />
            </span>
          </header>
        )}
        <ErrorNote error={error} />
        <p class="sr-only" role="status">{said}</p>
        <div ref={panel} class="panel">
          {screen.at === "now" && work ? <Now key={work.id} desk={desk} given={{ ...data.current, current: work }} onBack={(empty) => { if (empty) void discard(true); else if (trail.length > 1) back(); else home(); }} onFinish={finish} onDiscard={() => discard()} onSettings={() => setSettings(true)} onGone={() => void refresh()} />
            : screen.at === "workout" ? <WorkoutPage key={screen.id} desk={desk} id={screen.id} known={data.workouts.find((w) => w.id === screen.id)} stamp={stamp} onBack={back} />
            : screen.at === "edit" ? <EditWorkout key={screen.workout.id} desk={desk} workout={screen.workout} onSaved={back} onBack={back} />
            : screen.at === "exercise" ? <ExercisePage key={screen.id} desk={desk} id={screen.id} stamp={stamp} onBack={back} />
            : screen.at === "plan" ? <PlanForm key={screen.plan.id ?? "new"} desk={desk} plan={screen.plan} onSaved={back} onBack={back} />
            : tab === "plans" ? <PlansTab desk={desk} plans={data.plans} onEdit={(plan) => go({ at: "plan", plan })} />
            : tab === "exercises" ? <ExercisesTab desk={desk} />
            : (
              <>
                {none && first > 0 && <First page={page} asked={first} />}
                <EntryLine desk={desk} text={text} setText={setText} inputRef={line} onAdded={setNewest} />
                <WorkoutsTab desk={desk} workouts={data.workouts} more={data.more} newest={newest} onMore={() => setLimit((n) => n * 2)} onStart={() => start({})} onImport={() => setImporting({})} />
              </>
            )}
        </div>
      </div>
      {menu && <Rows label="Start a workout" at={menu} onClose={() => setMenu(null)} items={[
        ...plansInMenu.map((p) => ({ label: p.name, icon: "list" as const, onSelect: () => start({ plan: p.id }) })),
        ...(plansInMenu.length < data.plans.length ? [{ label: "All plans", icon: "right" as const, onSelect: () => setTab("plans") }] : []),
        { label: "Empty workout", icon: "plus", onSelect: () => start({}) },
      ]} />}
      {copies.open && <CopiesDialog desk={desk} onClose={() => setCopies((c) => ({ ...c, open: false }))} />}
      {importing && <ImportWorkouts desk={desk} brought={importing.files} onClose={() => setImporting(null)} />}
      {settings && <Settings desk={desk} onClose={() => setSettings(false)} />}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden items={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </main>
  );
}

function Settings({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { setup } = desk, set = (to: Partial<Omit<SetupOut, "decided" | "weekStart">>): void => { call("workouts.setup.set.v1", to).then(desk.refresh).catch(desk.fail); };
  return (
    <Dialog title="Units and rest timer" width={380} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div class="fields">
        <div class="unit"><span class="lbl">Weights</span><Segmented kind="choice" label="Weights" value={setup.weightUnit} onChange={(weightUnit) => set({ weightUnit })} items={[{ value: "kg", label: "Kilograms" }, { value: "lb", label: "Pounds" }]} /></div>
        <div class="unit"><span class="lbl">Distances</span><Segmented kind="choice" label="Distances" value={setup.distanceUnit} onChange={(distanceUnit) => set({ distanceUnit })} items={[{ value: "km", label: "Kilometres" }, { value: "mi", label: "Miles" }]} /></div>
        <p class="muted small">What you wrote down stays exact. Only how it shows changes.</p>
        <Select label="Rest timer between sets" value={String(setup.restSeconds)} options={restsWith(setup.restSeconds)} onChange={(v) => set({ restSeconds: Number(v) })} hint="It starts when you fill in a set, and makes no sound. An exercise can have its own, in its menu." />
      </div>
    </Dialog>
  );
}
