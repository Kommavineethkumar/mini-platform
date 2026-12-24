import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useSettle, SETTLE_SM, ToastStack } from "@mini/kit";
import { type Offer, partlyUndone, type Step, wayBack } from "./actions";
import { AgentQueueView } from "./AgentQueueView";
import { BacklogView } from "./BacklogView";
import { BackupView } from "./BackupView";
import { BarDryRunView, dryMarkFor, useBarDryRun } from "./BarDryRun";
import { categories, closeHourFromParams, explain, weeklyAnalytics, type Row } from "./core";
import { planDayOn } from "./planDay";
import { PatternsView } from "./PatternsView";
import { PromoteDialog } from "./PromoteDialog";
import { isTyping } from "./shortcuts";
import { ShortcutsSheet, useShortcutKeys } from "./ShortcutsSheet";
import { capitalWordsOn, plainSentences, twoWeeks } from "./sentences";
import { TodayView } from "./TodayView";

const inShell = () => typeof window !== "undefined" && window.parent !== window;

export const APP_NAME = "Capital";
export const TABS = ["Today", "7-day patterns", "Backlog", "Agent queue", "History & backup"] as const;
/** The most hours the view reads (`hour.list`'s limit); the dry run knows an hour past it may still be kept. */
const HOUR_LIMIT = 1000;
const WORKSPACE_CHANGED = "The workspace changed. Capital is loading it again.";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** The shell shows the app's name and this view's title; a stubbed SDK may not implement `setTitle`. */
function setTitle(title: string): void {
  try { mini.ui?.setTitle?.(title, APP_NAME); } catch { /* not hosted */ }
}

/** What a change that worked is called out loud: the lists on screen just redraw, which a screen reader does not notice. */
const DONE_WORDS: Record<string, string> = {
  "hour.plan": "Hour planned.", "hour.close": "Close-out saved.", "hour.update": "Hour changed.", "hour.delete": "Hour deleted.", "backlog.add": "Added to the backlog.", "backlog.complete": "Marked complete.",
  "task.queue": "Task queued.", "task.update": "Handed to Agent.", "backup.import": "Backup imported.", "promote.teamboard": "Shared to Board.",
};

export function App() {
  const [tab, setTab] = useState<string>("Today"), [hours, setHours] = useState<Row[]>([]), [backlog, setBacklog] = useState<Row[]>([]), [tasks, setTasks] = useState<Row[]>([]), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [intention, setIntention] = useState(""), [expectedOutput, setExpected] = useState(""), [category, setCategory] = useState<string>(categories[0]), [energy, setEnergy] = useState("Medium"), [promotion, setPromotion] = useState<Row | null>(null);
  const [said, setSaid] = useState("");
  // The last change: named on screen with an Undo for a few seconds, and taken back with Ctrl or Command Z until the next one.
  const [toast, setToast] = useState<Omit<Offer, "undos"> & { undo: boolean } | null>(null);
  const last = useRef<Offer | null>(null);
  const [closeHourId, setCloseHourId] = useState<{ id: string } | null>(null);
  const workspace = useRef(mini.context?.workspace);
  // Today starts afresh in another workspace: an hour being closed or changed, and a day being planned, belong to the one left.
  const [place, setPlace] = useState(workspace.current);
  // Bumped on every workspace switch so a read that began for the old workspace never lands on the new one.
  const generation = useRef(0);
  const shell = inShell();
  // Another section picked: its page settles into place below the section switcher.
  const page = useRef<HTMLDivElement>(null);
  useSettle(page, tab, SETTLE_SM);
  const weekly = useMemo(() => (tab === "7-day patterns" && loaded ? weeklyAnalytics(hours, today()) : undefined), [hours, loaded, tab]);
  // Capital in plain sentences (Labs): Capital's own `labsCapitalWords` setting, followed live. Worked out here from the hours
  // already loaded; it only reads, and it lives on the Patterns page alone, never in the private widgets.
  const [words, setWords] = useState(() => { try { return capitalWordsOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Plan the day in one go (Labs): Capital's own `labsPlanDayHours` setting, followed live. Nothing is read from the Board before its panel opens.
  const [planDay, setPlanDay] = useState(() => { try { return planDayOn(mini.settings); } catch { return false; } });
  const sentences = useMemo(() => (words && weekly ? plainSentences(twoWeeks(hours, today())) : null), [words, weekly, hours]);
  const call = <T,>(action: string, input: object = {}) => mini.call<T>(`capital.${action}.v1`, input);
  async function refresh() {
    const started = generation.current;
    try {
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      const [h, b, t] = await Promise.all([call<{ hours: Row[] }>("hour.list", { limit: HOUR_LIMIT }), call<{ backlog: Row[] }>("backlog.list"), call<{ tasks: Row[] }>("task.list")]);
      if (started !== generation.current) return;
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      setHours(h.hours); setBacklog(b.backlog); setTasks(t.tasks); setLoaded(true); setError("");
    } catch (e) { if (started === generation.current) setError(explain(e)); }
  }
  const sameWorkspace = () => { if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED); };
  /** Run changes in order, stopping at the first that fails; those saved share one Undo. Answers how many were saved. */
  async function actAll(steps: Step[], done: string): Promise<number> {
    const undos: Offer["undos"] = [];
    let saved = 0, failed: unknown;
    setSaid("");
    try {
      for (const step of steps) {
        sameWorkspace();
        const back = wayBack(await call(step.action, { ...step.input, expectedWorkspace: workspace.current }));
        if (back) undos.push(back);
        saved++;
      }
    } catch (e) { failed = e ?? new Error(); }
    if (saved > 0) {
      await refresh();
      const text = saved === steps.length ? done : `${saved} of ${steps.length} saved.`;
      setSaid(text);
      last.current = undos.length > 0 ? { id: Date.now(), text, undos } : null;
      setToast(last.current && text ? { id: last.current.id, text, undo: true } : null);
    }
    if (failed) setError(explain(failed));
    return saved;
  }
  const act = async (action: string, input: object, done?: string) => (await actAll([{ action, input }], done ?? DONE_WORDS[action] ?? "")) === 1;
  /** Take the last change back, the newest step first. What changed since is left as it is, and said. */
  async function takeBack() {
    const o = last.current;
    if (!o) return;
    last.current = null;
    setToast(null);
    setSaid("");
    let back = 0, failed: unknown;
    for (const u of [...o.undos].reverse()) {
      try {
        sameWorkspace();
        const r = await mini.call<{ deleted?: boolean; restored?: boolean } | undefined>(u.action, u.input);
        if (r?.deleted !== false && r?.restored !== false) back++;
      } catch (e) { failed = e; }
    }
    await refresh();
    if (back === o.undos.length) { setSaid("Undone."); setToast({ id: Date.now(), text: "Undone.", undo: false }); }
    else if (o.undos.length > 1 && back > 0) setError(partlyUndone(back, o.undos.length));
    else setError(failed ? explain(failed) : "That was already gone, so nothing was put back.");
  }
  useEffect(() => {
    void refresh();
    const openCloseOut = (params: unknown) => { const id = closeHourFromParams(params); if (id) { setTab("Today"); setCloseHourId({ id }); } };
    openCloseOut(mini.view?.params);
    const offParams = mini.on("command", ({ name, args }) => { if (name === "view.params") openCloseOut(args); });
    let offSettings = () => {};
    try { offSettings = mini.on("settings", (settings) => { setWords(capitalWordsOn(settings)); setPlanDay(planDayOn(settings)); }); } catch { /* a host without settings events */ }
    const off = mini.on("context", () => {
      if (workspace.current === mini.context?.workspace) return;
      workspace.current = mini.context?.workspace;
      generation.current += 1;
      setPlace(workspace.current);
      setHours([]); setBacklog([]); setTasks([]); setLoaded(false); setError(""); setPromotion(null); setCloseHourId(null); setToast(null); last.current = null;
      void refresh();
    });
    // A parked pane or a gap in events can leave the hours and agent tasks stale: read them again.
    const offVisible = mini.on("visibility", (visible) => { if (visible) void refresh(); });
    const offLag = mini.on("events.lagged", () => { void refresh(); });
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "KeyK") { e.preventDefault(); setTab("Today"); setTimeout(() => document.getElementById("intention")?.focus(), 0); }
      else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyZ" && last.current && !isTyping(e.target) && !document.querySelector("dialog[open]")) { e.preventDefault(); void takeBack(); }
    };
    window.addEventListener("keydown", handler);
    return () => { off(); offVisible(); offLag(); offParams(); offSettings(); window.removeEventListener("keydown", handler); };
  }, []);
  useEffect(() => { setTitle(tab); }, [tab]);
  const shortcuts = useShortcutKeys(TABS, setTab);
  // The bar knows the pane: a dry run of a change, drawn from what the view already holds (BarDryRun.tsx). Records read for
  // another workspace never count: until this one is read again, Capital says it can't tell.
  const dryRun = useBarDryRun(() => ({
    loaded: loaded && workspace.current === mini.context?.workspace, hours, backlog, tasks, hourLimit: HOUR_LIMIT,
    workspace: workspace.current, today: today(),
  }));
  const dryMark = dryMarkFor(dryRun, tab);

  return <main class={`capital${shell ? " in-shell" : ""}${dryRun ? " dry" : ""}`}>
    {shell
      ? <h1 class="sr-only">{tab}</h1>
      : <header class="masthead"><h1>{APP_NAME}</h1><p>Make the next hour count.</p></header>}
    <nav class="sections" aria-label="Capital sections">{TABS.map(t => <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}>{t}</button>)}</nav>
    <p class="sr-only" role="status">{said}</p>
    {error && <p role="alert" class="error">{error}</p>}
    <div ref={page} class="section-page">
    {tab === "Today" && <TodayView key={place} dryMark={dryMark} closeHourId={closeHourId} hours={hours} backlog={backlog} act={act} actAll={actAll} planDay={planDay} intention={intention} setIntention={setIntention} expectedOutput={expectedOutput} setExpected={setExpected} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} />}
    {tab === "7-day patterns" && weekly && <PatternsView weekly={weekly} sentences={sentences} hours={hours} />}
    {tab === "Backlog" && <BacklogView dryMark={dryMark} backlog={backlog} act={act} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} expectedOutput={expectedOutput} setExpected={setExpected} setIntention={setIntention} setTab={setTab} setPromotion={setPromotion} />}
    {tab === "Agent queue" && <AgentQueueView dryMark={dryMark} tasks={tasks} act={act} onError={setError} />}
    {tab === "History & backup" && <BackupView hours={hours} call={call} act={act} setError={setError} />}
    </div>
    {dryRun && <BarDryRunView drawn={dryRun} tab={tab} />}
    <ToastStack label="Last change" pauseOnHover pauseWhenHidden onDismiss={id => setToast(t => (t?.id === id ? null : t))}
      items={toast ? [{ id: toast.id, text: toast.text, kind: "ok", quiet: true, duration: toast.undo ? 8000 : 3000, ...(toast.undo ? { actions: [{ label: "Undo", run: takeBack }] } : {}) }] : []}/>
    {shortcuts.open && <ShortcutsSheet onClose={shortcuts.close} />}
    {promotion && <PromoteDialog title={String(promotion.title)} onClose={() => setPromotion(null)} onShare={(title, notes) => act("promote.teamboard", { title, notes })} />}
  </main>;
}
