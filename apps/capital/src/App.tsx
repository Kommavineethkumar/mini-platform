import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ToastStack, useListMotion, useSettle, SETTLE_SM } from "@mini/kit";
import { AgentQueueView, BacklogView, BackupView, PatternsView, MonthsPage, ReviewPage, AddHours, ProjectForm, WantedHours, WorkPage } from "./later";
import { BarDryRunView, dryMarkFor, useBarDryRun } from "./BarDryRun";
import { closeHourFromParams, explain, namesFrequent, placeFromParams, rowFromParams, weeklyAnalytics, type Act, type ActAll, type Row, type ShownRow, USUAL_CATEGORY } from "./core";
import { focusSoon } from "./focusSoon";
import { fillOn } from "./fillDay";
import { planDayOn } from "./planDay";
import { packTargets, readTargets, suggestion, TARGETS_KEY, targetsOn, weekNow } from "./hourTargets";
import { PromoteDialog } from "./PromoteDialog";
import { isEmptyField, isMonthsKey, isPlanWeekKey, isProjectsKey, isWorkKey, isReviewKey, isTyping } from "./shortcuts";
import { usualFromParams } from "./usual/model";
import { type Period, periodFromParams, periodOf } from "./months/monthsModel";
import { noReviewKeep } from "./review/ReviewPage";
import { ReviewList } from "./review/ReviewList";
import { ReviewOffer } from "./review/ReviewOffer";
import { earlierOf, reviewFromParams, weekStart, weekToOffer } from "./review/reviewModel";
import { useReviews } from "./review/useReviews";
import { ChooseProject } from "./projects/ChooseProject";
import { hoursOf, ProjectFilter } from "./projects/ProjectFilter";
import type { ProjectFields, StartWith } from "./projects/ProjectForm";
import { type Project, projectFromParams, projectIdOf, projectNamed } from "./projects/projectModel";
import { ProjectsPage, useFacts } from "./projects/ProjectsPage";
import { ProjectStrip } from "./projects/ProjectStrip";
import { ProjectsContext, type ProjectsUse, type Rows, useHeldProjects } from "./projects/useProjects";
import { ShortcutsSheet, useShortcutKeys } from "./ShortcutsSheet";
import { whyNot, write } from "./write";
import type { TakeBack } from "./day/useOnSchedule";
import { capitalWordsOn, plainSentences, twoWeeks } from "./sentences";
import { useMinute } from "./TodayGlance";
import { noDrafts } from "./CloseOut";
import { type TodaySpan, TodayView } from "./TodayView";
import { useShownRow } from "./showRow";
import { useStored } from "./useStored";
import { addDays } from "./planTimes";
import { firstWeekday } from "./weekPlan";
import type { DayEvent } from "./day/read";
import { useDayEvents, useLookedAt } from "./day/useDay";
import { useWork } from "./work/useWork";
import { isOn, lengthNow, nextAfter, workFromParams } from "./work/workModel";
import { homeWeek } from "@mini/types/region";

const inShell = () => typeof window !== "undefined" && window.parent !== window;

export const APP_NAME = "Capital";
export const TABS = ["Today", "7-day patterns", "Backlog", "Agent queue", "History & backup"] as const;
/** The most hours the view reads (`hour.list`'s limit); the dry run knows an hour past it may still be kept. */
const HOUR_LIMIT = 5000;
const WORKSPACE_CHANGED = "The workspace changed. Capital is loading it again.";

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** The shell shows the app's name and this view's title; a stubbed SDK may not implement `setTitle`. */
function setTitle(title: string): void {
  try { mini.ui?.setTitle?.(title, APP_NAME); } catch { /* not hosted */ }
}

/** What a change that worked is called out loud: the lists on screen just redraw, which a screen reader does not notice. */
const DONE_WORDS: Record<string, string> = {
  "hour.plan": "Hour planned.", "backlog.add": "Added to the backlog.", "backlog.complete": "Marked complete.", "backlog.restore": "Open again.", "hour.done": "Hour closed.",
  "review.save": "Review saved.", "project.add": "Project made.", "project.update": "Project saved.", "project.put": "Moved.", "backlog.update": "Changes saved.", "usualday.plan": "Hours planned.", "week.arrange": "Hours planned.", "task.queue": "Task queued.", "task.update": "Handed to Agent.", "backup.import": "Backup imported.",
};

interface Undo { action: string; input: object }
/** The way back an action answered with (undo.ts), checked: it runs one of Capital's own actions or nothing. */
function undoFrom(answer: unknown): Undo | undefined {
  const undo = answer && typeof answer === "object" && "undo" in answer ? answer.undo : undefined;
  if (!undo || typeof undo !== "object" || !("action" in undo) || !("input" in undo)) return undefined;
  const { action, input } = undo;
  return typeof action === "string" && action.startsWith("capital.") && input && typeof input === "object" ? { action, input } : undefined;
}

/** Where the keyboard goes on after an Undo, whose own button is gone: the row that came back, else the place of what comes next. */
function placeAfterUndo(undos: Undo[]): HTMLElement | null {
  const ids = undos.map(({ input }) => { const { id, hour, item } = input as { id?: unknown; hour?: { id?: unknown }; item?: { id?: unknown } }; return String(hour?.id ?? item?.id ?? id); });
  const row = [...document.querySelectorAll<HTMLElement>("article[data-row]:not([inert])")].find(r => ids.includes(r.dataset.row ?? ""));
  return row?.querySelector<HTMLElement>("[data-close-out]") ?? row?.querySelector<HTMLElement>("button")
    ?? document.querySelector<HTMLElement>("[data-undo-place]") ?? document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention") ?? document.querySelector<HTMLElement>(".sections [aria-current]");
}

/** How many changes made beside the backlog can be taken back at once: as many as Capital keeps the ways back of (usual/act.ts). */
const SITTING_MOST = 20;
/** How long to gather changes made elsewhere before the lists are read again. */
const GATHER_MS = 150;
/** What `refresh` calls each stored list. */
const LISTS: Record<string, string> = { hours: "hour.changed", backlog: "backlog.changed", tasks: "task.changed" };

export function App() {
  const [tab, setTab] = useState<string>("Today"), [hours, setHours] = useState<Row[]>([]), [backlog, setBacklog] = useState<Row[]>([]), [tasks, setTasks] = useState<Row[]>([]), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [intention, setIntention] = useState(""), [expectedOutput, setExpected] = useState(""), [category, setCategory] = useState<string>(USUAL_CATEGORY), [energy, setEnergy] = useState("Medium"), [promotion, setPromotion] = useState<Row | null>(null);
  const [said, setSaid] = useState("");
  // Today keeps showing the day or the week while the person looks at another section.
  const [span, setSpan] = useState<TodaySpan>("day");
  // And which week: this one, or so many before or after it.
  const [ahead, setAhead] = useState(0);
  const drafts = useRef(noDrafts());
  const [closeHourId, setCloseHourId] = useState<{ id: string } | null>(null);
  // The backlog item or task Mini's launcher opened Capital at (showRow.ts).
  const [shownRow, setShownRow] = useState<ShownRow | null>(null);
  // The week being looked back on, by its first day: a page of its own over the section it was opened from.
  const [reviewing, setReviewing] = useState<string | null>(null), reviewKeep = useRef(noReviewKeep());
  // Projects, likewise: one of them, or the list for a null id.
  const [projectsAt, setProjectsAt] = useState<{ id: string | null } | null>(null);
  // The hour being worked on, or about to be: its page goes over the others.
  const [workingAt, setWorkingAt] = useState<string | null>(null);
  // The month or year being looked back on: a page of its own in the same way.
  const [months, setMonths] = useState<Period | null>(null);
  // A usual day a link asked for, until Today has opened it.
  const [usualAsked, setUsualAsked] = useState<{ id: string | null } | null>(null);
  // The week beside the backlog (planweek/), and the ways back of what was changed there since it opened, so that all of it can be undone.
  const [planningWeek, setPlanningWeek] = useState(false), [sitting, setSitting] = useState<Undo[]>([]), [forItem, setForItem] = useState<Row | null>(null), sittingNow = useRef(false);
  sittingNow.current = planningWeek && !reviewing && !projectsAt && !months && !workingAt;
  const setPlanWeek = useCallback((open: boolean) => { setSitting([]); setPlanningWeek(open); if (open) setSpan("week"); }, []);
  const openPlanWeek = () => { setReviewing(null); setProjectsAt(null); setMonths(null); setWorkingAt(null); setShownRow(null); setTab("Today"); setAhead(at => Math.max(0, at)); setPlanWeek(true); };
  const showProjects = useCallback((id: string | null) => { setReviewing(null); setMonths(null); setWorkingAt(null); setProjectsAt({ id }); }, []);
  const openMonths = (at: Period | true) => { setReviewing(null); setProjectsAt(null); setWorkingAt(null); setMonths(at === true ? periodOf(today(), false) : at); };
  const closeMonths = () => { setMonths(null); focusSoon(() => document.querySelector<HTMLElement>(".sections [aria-current]")); };
  // Leaving Today ends a hand-off: coming back must not open that close-out again. Said with the press and not after the section is
  // drawn, where it would also end one that came meanwhile.
  const pickTab = useCallback((t: string) => { if (t !== "Today") setCloseHourId(null); setShownRow(null); setReviewing(null); setProjectsAt(null); setMonths(null); setWorkingAt(null); setPlanWeek(false); setTab(t); }, []);
  /** From an empty page to where its first hour is planned. */
  const toToday = () => { pickTab("Today"); focusSoon(() => document.getElementById("intention")); };
  const workspace = useRef(mini.context?.workspace);
  // Today starts afresh in another workspace: an hour being closed or edited, and a day being planned, belong to the one left.
  const [place, setPlace] = useState(workspace.current);
  const reviews = useReviews(place), held = useHeldProjects(place), work = useWork(place);
  const workingOn = hours.find(h => h.id === workingAt && h.status !== "completed") ?? null, lookedAt = useLookedAt(), todaysEvents = useDayEvents(workingOn ? today() : "", today(), lookedAt);
  // The project the next hour is for, the one the patterns are about, and the question that is open about projects.
  const [forNext, setForNext] = useState(""), [patternsOf, setPatternsOf] = useState("");
  const [asking, setAsking] = useState<{ form: true; project?: Project; startWith?: StartWith; rows?: Rows; then?: (id: string) => void } | { choose: Rows } | { addTo: Project } | null>(null);
  /** Open a week's review: the one asked for, or `true` for the week worth looking back on now, else this one. */
  const openReview = (from: string | true) => {
    const now = new Date(), { first, off } = homeWeek(), current = weekStart(today(), first);
    const week = from !== true ? from : weekToOffer({ hours, reviews: reviews.reviews, declined: [], now, firstDay: first, off }) ?? current;
    setProjectsAt(null); setMonths(null); setWorkingAt(null); setReviewing(earlierOf(week, current));
  };
  const openReviewNow = useRef(openReview);
  openReviewNow.current = openReview;
  const closeReview = () => { setReviewing(null); focusSoon(() => document.querySelector<HTMLElement>(".sections [aria-current]")); };
  // Bumped on every workspace switch so a read that began for the old workspace never lands on the new one.
  const generation = useRef(0);
  const shell = inShell();
  // Another section picked: its page settles into place below the section switcher.
  const page = useRef<HTMLDivElement>(null);
  const over = workingOn ? `Working ${workingOn.id}` : projectsAt ? `Projects ${projectsAt.id ?? ""}` : reviewing !== null ? "Week review" : months !== null ? "Months and year" : "";
  useSettle(page, over || tab, SETTLE_SM);
  useShownRow(page, shownRow?.list === "Today" && tab === "Today" ? shownRow : null, hours, () => {});
  const patternHours = useMemo(() => hoursOf(hours, held.projects.some(p => p.id === patternsOf) ? patternsOf : ""), [hours, patternsOf, held.projects]);
  // What is worked out for the last seven days is worked out again when the day turns.
  const minute = useMinute(), dayNow = today();
  const weekHours = useMemo(() => { const day = today(), from = addDays(day, -6); return hours.filter(h => h.status === "completed" && typeof h.date === "string" && h.date >= from && h.date <= day); }, [hours, tab, dayNow]);
  const weekly = useMemo(() => (tab === "7-day patterns" && loaded ? weeklyAnalytics(patternHours, today()) : undefined), [patternHours, loaded, tab, dayNow]);
  // Capital in plain sentences (Labs): Capital's own `labsCapitalWords` setting, followed live. Worked out here from the hours
  // already loaded; it only reads, and it lives on the Patterns page alone, never in the private widgets.
  const [words, setWords] = useState(() => { try { return capitalWordsOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Plan the day in one go (Labs): Capital's own `labsPlanDayHours` setting, followed live. Nothing is read from the Board before its panel opens.
  const [planDay, setPlanDay] = useState(() => { try { return planDayOn(mini.settings); } catch { return false; } });
  // Fill in hours from your day (Labs): Capital's own `labsFillHours` setting, followed live. Nothing is read for it while it is off.
  const [fill, setFill] = useState(() => { try { return fillOn(mini.settings); } catch { return false; } });
  // Where you want your hours to go (Labs): Capital's own `labsHourTargets` setting, followed live. Nothing kept is read while it is off.
  const [wanting, setWanting] = useState(() => { try { return targetsOn(mini.settings); } catch { return false; } });
  const kept = useStored(wanting ? TARGETS_KEY : null, place, readTargets, packTargets);
  // The first day can be planned whole. It stays open for the Undo of it, which brings the list back.
  const [wholeDay, setWholeDay] = useState(false);
  // While the hours wanted are being set, their Save is the page's main button.
  const [settingHours, setSettingHours] = useState(false);
  const want = useMemo(() => {
    if (!kept.value || !loaded) return null;
    const now = new Date(minute);
    return suggestion(weekNow(kept.value, hours, today(), now, firstWeekday()), hours, backlog);
  }, [kept.value, loaded, hours, backlog, minute]);
  const sentences = useMemo(() => (words && weekly ? plainSentences(twoWeeks(patternHours, today())) : null), [words, weekly, patternHours, dayNow]);
  const call = <T,>(action: string, input: object = {}) => mini.call<T>(`capital.${action}.v1`, input);
  /** Read the lists again: all three, or only the one a change was made in (`only`: actions such as "backlog.complete"). */
  async function refresh(only: string[] = []) {
    if (loaded && (!only.length || only.some(a => a.startsWith("review.") || a.startsWith("backup.")))) void reviews.read();
    if (loaded && (!only.length || only.some(a => a.startsWith("project.") || a.startsWith("backup.")))) void held.read();
    const started = generation.current, reads = (list: string) => !loaded || !only.length || only.some(a => !/^(hour|backlog|task)\./.test(a) || a.startsWith(`${list}.`));
    try {
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      const [h, b, t] = await Promise.all([
        reads("hour") ? call<{ hours: Row[] }>("hour.list", { limit: HOUR_LIMIT }) : null,
        reads("backlog") ? call<{ backlog: Row[] }>("backlog.list") : null,
        reads("task") ? call<{ tasks: Row[] }>("task.list") : null,
      ]);
      if (started !== generation.current) return;
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      if (h) setHours(h.hours);
      if (b) setBacklog(b.backlog);
      if (t) setTasks(t.tasks);
      if (h && b && t) setLoaded(true);
      setError("");
    } catch (e) { if (started === generation.current) setError(explain(e)); }
  }
  // The last change with a way back: said with Undo for a few seconds, or until the next change. Several made with one press share one.
  const [undoable, setUndoable] = useState<{ at: number; text: string; undos: Undo[]; /** Takes back what was done in another app. */ back?: TakeBack } | null>(null);
  /** Take a change back, its newest step first. What changed since is left as it is, and said. */
  async function takeBack(undos: Undo[]) {
    setUndoable(null); setSaid(""); setSitting(all => all.filter(u => !undos.includes(u)));
    let back = 0, failed: unknown;
    for (const undo of [...undos].reverse()) {
      try {
        if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
        const done = await mini.call<{ deleted?: boolean; restored?: boolean; message?: string } | undefined>(undo.action, undo.input);
        // An import that is taken back says itself what went and what stayed.
        if (undos.length === 1 && done?.message) { await refresh(); setUndoable({ at: Date.now(), text: done.message, undos: [] }); return; }
        if (done?.deleted !== false && done?.restored !== false) back++;
      } catch (e) { failed = e; }
    }
    if (back > 0) await refresh(undos.map(u => u.action.replace(/^capital\./, "")));
    if (back === undos.length) setSaid("Put back as it was.");
    else if (back > 0) setError(`${back} of ${undos.length} were put back. The others changed since, so they were left as they are.`);
    else setError(failed ? explain(failed) : "That was already gone, so nothing was put back.");
  }
  async function takeBackThere(back: TakeBack) {
    setUndoable(null); setSaid("");
    const { done, words } = await back();
    if (done) setSaid(words); else setError(words);
  }
  /** The changes on their way. The same one again before it is answered is a second press of one button: it is not made twice. */
  const underWay = useRef(new Set<string>());
  async function run(steps: Parameters<ActAll>[0], words: (saved: number) => { note?: string; said?: string }): Promise<number> {
    const what = JSON.stringify(steps);
    if (underWay.current.has(what)) return 0;
    underWay.current.add(what);
    try { return await make(steps, words); } finally { underWay.current.delete(what); }
  }
  async function make(steps: Parameters<ActAll>[0], words: (saved: number) => { note?: string; said?: string }): Promise<number> {
    setSaid(""); setUndoable(null);
    const undos: Undo[] = [];
    let saved = 0, failed: unknown;
    try {
      for (const { action, input } of steps) {
        if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
        const undo = undoFrom(await call<unknown>(action, { ...input, expectedWorkspace: workspace.current }));
        if (undo) undos.push(undo);
        saved++;
      }
    } catch (e) { failed = e ?? new Error(); }
    if (saved > 0) {
      await refresh(steps.map(s => s.action));
      if (sittingNow.current) setSitting(all => [...all, ...undos].slice(-SITTING_MOST));
      const { note, said } = words(saved);
      if (note) setUndoable({ at: Date.now(), text: note, undos });
      else setSaid(said ?? "");
    }
    if (failed) setError(explain(failed));
    return saved;
  }
  const act: Act = async (action, input, note) => (await run([{ action, input }], () => ({ note, said: DONE_WORDS[action] }))) === 1;
  /**
   * A task on Board from the words in the dialog, and nothing else. Board is asked from here, not through Capital's own action: while
   * Mini asks the person first the dialog says so, and after Allow the same call is sent once more.
   */
  async function share(title: string, notes: string, o: { onWait: () => void; signal: AbortSignal }): Promise<boolean> {
    if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
    try { await write("teamboard.task.create.v1", { title: title.trim(), ...(notes.trim() ? { notes } : {}) }, o.onWait, o.signal); }
    catch (e) { throw new Error(whyNot(e, "It was not shared.", explain(e))); }
    setUndoable(null); setSaid("Shared to Board.");
    return true;
  }
  const actAll: ActAll = (steps, note) => run(steps, saved => ({ note: saved === steps.length ? note : `${saved} of ${steps.length} saved` }));
  const facts = useFacts(held.projects, hours, backlog, new Date(minute));
  const lists: ProjectsUse = useMemo(() => {
    const byId = new Map(held.projects.map(p => [p.id, p]));
    return { projects: held.projects, of: row => byId.get(projectIdOf(row)), byId: id => byId.get(id), open: showProjects, forNext: byId.has(forNext) ? forNext : "", setForNext, choose: rows => setAsking({ choose: rows }), create: then => setAsking({ form: true, ...(then ? { then } : {}) }) };
  }, [held.projects, forNext]);
  /** Keeps what the form says. The words stay in it when that did not work; why is over the page. */
  async function saveProject(fields: Partial<ProjectFields>, more: Row[]): Promise<string> {
    if (!asking || !("form" in asking)) return "";
    const { project, rows, then } = asking, going = { hours: [...more, ...(rows?.hours ?? [])].map(h => h.id), items: (rows?.items ?? []).map(b => b.id) }, n = going.hours.length + going.items.length;
    if (project && !Object.keys(fields).length) { setAsking(null); return ""; }
    const called = fields.name ?? project?.name ?? "";
    const steps = project ? [{ action: "project.update", input: { project: project.id, ...fields } }] : [{ action: "project.add", input: fields }, ...(n ? [{ action: "project.put", input: { project: called, ...going } }] : [])];
    const done = await actAll(steps, project ? `Saved “${called}”` : `Made “${called}”${n ? ` with ${n === 1 ? "1 thing" : `${n} things`} in it` : ""}`), made = projectNamed(await held.read(), project?.id ?? called);
    if (!done) return "This could not be saved. What you wrote is still here, so you can try again.";
    setAsking(null);
    if (made && then) then(made.id); else if (made && !project && !rows) showProjects(made.id);
    return "";
  }
  async function putIn(project: Project | null, { hours: h, items }: Rows): Promise<boolean> {
    const n = h.length + items.length, one = n === 1 ? `“${String(h[0]?.intention ?? items[0]?.title ?? "")}”` : `${n} things`;
    return act("project.put", { project: project?.id ?? "", hours: h.map(x => x.id), items: items.map(x => x.id) }, project ? `Put ${one} in “${project.name}”` : `Took ${one} out of ${n === 1 ? "its project" : "their projects"}`);
  }
  /** On to the page of an hour, starting its time unless something else has it: then the page asks. */
  async function startWork(hour: Row, events: readonly DayEvent[]) {
    setError(""); setWorkingAt(hour.id);
    const at = Date.now(), t = await work.read();
    if (!isOn(t)) await work.start(hour, lengthNow(nextAfter(hour.id, hours, events, at), at));
  }
  /** Plans an hour from this minute on and starts it. */
  async function startNow(input: object, events: readonly DayEvent[]): Promise<boolean> {
    if (underWay.current.has("start")) return false;
    underWay.current.add("start"); setSaid(""); setUndoable(null);
    try {
      const { hour } = await call<{ hour: Row }>("hour.plan", { ...input, expectedWorkspace: workspace.current });
      await refresh(["hour.plan"]);
      underWay.current.delete("start");
      await startWork(hour, events);
      return true;
    } catch (e) { setError(explain(e)); return false; } finally { underWay.current.delete("start"); }
  }
  /** From the page of an hour to its close-out on Today. */
  const closeWork = (hour: Row) => { setWorkingAt(null); setProjectsAt(null); setReviewing(null); setSpan("day"); setTab("Today"); setCloseHourId({ id: hour.id }); };
  /** The hour Focus has a block for, where it is one of these and still to close. */
  const timed = work.timer && work.timer.state !== "stopped" ? hours.find(h => h.id === work.timer?.hourId && h.status === "planned") ?? null : null;
  const openWork = useRef<(id: string | null) => void>(() => {});
  openWork.current = id => { const at = id ?? timed?.id; if (at) setWorkingAt(at); };
  // An hour closed while its time ran, here or from a widget: the time ends with it.
  const closedUnder = isOn(work.timer) ? hours.find(h => h.id === work.timer?.hourId && h.status === "completed")?.id : undefined;
  useEffect(() => { if (closedUnder) void work.change("finish"); }, [closedUnder]);
  /** On to Today, with the form filled in for this project. */
  const planFor = (project: Project, item?: Row) => {
    pickTab("Today"); setForNext(project.id);
    if (item) { setIntention(String(item.title)); setExpected(String(item.expectedOutput ?? "")); setCategory(String(item.category)); }
    focusSoon(() => document.getElementById("intention"));
  };
  // Ctrl or Command Z presses the Undo that is on offer, also from a field with nothing written in it: planning an hour or
  // closing one leaves the keyboard in one.
  const undoNow = useRef<(() => void) | null>(null);
  const undoIt = !undoable ? null : undoable.back ? () => void takeBackThere(undoable.back as TakeBack).then(() => focusSoon(() => placeAfterUndo([]))) : undoable.undos.length > 0 ? () => void takeBack(undoable.undos).then(() => focusSoon(() => placeAfterUndo(undoable.undos))) : null;
  undoNow.current = undoIt;
  useEffect(() => {
    void refresh();
    const openCloseOut = (params: unknown) => { const id = closeHourFromParams(params); if (id) { setTab("Today"); setCloseHourId({ id }); } };
    const openRow = (params: unknown) => { const row = rowFromParams(params); if (row) { if (row.list !== "Today") setCloseHourId(null); setTab(row.list); setShownRow(row); } };
    // `{ startWith: "day" }` (a goal: "Plan today hour by hour"): today, whatever part is open.
    const openToday = (params: unknown) => { if ((params as { startWith?: unknown } | undefined)?.startWith === "day") { setTab("Today"); setWholeDay(true); } };
    // From a widget: an hour of today, or a section. The section already open stays as it is.
    const openPlace = (params: unknown) => {
      const { hourId, section } = placeFromParams(params);
      if (hourId) { setTab("Today"); setSpan("day"); setShownRow({ list: "Today", id: hourId }); }
      else if ((TABS as readonly string[]).includes(section ?? "")) pickTab(String(section));
    };
    const openLookBack = (params: unknown) => { const week = reviewFromParams(params), month = periodFromParams(params); if (week) openReviewNow.current(week); else if (month) openMonths(month); };
    const openHour = (params: unknown) => { const at = workFromParams(params); if (at) void work.read().then(t => { const id = at.id ?? t?.hourId; if (id) setWorkingAt(id); }); };
    const openWeekPlan = (params: unknown) => { if ((params as { planWeek?: unknown } | undefined)?.planWeek === true) openPlanWeek(); };
    const openProject = (params: unknown) => { const at = projectFromParams(params); if (at) showProjects(at.id); };
    const openUsual = (params: unknown) => { const at = usualFromParams(params); if (at) { pickTab("Today"); setUsualAsked(at); } };
    openCloseOut(mini.view?.params);
    openUsual(mini.view?.params);
    openLookBack(mini.view?.params);
    openProject(mini.view?.params);
    openHour(mini.view?.params);
    openWeekPlan(mini.view?.params);
    openRow(mini.view?.params);
    openPlace(mini.view?.params);
    const offParams = mini.on("command", ({ name, args }) => { if (name !== "view.params") return; openToday(args); openCloseOut(args); openRow(args); openPlace(args); openLookBack(args); openProject(args); openHour(args); openUsual(args); openWeekPlan(args); if (rowFromParams(args) || placeFromParams(args).hourId) void refresh(); });
    let offSettings = () => {};
    try { offSettings = mini.on("settings", (settings) => { setWords(capitalWordsOn(settings)); setPlanDay(planDayOn(settings)); setFill(fillOn(settings)); setWanting(targetsOn(settings)); }); } catch { /* a host without settings events */ }
    const off = mini.on("context", () => {
      if (workspace.current === mini.context?.workspace) return;
      workspace.current = mini.context?.workspace;
      generation.current += 1;
      setPlace(workspace.current);
      setHours([]); setBacklog([]); setTasks([]); setLoaded(false); setError(""); setPromotion(null); setCloseHourId(null); setUndoable(null); setShownRow(null); setReviewing(null); setProjectsAt(null); setMonths(null); setWorkingAt(null); setUsualAsked(null); setAsking(null); setForNext(""); setForItem(null); setPlanWeek(false); setPatternsOf(""); setAhead(0);
      void refresh();
    });
    // What the Agent, a widget or another window changed shows here at once. Capital's own changes are read again when they are done.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const theirs = new Set<string>();
    const readTheirs = () => {
      if (underWay.current.size) { timer = setTimeout(readTheirs, GATHER_MS); return; }
      const lists = [...theirs];
      theirs.clear();
      void refresh(lists);
    };
    const offStored = mini.on("storage.changed", (change) => {
      const list = /^capital\.(hours|backlog|tasks)\./.exec(String(change.key ?? ""))?.[1];
      if (!list || change.workspace !== workspace.current) return;
      theirs.add(LISTS[list] ?? list);
      clearTimeout(timer);
      timer = setTimeout(readTheirs, GATHER_MS);
    });
    // A parked pane or a gap in events can leave the hours and agent tasks stale: read them again.
    const offVisible = mini.on("visibility", (visible) => { if (visible) void refresh(); });
    const offLag = mini.on("events.lagged", () => { void refresh(); });
    const handler = (e: KeyboardEvent) => {
      if (isReviewKey(e) && !e.defaultPrevented && !isTyping(e.target) && !document.querySelector("dialog[open]")) { e.preventDefault(); openReviewNow.current(true); }
      else if (isWorkKey(e) && !e.defaultPrevented && !isTyping(e.target) && !document.querySelector("dialog[open], [role=dialog]")) { e.preventDefault(); openWork.current(null); }
      else if (isMonthsKey(e) && !e.defaultPrevented && !isTyping(e.target) && !document.querySelector("dialog[open]")) { e.preventDefault(); openMonths(true); }
      else if (isPlanWeekKey(e) && !e.defaultPrevented && !isTyping(e.target) && !document.querySelector("dialog[open], [role=dialog]")) { e.preventDefault(); openPlanWeek(); }
      else if (isProjectsKey(e) && !e.defaultPrevented && !isTyping(e.target) && !document.querySelector("dialog[open], [role=dialog]")) { e.preventDefault(); showProjects(null); }
      else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "KeyK") { e.preventDefault(); setTab("Today"); setTimeout(() => document.getElementById("intention")?.focus(), 0); }
      else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && undoNow.current && !(isTyping(e.target) && !isEmptyField(e.target)) && !document.querySelector("dialog[open]")) { e.preventDefault(); undoNow.current(); }
    };
    window.addEventListener("keydown", handler);
    return () => { clearTimeout(timer); offStored(); off(); offVisible(); offLag(); offParams(); offSettings(); window.removeEventListener("keydown", handler); };
  }, []);
  const named = workingOn ? "Working" : projectsAt ? held.projects.find(p => p.id === projectsAt.id)?.name ?? "Projects" : over || tab;
  useEffect(() => {
    setTitle(named);
  }, [named]);
  // In a narrow pane the sections scroll sideways: the open one is always whole in view, however it was opened.
  const sections = useRef<HTMLElement>(null);
  useEffect(() => {
    const show = () => {
      const bar = sections.current, open = bar?.querySelector<HTMLElement>("[aria-current]");
      if (!bar || !open) return;
      const all = bar.getBoundingClientRect(), one = open.getBoundingClientRect();
      bar.scrollLeft += one.left + one.width / 2 - (all.left + all.width / 2);
    };
    show();
    window.addEventListener("resize", show);
    return () => window.removeEventListener("resize", show);
  }, [tab]);
  // A section opened with a key: what had the keyboard goes with the old one, so it goes on from the new one's own tab.
  const keyTab = useCallback((t: string) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    pickTab(t); focusSoon(() => document.querySelector<HTMLElement>(".sections [aria-current]"));
  }, []);
  const shortcuts = useShortcutKeys(TABS, keyTab);
  // The bar knows the pane: a dry run of a change, drawn from what the view already holds (BarDryRun.tsx). Records read for
  // another workspace never count: until this one is read again, Capital says it can't tell.
  const dryRun = useBarDryRun(() => ({
    loaded: loaded && workspace.current === mini.context?.workspace, hours, backlog, tasks, hourLimit: HOUR_LIMIT,
    workspace: workspace.current, today: today(),
  }));
  const dryMark = dryMarkFor(dryRun, tab);
  // Nothing kept yet: the sections that only show or save what is kept wait behind More, one press (or a number key) away.
  const [allTabs, setAllTabs] = useState(false);
  const fewTabs = loaded && !allTabs && !hours.length && !backlog.length && !tasks.length;
  const tabs = fewTabs ? TABS.filter(t => t === "Today" || t === "Backlog" || t === tab) : TABS;
  // More brings the other sections in where they stand, and Backlog makes room for them.
  useListMotion(sections, tabs, { ready: loaded });

  return <ProjectsContext.Provider value={lists}><main class={`capital${shell ? " in-shell" : ""}${dryRun ? " dry" : ""}`}>
    {shell
      ? <h1 class="sr-only">{named}</h1>
      : <header class="masthead"><h1>{APP_NAME}</h1><p>Make the next hour count.</p></header>}
    <nav ref={sections} class="sections" aria-label="Capital sections">{tabs.map(t => <button key={t} type="button" data-flip-key={t} aria-current={tab === t ? "page" : undefined} onClick={() => pickTab(t)}>{t}</button>)}{fewTabs && <button key="more" type="button" title="Patterns, Agent queue, History and backup" onClick={() => { setAllTabs(true); focusSoon(() => document.querySelector<HTMLElement>(".sections button:nth-child(2)")); }}>More</button>}</nav>
    <p class="sr-only" role="status">{said}</p>
    {error && <p role="alert" class="error">{error}</p>}
    <div ref={page} class="section-page">
    {workingOn ? <WorkPage key={workingOn.id} hour={workingOn} work={work} hours={hours} events={todaysEvents} place={place} backTo={projectsAt ? "Projects" : reviewing !== null ? "the review" : months !== null ? "Months and year" : tab} onBack={() => { setWorkingAt(null); focusSoon(() => document.querySelector<HTMLElement>("[data-flip-key=now] button") ?? document.querySelector<HTMLElement>(".sections [aria-current]")); }}
      onClose={() => closeWork(workingOn)} saved={() => void refresh(["hour.update"])}
      onStart={(minutes, first) => void (async () => { if (first && !await work.change("finish")) return; await work.start(workingOn, minutes); })()}
      onGoal={expectedOutput => act("hour.update", { id: workingOn.id, expectedOutput })}
      onThought={title => act("backlog.add", { title, category: USUAL_CATEGORY, energy: "Medium", minutes: 60, expectedOutput: "" }, `Put “${title}” in the backlog`)}/>
    : projectsAt ? <ProjectsPage id={projectsAt.id} backTo={tab} onBack={() => { setProjectsAt(null); focusSoon(() => document.querySelector<HTMLElement>(".sections [aria-current]")); }} held={held} loaded={loaded} hours={hours} backlog={backlog} now={new Date(minute)} act={act}
      onOpen={showProjects} onNew={startWith => setAsking({ form: true, ...(startWith ? { startWith } : {}) })} onEdit={project => setAsking({ form: true, project })} onAdd={addTo => setAsking({ addTo })} onPlan={planFor}/>
    : reviewing !== null ? <ReviewPage from={reviewing} onWeek={setReviewing} loaded={loaded} hours={hours} backlog={backlog} held={reviews} keep={reviewKeep.current} workspace={place} now={new Date(minute)} backTo={tab} onBack={closeReview} act={act} actAll={actAll}/>
    : months !== null ? <MonthsPage key={place} period={months} setPeriod={setMonths} loaded={loaded} error={error} onAgain={() => void refresh()} hours={hours} limit={HOUR_LIMIT} call={call} now={new Date(minute)} workspace={place} backTo={tab} onBack={closeMonths} onReview={openReview} onToday={toToday} actAll={actAll}/> : <>
    {tab === "Today" && loaded && <ReviewOffer key={`offer ${place}`} hours={hours} held={reviews} now={new Date(minute)} workspace={place} onOpen={openReview} setError={setError}/>}
    {tab === "Today" && <TodayView usualAsked={usualAsked} onUsual={() => setUsualAsked(null)} planWeek={{ open: planningWeek, set: setPlanWeek, toBacklog: () => pickTab("Backlog"), changes: sitting.length, undoAll: () => void takeBack(sitting).then(() => focusSoon(() => placeAfterUndo([]))) }} forItem={forItem} onReview={openReview} work={{ timer: timed ? work.timer : null, hour: timed, start: (hour, events) => void startWork(hour, events), open: hour => setWorkingAt(hour.id), startNow }} key={place} page={page} loaded={loaded} span={span} setSpan={setSpan} ahead={ahead} setAhead={setAhead} dryMark={dryMark} closeHourId={closeHourId} hours={hours} backlog={backlog} act={act} actAll={actAll} offer={(text, back) => setUndoable({ at: Date.now(), text, undos: [], back })} planDay={planDay} fill={fill} want={want} wholeDay={{ open: wholeDay, set: setWholeDay }} firstDay={loaded && !planDay && !fill && !hours.length} drafts={drafts.current} intention={intention} setIntention={setIntention} expectedOutput={expectedOutput} setExpected={setExpected} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} />}
    {tab === "7-day patterns" && loaded && kept.value && <WantedHours key={place} targets={kept.value} hours={hours} today={today()} now={new Date(minute)} onEditing={setSettingHours} onSave={next => kept.change(() => next)} />}
    {tab === "7-day patterns" && weekly && <PatternsView onReview={() => openReview(true)} onMonths={() => openMonths(true)} quiet={settingHours} weekly={want && namesFrequent(weekly.recommendation) ? { ...weekly, recommendation: "" } : weekly} sentences={sentences} hours={patternHours} onToday={toToday} filter={<ProjectFilter hours={weekHours} value={patternsOf} onChange={setPatternsOf}/>} byProject={!patternsOf} />}
    {tab === "Backlog" && loaded && <ProjectStrip held={held} hours={hours} backlog={backlog} now={new Date(minute)} onOpen={showProjects} onNew={() => setAsking({ form: true })}/>}
    {tab === "Backlog" && <BacklogView hours={hours} onPlanWeek={openPlanWeek} onPlanItem={setForItem} dryMark={dryMark} showRow={shownRow?.list === "Backlog" ? shownRow : null} backlog={backlog} act={act} category={category} setCategory={setCategory} energy={energy} setEnergy={setEnergy} expectedOutput={expectedOutput} setExpected={setExpected} setIntention={setIntention} setTab={setTab} setPromotion={setPromotion} />}
    {tab === "Agent queue" && <AgentQueueView dryMark={dryMark} showRow={shownRow?.list === "Agent queue" ? shownRow : null} tasks={tasks} act={act} onError={setError} />}
    {tab === "History & backup" && loaded && hours.length > 0 && <ReviewList title="Week reviews" reviews={reviews.reviews} today={today()} onOpen={openReview} onNew={() => openReview(true)}/>}
    {tab === "History & backup" && <BackupView onToday={toToday} onMonths={() => openMonths(true)} hours={hours} call={call} actAll={actAll} onTookBack={async words => { await refresh(); setUndoable({ at: Date.now(), text: words, undos: [] }); }} setError={setError} />}
    </>}
    </div>
    {dryRun && <BarDryRunView drawn={dryRun} tab={tab} />}
    {undoable && <ToastStack label="Last change" center items={[{ id: `undo-${undoable.at}`, icon: "check", text: undoable.text, duration: 8000,
      ...(undoIt ? { actions: [{ label: "Undo", run: undoIt }] } : {}) }]} onDismiss={() => setUndoable(null)} pauseOnHover/>}
    {shortcuts.open && <ShortcutsSheet onClose={shortcuts.close} />}
    {promotion && <PromoteDialog title={String(promotion.title)} onClose={() => setPromotion(null)} onShare={share} />}
    {asking && "form" in asking && <ProjectForm key={asking.project?.id ?? ""} projects={held.projects} {...(asking.project ? { project: asking.project } : {})} {...(asking.startWith ? { startWith: asking.startWith } : {})} onSave={saveProject} onClose={() => setAsking(null)}/>}
    {asking && "choose" in asking && <ChooseProject rows={asking.choose} projects={held.projects} facts={facts} onPut={project => { const rows = asking.choose; setAsking(null); void putIn(project, rows); }} onNew={() => setAsking({ form: true, rows: asking.choose })} onClose={() => setAsking(null)}/>}
    {asking && "addTo" in asking && <AddHours project={asking.addTo} projects={held.projects} hours={hours} backlog={backlog} today={today()} onAdd={async rows => { const done = await putIn(asking.addTo, rows); if (done) setAsking(null); return done; }} onClose={() => setAsking(null)}/>}
  </main></ProjectsContext.Provider>;
}
