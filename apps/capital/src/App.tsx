import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ToastStack, useSettle, SETTLE_SM } from "@mini/kit";
import { AgentQueueView } from "./AgentQueueView";
import { BacklogView } from "./BacklogView";
import { BackupView } from "./BackupView";
import { BarDryRunView, dryMarkFor, useBarDryRun } from "./BarDryRun";
import { categories, closeHourFromParams, explain, rowFromParams, weeklyAnalytics, type Row, type ShownRow } from "./core";
import { PatternsView } from "./PatternsView";
import { PromoteDialog } from "./PromoteDialog";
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
  "hour.plan": "Hour planned.", "hour.close": "Close-out saved.", "backlog.add": "Added to the backlog.", "backlog.complete": "Marked complete.",
  "backlog.update": "Changes saved.", "task.queue": "Task queued.", "task.update": "Handed to Agent.", "backup.import": "Backup imported.", "promote.teamboard": "Shared to Board.",
};

/** The way back an action answered with (undo.ts), checked: it runs one of Capital's own actions or nothing. */
function undoFrom(answer: unknown): { action: string; input: object } | undefined {
  const undo = answer && typeof answer === "object" && "undo" in answer ? answer.undo : undefined;
  if (!undo || typeof undo !== "object" || !("action" in undo) || !("input" in undo)) return undefined;
  const { action, input } = undo;
  return typeof action === "string" && action.startsWith("capital.") && input && typeof input === "object" ? { action, input } : undefined;
}

export function App() {
  const [tab, setTab] = useState<string>("Today"), [hours, setHours] = useState<Row[]>([]), [backlog, setBacklog] = useState<Row[]>([]), [tasks, setTasks] = useState<Row[]>([]), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [intention, setIntention] = useState(""), [expectedOutput, setExpected] = useState(""), [category, setCategory] = useState<string>(categories[0]), [energy, setEnergy] = useState("Medium"), [promotion, setPromotion] = useState<Row | null>(null);
  const [said, setSaid] = useState("");
  const [closeHourId, setCloseHourId] = useState<{ id: string } | null>(null);
  // The backlog item or task Mini's launcher opened Capital at (showRow.ts).
  const [shownRow, setShownRow] = useState<ShownRow | null>(null);
  const pickTab = useCallback((t: string) => { setShownRow(null); setTab(t); }, []);
  const workspace = useRef(mini.context?.workspace);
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
  // The last change with a way back: said with Undo for a few seconds, or until the next change.
  const [undoable, setUndoable] = useState<{ at: number; text: string; undo?: { action: string; input: object } } | null>(null);
  async function takeBack(undo: { action: string; input: object }) {
    setUndoable(null); setSaid("");
    try {
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      await mini.call(undo.action, undo.input);
      await refresh();
      setSaid("Put back as it was.");
    } catch (e) { setError(explain(e)); }
  }
  async function act(action: string, input: object, note?: string) {
    setSaid(""); setUndoable(null);
    try {
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      const done = await call<{ undo?: unknown } | undefined>(action, { ...input, expectedWorkspace: workspace.current });
      await refresh();
      const undo = undoFrom(done);
      if (note) setUndoable({ at: Date.now(), text: note, ...(undo ? { undo } : {}) });
      else setSaid(DONE_WORDS[action] ?? "");
      return true;
    } catch (e) { setError(explain(e)); return false; }
  }
  useEffect(() => {
    void refresh();
    const openCloseOut = (params: unknown) => { const id = closeHourFromParams(params); if (id) { setTab("Today"); setCloseHourId({ id }); } };
    const openRow = (params: unknown) => { const row = rowFromParams(params); if (row) { setTab(row.list); setShownRow(row); } };
    openCloseOut(mini.view?.params);
    openRow(mini.view?.params);
    const offParams = mini.on("command", ({ name, args }) => { if (name !== "view.params") return; openCloseOut(args); openRow(args); if (rowFromParams(args)) void refresh(); });
    let offSettings = () => {};
    try { offSettings = mini.on("settings", (settings) => setWords(capitalWordsOn(settings))); } catch { /* a host without settings events */ }
    const off = mini.on("context", () => {
      if (workspace.current === mini.context?.workspace) return;
      workspace.current = mini.context?.workspace;
      generation.current += 1;
      setHours([]); setBacklog([]); setTasks([]); setLoaded(false); setError(""); setPromotion(null); setCloseHourId(null); setUndoable(null); setShownRow(null);
      void refresh();
    });
    // A parked pane or a gap in events can leave the hours and agent tasks stale: read them again.
    const offVisible = mini.on("visibility", (visible) => { if (visible) void refresh(); });
    const offLag = mini.on("events.lagged", () => { void refresh(); });
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "KeyK") { e.preventDefault(); setTab("Today"); setTimeout(() => document.getElementById("intention")?.focus(), 0); }
    };
    window.addEventListener("keydown", handler);
    return () => { off(); offVisible(); offLag(); offParams(); offSettings(); window.removeEventListener("keydown", handler); };
  }, []);
  useEffect(() => {
    setTitle(tab);
    // Leaving Today ends a hand-off: coming back must not open that close-out again.
    if (tab !== "Today") setCloseHourId(null);
  }, [tab]);
  const shortcuts = useShortcutKeys(TABS, pickTab);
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
    <nav class="sections" aria-label="Capital sections">{TABS.map(t => <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => pickTab(t)}>{t}</button>)}</nav>
    <p class="sr-only" role="status">{said}</p>
    {error && <p role="alert" class="error">{error}</p>}
    <div ref={page} class="section-page">
    {tab === "Today" && <TodayView dryMark={dryMark} closeHourId={closeHourId} hours={hours} act={act} intention={intention} setIntention={setIntention} expectedOutput={expectedOutput} setExpected={setExpected} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} />}
    {tab === "7-day patterns" && weekly && <PatternsView weekly={weekly} sentences={sentences} hours={hours} />}
    {tab === "Backlog" && <BacklogView dryMark={dryMark} showRow={shownRow?.list === "Backlog" ? shownRow : null} backlog={backlog} act={act} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} expectedOutput={expectedOutput} setExpected={setExpected} setIntention={setIntention} setTab={setTab} setPromotion={setPromotion} />}
    {tab === "Agent queue" && <AgentQueueView dryMark={dryMark} showRow={shownRow?.list === "Agent queue" ? shownRow : null} tasks={tasks} act={act} onError={setError} />}
    {tab === "History & backup" && <BackupView hours={hours} call={call} act={act} setError={setError} />}
    </div>
    {dryRun && <BarDryRunView drawn={dryRun} tab={tab} />}
    {undoable && <ToastStack label="Last change" center items={[{ id: `undo-${undoable.at}`, icon: "check", text: undoable.text, duration: 8000,
      ...(undoable.undo ? { actions: [{ label: "Undo", run: () => { if (undoable.undo) void takeBack(undoable.undo); } }] } : {}) }]} onDismiss={() => setUndoable(null)} pauseOnHover/>}
    {shortcuts.open && <ShortcutsSheet onClose={shortcuts.close} />}
    {promotion && <PromoteDialog title={String(promotion.title)} onClose={() => setPromotion(null)} onShare={(title, notes) => act("promote.teamboard", { title, notes })} />}
  </main>;
}
