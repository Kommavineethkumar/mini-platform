import { Chip, Icon, RollingNumber, SETTLE_SM, inShell, personActed, reducedMotion, settle, useListMotion, useMakesRoom, useDelayed } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BarDryRunView, timeOfDay, useBarDryRun } from "./BarDryRun";
import { BestHours } from "./BestHoursView";
import { BlockPlanList, FixEndForm, LineToNote, InFocusView } from "./later";
import { BlockPlanAhead, BlockPlanStart, useBlockPlan, useMinute } from "./BlockPlanView";
import { BlockTitle } from "./BlockTitle";
import { CancelledBlock } from "./CancelledBlock";
import { Durations } from "./Durations";
import { lengthSaid } from "./lengthSaid";
import { NONE_KEPT, type Offer } from "./teamFree";
import { minutesUntil, withoutOwnTime } from "./untilPlanned";
import { WeekBars, weekBars, type FocusDay } from "./WeekBars";
import { FixedLine, FixEndButton, useFixEnd, WentOn } from "./FixEnd";
import { FocusTasks, here, useTaskLink } from "./FocusTasksView";
import { handedTask } from "./focusTasks";
import { FromLine, RecentFrom } from "./FromLine";
import { noteOf } from "./LineToNote";
import { AWAY_LAB, BEST_HOURS_LAB, BLOCK_PLAN_LAB, FOCUS_TASKS_LAB, GOAL_LAB, NEXT_STEP_LAB, PARK_LAB, PLANNED_LAB, QUIET_DIAL_LAB } from "./labs";
import { justEnded } from "./takeBreak";
import { AHEAD_MS, breaksThatFit, nextOf, onNow, runsInto } from "./nextEvent";
import { NextEventLine, RunningEventLine, UNREAD, useDayEvents } from "./NextEventView";
import { minutesLeft, type PlanRow } from "./focusTogether";
import { JOIN_MIN, peopleWords, type FocusRow } from "./inFocus";
import type { Note } from "./focusNotes";
import { NotesForMe } from "./FocusNotesView";
import { NowNotesView } from "./NowNotesView";
import { NextStepCard, NextStepField, useNextStep } from "./NextStep";
import { ParkedList, ParkField } from "./ParkThought";
import { BLOCK_MAX, BLOCK_MIN, extendProblem, MORE_MIN, onceAsked } from "./moreTime";
import { PARKED_MAX, thoughtOf } from "./parkedThoughts";
import { PlannedCard, usePlanned, type PlannedStart } from "./PlannedCard";
import { PresetList } from "./PresetList";
import { titleToShare } from "./promises";
import { PromisesView, showsPromises } from "./PromisesView";
import { PulledAway, usePulledAway } from "./PulledAway";
import { blockSaid } from "./pauses";
import { quietTitle, stepped } from "./quietDial";
import { DONE_KEY, handoffKey, readDone, readOrigin, readSent, withDone, type Origin, type Sent } from "./sentIn";
import { KeptPages, SitesRow, useSitesWait } from "./SitesWait";
import { FaceChoice, QuietFaceView, usePeek, useTimerFace, type TimerFace } from "./QuietDialView";
import { TimeByTask } from "./TimeByTask";
import { FocusSuggestions } from "./FocusSuggestions";
import { hourPreset } from "./suggest";
import { TaskAfterBlock } from "./TaskAfterBlock";
import { BlockTodosView, useBlockTodos } from "./BlockTodosView";
import { underPause, underTimer, type UnderTimer } from "./underTimer";
import { useFocusNotes } from "./useFocusNotes";
import { useFocusTogether } from "./useFocusTogether";
import { useInFocus } from "./useInFocus";
import { useNowNotes } from "./useNowNotes";
import { useLabs } from "./useLab";
import { useParked } from "./useParked";
import { usePromises } from "./usePromises";
import { useTeam } from "./useTeamRoom";
import { useWeekGoal } from "./useWeekGoal";
import { WeekGoal } from "./WeekGoal";

export const APP_NAME = "Focus";
const LABS = [FOCUS_TASKS_LAB, PARK_LAB, BEST_HOURS_LAB, NEXT_STEP_LAB, BLOCK_PLAN_LAB, QUIET_DIAL_LAB, PLANNED_LAB, GOAL_LAB, AWAY_LAB] as const;
const WORKSPACE_CHANGED = "Workspace changed; reopen Focus.";
/** What the person reads for a failed call: the message alone, never the error's class name (`String(e)` gives "MiniApiError: ..."). */
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
type Preset = { title: string; minutes: number };
type Digest = { id: string; title: string; category?: string; completedAt: string; focusedMin: number; /** The length it was set to: less was focused when it was finished early. */ plannedMin?: number; summary: string; /** Where the block came from (sentIn.ts). */ from?: unknown };
type Status = { /** The break that is on; null for none. */ break?: { until: number; minutes: number } | null; status: string; remainingSeconds: number; progress: number; todayCount: number; session?: { title: string; linkedHourId?: string; linkedTaskId?: string; linkedPlace?: unknown; status: string; durationMin?: number; startedAt?: string; endsAt?: string; remainingMs?: number; pausedAt?: string; completedAt?: string }; lastDigest?: Digest; /** Where the block on the timer came from (sentIn.ts). */ from?: unknown };

/** What the shell's title band shows for the current timer state. While a block runs, pass the seconds left and the
 *  title leads with them ("12:04 · Write spec"), so the time stays in sight from any other window. */
export function focusTitle(state: Status | undefined, seconds?: number): string {
  const left = (base: string) => (seconds === undefined ? base : `${clock(seconds)} · ${base}`);
  if (state?.status === "active") return left(state.session?.title || "Focus block");
  if (state?.status === "paused") return left(`${state.session?.title || "Focus block"} · Paused`);
  if (state?.session?.status === "completed" && justEnded(state.session, Date.now())) return "Block complete";
  return "Start a block";
}

/** The block the timer last read as cancelled, as the bar's dry run of bringing it back needs it, or null. */
export function cancelledOf(s: Status["session"]): { title: string; endsAt: number; remainingMs?: number; cancelledAt: number } | null {
  if (s?.status !== "cancelled" || !s.endsAt || !s.completedAt) return null;
  const endsAt = Date.parse(s.endsAt), cancelledAt = Date.parse(s.completedAt);
  if (!Number.isFinite(endsAt) || !Number.isFinite(cancelledAt)) return null;
  return { title: s.title, endsAt, cancelledAt, ...(typeof s.remainingMs === "number" ? { remainingMs: s.remainingMs } : {}) };
}

/** `m:ss` with tabular minutes; hours fold into minutes so a 90-minute block reads 90:00. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A recent block's time, short: "Today 10:30", "Yesterday 09:10", "Mon 16:20" within the week, else "Dec 3". */
export function whenShort(iso: string, now = Date.now()): string {
  const at = new Date(iso), day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const startOf = (daysBack: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime();
  const ms = at.getTime();
  if (ms >= startOf(0)) return `Today ${timeOfDay(ms)}`;
  if (ms >= startOf(1)) return `Yesterday ${timeOfDay(ms)}`;
  if (ms >= startOf(6)) return `${at.toLocaleDateString([], { weekday: "short" })} ${timeOfDay(ms)}`;
  return at.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** The time left in words, by the minute: what a screen reader says for the dial and its progress bar. */
export function leftInWords(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  return seconds < 60 ? "Less than a minute left" : `${m} minutes left`;
}

function setTitle(title: string): void {
  try { mini.ui?.setTitle?.(title, APP_NAME); } catch { /* not hosted */ }
}

const DIAL = 204, CX = DIAL / 2, R = 88, C = 2 * Math.PI * R;
const TICKS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * 2 * Math.PI, r1 = 94, r2 = 99;
  return { x1: CX + r1 * Math.sin(a), y1: CX - r1 * Math.cos(a), x2: CX + r2 * Math.sin(a), y2: CX - r2 * Math.cos(a) };
});

function Dial(props: { fraction: number; time: string; caption: string; state: "idle" | "active" | "paused"; title?: string; last?: boolean; face?: ComponentChildren; /** The time was set, not counted down: another length rolls to its digits. */ set?: boolean }) {
  const f = Math.min(1, Math.max(0, props.fraction));
  return <div class={`dial ${props.state}${props.last ? " last" : ""}`} title={props.title}>
    <svg viewBox={`0 0 ${DIAL} ${DIAL}`} aria-hidden="true" focusable="false">
      <g class="ticks">
        {TICKS.map((t, i) => <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} />)}
      </g>
      <circle class="track" cx={CX} cy={CX} r={R} />
      <circle class="arc" cx={CX} cy={CX} r={R} stroke-dasharray={`${C} ${C}`} stroke-dashoffset={C * (1 - f)} transform={`rotate(-90 ${CX} ${CX})`} />
    </svg>
    {props.face ?? <div class="dial-face">
      <p class="time">{props.set ? <RollingNumber value={props.time} /> : props.time}</p>
      <p class="dial-caption">{props.caption}</p>
    </div>}
  </div>;
}

/** During an interruption: when the block would end if the person went on now. It moves with the clock. */
function EndsIfResumed({ seconds, since }: { seconds: number; since: string | undefined }) {
  const now = Math.max(useMinute(true), Date.now()), days = since && Number.isFinite(Date.parse(since)) ? whenShort(since, now) : "Today";
  return <>
    <p class="ends">Resume now to end at {timeOfDay(now + seconds * 1000)}</p>
    {/* Left on pause since another day: when, and that finishing it does not count it for today (the worker keeps that day). */}
    {!days.startsWith("Today") && <p class="ends ends-since">On pause since {days.replace(/^Yesterday/, "yesterday")}. Finish early counts it for that day.</p>}
  </>;
}

function TimerDial(props: {
  paused: boolean;
  deadline: number | undefined;
  syncedAt: number;
  remainingSeconds: number;
  durationMin: number | undefined;
  baseProgress: number;
  state: Status | undefined;
  onExpire: () => void;
  /** A calmer timer (labs): what the dial and the window title show. Left out, they show the full clock. */
  timer?: TimerFace;
  /** Stands beside when the block ends: the button that moves that end. */
  more?: ComponentChildren;
}) {
  const face = props.timer?.face, quiet = face === "minutes" || face === "ring" ? face : undefined;
  const peek = usePeek(!!quiet);
  // A quiet dial moves by steps; only while the exact time is asked for does it follow every second.
  const coarse = !!quiet && !peek.peeking;
  const [now, setNow] = useState(() => props.syncedAt);
  useEffect(() => {
    setNow(props.syncedAt);
  }, [props.syncedAt]);
  useEffect(() => {
    if (props.paused || props.deadline === undefined) return;
    // No ticks while the shell has this frame parked; showing it again redraws at once if a second has passed.
    const deadline = props.deadline;
    const read = () => (coarse ? deadline - stepped((deadline - Date.now()) / 1000) * 1000 : Date.now());
    let over = false;
    const settle = () => { if (over) return; over = true; setNow(Date.now()); props.onExpire(); };
    // A timeout stands still while the computer sleeps, so a tick that finds the end has passed ends the block as well.
    const stopTick = mini.activeInterval(() => { setNow(read()); if (Date.now() >= deadline) settle(); }, 1000);
    if (quiet) setNow(read());
    const settlement = setTimeout(settle, Math.max(0, props.deadline - Date.now()));
    return () => { stopTick(); clearTimeout(settlement); };
  }, [props.paused, props.deadline, coarse]);
  const effectiveNow = Math.max(now, props.syncedAt);
  const seconds = !props.paused && props.deadline !== undefined ? Math.max(0, Math.ceil((props.deadline - effectiveNow) / 1000)) : props.remainingSeconds;
  const drawn = quiet && !props.paused ? stepped(seconds) : seconds;
  const windowTitle = quiet ? quietTitle(props.state?.session?.title || "Focus block", quiet, drawn, props.paused) : focusTitle(props.state, seconds);
  useEffect(() => { setTitle(windowTitle); }, [windowTitle]);
  const progress = !props.paused && props.durationMin ? Math.min(1, Math.max(0, 1 - (coarse ? drawn : seconds) / (props.durationMin * 60))) : props.baseProgress;
  return <>
    <Dial state={props.paused ? "paused" : "active"} fraction={1 - progress} time={clock(seconds)} caption={props.paused ? "Paused" : "Remaining"}
      title={props.durationMin ? `${props.durationMin} min block` : undefined}
      {...(quiet ? { last: !props.paused && drawn <= 60, face: <QuietFaceView face={quiet} seconds={drawn} paused={props.paused} exact={peek.peeking ? clock(seconds) : undefined} peek={peek.on} /> } : {})} />
    <progress class="sr-only" aria-label="Focus progress" aria-valuetext={leftInWords(seconds)} value={progress} max={1} />
    <span id="focus-left" hidden>{props.paused ? `Paused, ${leftInWords(seconds).toLowerCase()}` : leftInWords(seconds)}</span>
    <div class={quiet === "ring" ? "ends-row ends-below" : "ends-row"}>
      {!props.paused && props.deadline !== undefined && <p class={quiet === "ring" && coarse ? "ends ends-off" : "ends"}>Ends at {timeOfDay(props.deadline)}</p>}
      {props.paused && <EndsIfResumed seconds={props.remainingSeconds} since={props.state?.session?.pausedAt} />}
      {props.more}
    </div>
    {props.timer && <FaceChoice timer={props.timer} />}
  </>;
}

type DaySummary = { recent?: Digest[]; days?: { date: string; completed: number; focusedMinutes: number }[]; streakDays?: number };

/** Today's focused minutes (the last day of the summary), the last 7 days' minutes, and the run of days with a finished block. */
export function dayStatsOf(r: DaySummary | undefined): { minutesToday: number; minutesWeek: number; streak: number } {
  const days = Array.isArray(r?.days) ? r.days : [];
  const mins = (d: { focusedMinutes?: unknown } | undefined) => typeof d?.focusedMinutes === "number" ? d.focusedMinutes : 0;
  const minutesToday = mins(days[days.length - 1]);
  const minutesWeek = days.slice(-7).reduce((n, d) => n + mins(d), 0);
  return { minutesToday, minutesWeek, streak: typeof r?.streakDays === "number" ? r.streakDays : 0 };
}

/** "45 min" under an hour, else "1 h 30 min". */
export function minutesShort(min: number): string {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** What the record says of the block on the timer. A block is ended a moment before its record is written, and whoever asks in between
 *  gets the one of the block before: that is not this block's, and it comes with the next answer. */
const summaryOf = (s: Status): string | undefined => (!s.lastDigest?.id || !s.session?.startedAt || s.lastDigest.id === s.session.startedAt ? s.lastDigest?.summary : undefined);
/** The line about a block that just ended, without its full stop; one ended at once has no "0 min" to be proud of. */
export const doneWords = (summary: string): string => summary.replace(/^Focused 0 min\b/, "Focused under a minute").replace(/\.$/, "");

export const BREAK_MIN = 5;
/** The longer break, for after a few blocks. */
export const LONG_BREAK_MIN = 15;

/** A short break after a block: the dial counts down, and the window title shows the time left. */
function BreakDial(props: { until: number; minutes: number; onEnd: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let over = false;
    const settle = () => { if (over) return; over = true; props.onEnd(); };
    // As for a block: a tick after the computer's sleep that finds the end has passed ends the break as well.
    const stopTick = mini.activeInterval(() => { setNow(Date.now()); if (Date.now() >= props.until) settle(); }, 1000);
    const end = setTimeout(settle, Math.max(0, props.until - Date.now()));
    return () => { stopTick(); clearTimeout(end); };
  }, [props.until]);
  const seconds = Math.max(0, Math.ceil((props.until - now) / 1000));
  const title = `${clock(seconds)} · Break`;
  useEffect(() => { setTitle(title); }, [title]);
  return <Dial state="idle" fraction={seconds / (props.minutes * 60)} time={clock(seconds)} caption="Break" />;
}

/** The name of a length that was given none. */
const nameOf = (minutes: number): string => `${minutes} min block`;
/** The list with one more: in its place where the lengths go from short to long, else at the end. */
const withLength = (list: readonly Preset[], p: Preset): Preset[] => { const next = [...list, p]; return list.every((x, i) => !i || (list[i - 1]?.minutes ?? 0) <= x.minutes) ? next.sort((a, b) => a.minutes - b.minutes) : next; };
const presetLengthOk = (minutes: string) => { const n = Number(minutes); return Number.isInteger(n) && n >= BLOCK_MIN && n <= BLOCK_MAX; };

/** `until`: the block ends when the time planned for a task does, for as long as `title` is still the intention. Choosing a length drops it. */
type SetupDraft = { title: string; presetTitle: string; presetMinutes: string; chosen?: Preset; /** A length typed for the next block alone, in place of the chosen preset. */ once?: number | undefined; until?: { at: number; title: string } | undefined; /** What another app sent it from, and the hand-off that brought it. */ from?: Origin | undefined; sent?: string | undefined };
const emptySetup: SetupDraft = { title: "", presetTitle: "", presetMinutes: "25" };

export function App() {
  const [state, setState] = useState<Status>(), [error, setError] = useState(""), [announcement, setAnnouncement] = useState("");
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetStatus, setPresetStatus] = useState<"loading" | "loaded" | "unavailable" | "stale">("loading");
  const refreshPresets = useRef<() => void>(() => {});
  const savePresetFlight = useRef<number>();
  const presetNameInput = useRef<HTMLInputElement>(null);
  const composingPresetAt = useRef<number>();
  const presetMinutesInput = useRef<HTMLInputElement>(null);
  const presetChoiceRevision = useRef(0);
  const [savingPresetAt, setSavingPresetAt] = useState<number>();
  /** The answer to the person's own Save (a bad name or length, or a refusal), shown under the preset fields. */
  const [presetError, setPresetError] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [drafts, setDrafts] = useState(() => new Map<string | undefined, SetupDraft>());
  const currentDrafts = useRef(drafts);
  const [recent, setRecent] = useState<Digest[]>([]), [celebration, setCelebration] = useState("");
  const [dayStats, setDayStats] = useState({ minutesToday: 0, minutesWeek: 0, streak: 0 });
  const [week, setWeek] = useState<FocusDay[]>([]);
  const [digestRead, setDigestRead] = useState(false);
  const [breakUntil, setBreakUntil] = useState<number>();
  const [breakLength, setBreakLength] = useState(BREAK_MIN);
  /** A break's own request is on its way, or could not be kept: what the timer says about breaks does not count until it can. */
  const breakHere = useRef(false);
  const workspace = useRef(mini.context?.workspace);
  const [draftWorkspace, setDraftWorkspace] = useState(workspace.current);
  const { title, presetTitle, presetMinutes, chosen, once, until, from } = drafts.get(draftWorkspace) ?? emptySetup;
  const updateDraft = (patch: Partial<SetupDraft>) => {
    if (draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
    const current = currentDrafts.current;
    currentDrafts.current = new Map(current).set(draftWorkspace, { ...(current.get(draftWorkspace) ?? emptySetup), ...patch });
    setDrafts(currentDrafts.current);
  };
  const shell = inShell();
  const [syncedAt, setSyncedAt] = useState(() => Date.now());
  const [deadline, setDeadline] = useState<number>();
  const invalidate = useRef<() => void>(() => {});
  const alive = useRef(true);
  const generation = useRef(0);
  const statusRevision = useRef(0);
  const confirmedStatus = useRef<Status>();
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [statusError, setStatusError] = useState("");
  const refreshStatus = useRef<() => void>(() => {});
  const timerUnavailable = checkingStatus || Boolean(statusError);
  const startInFlight = useRef<number>();
  const composingIntentionAt = useRef<number>();
  const [startingAt, setStartingAt] = useState<number>();
  const starting = startingAt === generation.current;
  const controlInFlight = useRef<number>();
  const [controllingAt, setControllingAt] = useState<number>();
  const controlling = controllingAt === generation.current;
  const [digestError, setDigestError] = useState("");
  const [checkingDigest, setCheckingDigest] = useState(false);
  const refreshDigests = useRef<() => void>(() => {});
  async function loadDigest() {
    const version = generation.current, at = workspace.current;
    const current = () => alive.current && version === generation.current && at === workspace.current && at === mini.context?.workspace;
    if (!current()) return;
    setCheckingDigest(true);
    try {
      // The summary carries the recent blocks too, so one read fills the list, today's minutes and the streak.
      const r = await mini.call<DaySummary>("focus.session.digest.v1", { days: 60 });
      if (!current()) return;
      setRecent(Array.isArray(r?.recent) ? r.recent : []);
      setDayStats(dayStatsOf(r));
      setWeek(Array.isArray(r?.days) ? r.days.slice(-7) : []);
      setDigestError("");
      setDigestRead(true);
    } catch (e) {
      if (current()) setDigestError(errorText(e) || "Recent focus is unavailable.");
    } finally {
      if (current()) setCheckingDigest(false);
    }
  }
  async function refresh() {
    const version = generation.current;
    const review = statusRevision.current;
    try {
      if (workspace.current !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      const at = workspace.current;
      const s = await mini.call<Status>("focus.session.status.v1", {});
      if (!alive.current || version !== generation.current || review !== statusRevision.current ||
          at !== workspace.current || at !== mini.context?.workspace) return;
      confirmedStatus.current = s;
      setCheckingStatus(false);
      setStatusError("");
      const received = Date.now();
      setDeadline(s.status === "active" && s.remainingSeconds > 0 ? received + s.remainingSeconds * 1000 : undefined);
      setSyncedAt(received);
      if (s.break !== undefined && !breakHere.current) { setBreakUntil(s.break?.until); if (s.break) setBreakLength(s.break.minutes); }
      setState(previous => {
        if (previous?.status === "active" && s.session?.status === "completed") {
          const line = summaryOf(s) ?? "Your focus block is complete.";
          setAnnouncement(line);
          setCelebration(line);
        }
        return s;
      });
    } catch (e) {
      if (alive.current && version === generation.current && review === statusRevision.current) {
        setCheckingStatus(false);
        setStatusError(errorText(e) || "Timer status is unavailable.");
      }
    }
  }
  async function loadPresets() {
    const version = generation.current, at = workspace.current;
    const current = () => alive.current && version === generation.current && at === workspace.current && at === mini.context?.workspace;
    setPresetStatus("loading");
    try {
      const result = await mini.call<{ presets: Preset[] }>("focus.presets.list.v1", {});
      if (!current()) return;
      if (!Array.isArray(result?.presets)) { setPresetStatus("unavailable"); return; }
      setPresets(result.presets);
      setPresetStatus("loaded");
    } catch { if (current()) setPresetStatus("unavailable"); }
  }
  async function savePreset() {
    const version = generation.current;
    if (presetStatus !== "loaded" || savePresetFlight.current === version || composingPresetAt.current === version ||
        draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
    const submittedName = presetNameInput.current?.value ?? presetTitle;
    const submittedMinutes = presetMinutesInput.current?.value ?? presetMinutes;
    const minutes = Number(submittedMinutes);
    if (!presetLengthOk(submittedMinutes)) {
      setPresetError(`Choose ${BLOCK_MIN} to ${BLOCK_MAX} minutes.`);
      presetMinutesInput.current?.focus();
      return;
    }
    // A name is for those who want one.
    const name = submittedName.trim() || nameOf(minutes);
    const choiceAtSave = presetChoiceRevision.current;
    const added = { title: name, minutes };
    const next = withLength(presets, added);
    savePresetFlight.current = version;
    setSavingPresetAt(version);
    try {
      await mini.call("focus.presets.save.v1", { presets: next, expectedPresets: presets, expectedWorkspace: workspace.current });
      if (!alive.current || version !== generation.current || draftWorkspace !== mini.context?.workspace) return;
      setPresets(next);
      setAnnouncement(`Preset ${name} saved, ${minutes} minutes.`);
      const current = currentDrafts.current.get(draftWorkspace) ?? emptySetup;
      const unchanged = current.presetTitle === submittedName && current.presetMinutes === submittedMinutes;
      updateDraft({
        ...(choiceAtSave === presetChoiceRevision.current ? { chosen: added, once: undefined, until: undefined } : {}),
        ...(unchanged ? { presetTitle: "" } : {}),
      });
      setPresetError("");
    } catch (e) {
      if (alive.current && version === generation.current && draftWorkspace === mini.context?.workspace) {
        const message = errorText(e);
        if (message.startsWith("Saved presets changed.")) setPresetStatus("stale");
        else setPresetError(message);
      }
    } finally {
      if (savePresetFlight.current === version) savePresetFlight.current = undefined;
      if (alive.current && version === generation.current) setSavingPresetAt(undefined);
    }
  }
  /** The length typed for this block, offered with the others from now on. */
  const keepLength = (minutes: number) => {
    const added = { title: nameOf(minutes), minutes };
    void changePresets(withLength(presets, added), `${minutes} minutes is one of your lengths now.`).then((kept) => { if (kept && alive.current && currentDrafts.current.get(draftWorkspace)?.once === minutes) { presetChoiceRevision.current++; updateDraft({ chosen: added, once: undefined }); card.current?.querySelector<HTMLElement>(".cta")?.focus(); } });
  };
  /** A length taken off or put back in the list under the preset fields. True once it is saved. */
  async function changePresets(next: Preset[], said: string): Promise<boolean> {
    const version = generation.current, at = workspace.current;
    const current = () => alive.current && version === generation.current && at === mini.context?.workspace;
    if (presetStatus !== "loaded" || savePresetFlight.current === version || draftWorkspace !== at || !current()) return false;
    savePresetFlight.current = version;
    setSavingPresetAt(version);
    try {
      await mini.call("focus.presets.save.v1", { presets: next, expectedPresets: presets, expectedWorkspace: at });
      if (!current()) return false;
      setPresets(next);
      setPresetError("");
      setAnnouncement(said);
      return true;
    } catch (e) {
      if (current()) {
        if (errorText(e).startsWith("Saved presets changed.")) setPresetStatus("stale");
        else setPresetError(errorText(e));
      }
      return false;
    } finally {
      if (savePresetFlight.current === version) savePresetFlight.current = undefined;
      if (alive.current && version === generation.current) setSavingPresetAt(undefined);
    }
  }
  async function act(name: string, input: object = {}, done?: (answer: unknown) => void, said?: string) {
    const version = generation.current;
    const at = workspace.current;
    try {
      if (at !== mini.context?.workspace) throw new Error(WORKSPACE_CHANGED);
      const answer = await mini.call<unknown>(`focus.session.${name}.v1`, { ...input, expectedWorkspace: at });
      if (!alive.current || version !== generation.current || at !== mini.context?.workspace) return;
      done?.(answer);
      // Recipes by doing (labs): the person started a block from this screen, so a recipe being recorded may keep it as a step,
      // with the same input the action takes (never the workspace guard). The shell keeps it only while recording; it runs nothing.
      // Where this one block came from is not part of the step.
      if (name === "start") { const { from: _from, ...step } = input as { from?: unknown }; mini.actions?.did?.("focus.session.start.v1", step); }
      setError("");
      if (name === "start") { setCelebration(""); breakHere.current = false; setBreakUntil(undefined); }
      setAnnouncement(said ?? (name === "start" ? "Focus block started." : `Focus block ${name === "complete" ? "complete" : name === "pause" ? "paused" : name === "resume" ? "resumed" : name === "extend" ? `has ${MORE_MIN} more minutes` : name === "restore" ? "brought back" : "cancelled"}.`));
      invalidate.current();
    } catch (e) {
      if (!alive.current || version !== generation.current) return;
      if (/No active focus block/.test(errorText(e))) {
        setError("");
        invalidate.current();
        setAnnouncement("Your focus block already finished.");
      } else {
        setError(errorText(e));
        if (name === "restore" || errorText(e).startsWith("The focus block changed.")) invalidate.current();
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    let running = false, needStatus = false, needPresets = false, needDigests = false, readingDigests = false;
    const request = (opts: { status?: boolean; presets?: boolean; digests?: boolean } = { status: true, presets: true, digests: true }) => {
      if (opts.status) {
        needStatus = true;
        ++statusRevision.current;
        confirmedStatus.current = undefined;
        setCheckingStatus(true);
      }
      if (opts.presets) needPresets = true;
      if (opts.digests) needDigests = true;
      if (running) return;
      running = true;
      queueMicrotask(async () => {
        while ((needStatus || needPresets || needDigests) && alive.current) {
          const tasks: Promise<void>[] = [];
          if (needStatus) { needStatus = false; tasks.push(refresh()); }
          if (needPresets) { needPresets = false; tasks.push(loadPresets()); }
          if (needDigests) {
            needDigests = false; readingDigests = true;
            tasks.push(loadDigest().finally(() => { readingDigests = false; }));
          }
          await Promise.all(tasks);
        }
        running = false;
      });
    };
    invalidate.current = () => request();
    refreshPresets.current = () => request({ presets: true });
    refreshStatus.current = () => request({ status: true });
    refreshDigests.current = () => {
      if (!needDigests && !readingDigests) request({ digests: true });
    };
    const offStorage = mini.on("storage.changed", event => {
      if (event.appId !== "dev.mini.focus" || event.workspace !== workspace.current || typeof event.key !== "string") return;
      // The host sends events to a parked frame too. Nothing is read for one nobody sees: showing the app asks for everything again (the visibility handlers below).
      if (mini.visible === false) return;
      if (event.key === "focus.session" || event.key === "focus.break" || event.key === "focus.from") request({ status: true });
      // Today's number is counted from the same record.
      else if (event.key === "focus.digests") request({ status: true, digests: true });
      else if (event.key === "focus.presets") request({ presets: true });
    });
    const offHello = mini.on("hello", () => request());
    const offLag = mini.on("events.lagged", () => request());
    const offVis = mini.on("visibility", (v: boolean) => { if (v) request(); });
    const offContext = mini.on("context", () => {
      if (workspace.current !== mini.context?.workspace) {
        workspace.current = mini.context?.workspace; generation.current++;
        setDraftWorkspace(workspace.current);
        setState(undefined); setDeadline(undefined); setRecent([]); setDigestRead(false); setDayStats({ minutesToday: 0, minutesWeek: 0, streak: 0 }); setWeek([]); breakHere.current = false; setBreakUntil(undefined); setPresets([]); setPresetStatus("loading");
        setAnnouncement(""); setCelebration(""); setError(""); setPresetError(""); setStatusError(""); setDigestError(""); setCheckingDigest(false); request();
      }
    });
    const onVisibility = () => { if (!document.hidden) request(); };
    document.addEventListener("visibilitychange", onVisibility);
    // The safety-net poll keeps no timer while parked; the two visibility handlers above already ask again on show.
    const stopFallback = mini.activeInterval(() => request(), 60_000, { resume: "never" });
    let midnight: ReturnType<typeof setTimeout>;
    const armMidnight = () => {
      const next = new Date(); next.setHours(24, 0, 0, 0);
      midnight = setTimeout(() => { request(); armMidnight(); }, next.getTime() - Date.now());
    };
    armMidnight(); request();
    return () => { alive.current = false; invalidate.current = () => {}; refreshPresets.current = () => {}; refreshStatus.current = () => {}; refreshDigests.current = () => {}; offStorage(); offHello(); offLag(); offVis(); offContext(); document.removeEventListener("visibilitychange", onVisibility); stopFallback(); clearTimeout(midnight); };
  }, []);
  // Labs, each off by default and followed live (labs.ts).
  const [tasksLab = false, parkLab = false, hoursLab = false, nextLab = false, planLab = false, quietLab = false, plannedLab = false, goalLab = false, awayLab = false] = useLabs(LABS);
  const taskLink = useTaskLink(draftWorkspace, state?.session);
  const nextStep = useNextStep(nextLab, draftWorkspace, state?.session, title);
  const intentionInput = useRef<HTMLInputElement>(null);
  const plan = useBlockPlan(planLab, draftWorkspace, state?.session);
  const timerFace = useTimerFace(quietLab, draftWorkspace);
  const sites = useSitesWait(draftWorkspace, state?.session, deadline);
  const away = usePulledAway(awayLab, draftWorkspace, state?.session);
  /** "A thought" was pressed in the pause named by `end`: another number brings the keyboard to the field for one, in that pause only. */
  const [takeThought, setTakeThought] = useState<{ end?: string; n: number }>({ n: 0 });
  const teamHere = useTeam(draftWorkspace);
  const inFocus = useInFocus(teamHere);
  const notes = useFocusNotes(teamHere);
  // A teammate's note can be kept there with the lab off too. Then the list shows those alone, under their own heading.
  const parked = useParked(parkLab || !!notes, draftWorkspace);
  const listed = parkLab ? parked : { ...parked, thoughts: parked.thoughts.filter(t => t.from), draft: "", unsaved: [] };
  const together = useFocusTogether(teamHere);
  const promises = usePromises(teamHere, state?.session, inFocus, together);
  const [tasksMoved, setTasksMoved] = useState(0);
  const blockTodos = useBlockTodos(plannedLab, draftWorkspace, state?.session);
  const planned = usePlanned(plannedLab, state && (state.status === "active" || state.status === "paused" ? "running" : plan.planning ? "planning" : "idle"), draftWorkspace, state?.session, taskLink.finished?.taskId, breakUntil !== undefined, blockTodos.finished !== undefined);
  const [addingBlock, setAddingBlock] = useState(false);
  // Read when the timer has been read, and again when a block starts or ends.
  const day = useDayEvents(state && `${state.status === "active" || state.status === "paused" ? "on" : "off"} ${state.session?.startedAt ?? ""}`);
  const events = withoutOwnTime(planned.events(day.events), state?.status === "active" || state?.status === "paused" ? state.session?.linkedTaskId && state.session.title : until?.title === title.trim() ? until.title : undefined);
  // What was put right in a block (its end, its name) changes the week, the goal and the hours it is counted in, not only another block.
  const blocksRead = recent.map(d => [d.id, d.completedAt, d.focusedMin, d.title].join(" ")).join();
  const goal = useWeekGoal(goalLab, draftWorkspace, blocksRead);
  /** The end a block had before it was ended sooner for an event, for as long as the timer still has the new one. */
  const [cut, setCut] = useState<{ before: string; after: string }>();
  /** A task another app handed over while a block ran: it waits in the intention, and the timer says so. */
  const [handed, setHanded] = useState("");
  useEffect(() => { setAddingBlock(false); }, [state?.session?.startedAt, plan.planning]);
  /** The intention, changed by the person: typed, "Again", a task or a next step. */
  const intend = (patch: Partial<SetupDraft> & { title: string }) => { nextStep.edited(); updateDraft(patch); if (from) forget(); };
  /** The words were changed by hand: still the same thing, until there are none left. A length said at their end is the length chosen. */
  const retitle = (title: string) => {
    if (!title.trim()) { intend({ title }); return; }
    const said = lengthSaid(title)?.minutes, before = lengthSaid(currentDrafts.current.get(draftWorkspace)?.title ?? "")?.minutes, match = said === undefined ? undefined : presets.find(p => p.minutes === said);
    nextStep.edited();
    if (said !== undefined && said !== before) presetChoiceRevision.current++;
    updateDraft({ title, ...(said === undefined || said === before ? {} : { until: undefined, ...(match ? { chosen: match, once: undefined } : { once: said }) }) });
  };
  /** The title of the block: the words without a length that is the block's own. Another one chosen since stays part of the words. */
  const titleFor = (words: string, minutes: number | undefined): string => { const said = lengthSaid(words); return said && said.minutes === minutes ? said.title : words.trim(); };
  /** "Focus for an hour" (`startWith: "hour"`): an hour is set and the caret waits in the intention. Nothing starts, and a block
   *  that runs or words already written are left as they are. */
  const [forHour, setForHour] = useState(false), [hourAsked, setHourAsked] = useState(false);
  useEffect(() => {
    if (!hourAsked || !state || presetStatus !== "loaded" || draftWorkspace !== mini.context?.workspace) return;
    setHourAsked(false);
    if (state.status === "active" || state.status === "paused") return;
    const hour = hourPreset(presets);
    if (hour) { presetChoiceRevision.current++; updateDraft({ chosen: hour }); }
    intentionInput.current?.focus();
  }, [hourAsked, state, presetStatus, draftWorkspace]);
  // Another app sent something to work on: "Focus on this" from a task elsewhere in Mini (`task`, focusTasks.ts: the block will be
  // linked to it), or anything sent with "Send to…" (sentIn.ts: the intention keeps the way back to it). Its title becomes the
  // intention, for the workspace in front now, which may have come with the hand-off and not be drawn yet. Nothing starts: Start is
  // the next thing to press, and while a block runs it waits for the next one.
  const takeIn = (ws: string, patch: Partial<SetupDraft> & { title: string }) => {
    const current = currentDrafts.current, was = current.get(ws) ?? emptySetup;
    settleSent(was.sent);
    nextStep.edited();
    currentDrafts.current = new Map(current).set(ws, { ...was, until: undefined, from: undefined, sent: undefined, ...patch });
    setDrafts(currentDrafts.current);
    setHanded(patch.title);
    toStart.current = true;
    setAnnouncement(active ? `${patch.title} is ready for your next block.` : `${patch.title} is set for this block. ${patch.until ? `The block would end at ${timeOfDay(patch.until.at)}.` : "Press Start when you are ready."}`);
  };
  const takeTask = useRef<(params: unknown) => void>(() => {});
  takeTask.current = (params) => {
    const place = here(), task = handedTask(params, place, Date.now());
    if (!task || !place) return;
    if (task.place) taskLink.pick({ id: task.taskId, title: task.title }, task.place);
    takeIn(place.workspace, { title: task.title, ...(task.until === undefined ? {} : { until: { at: task.until, title: task.title } }) });
  };
  // View params come back when a window is restored, so a hand-off that was started, cleared or replaced is remembered and left alone.
  const settleSent = (key: string | undefined) => {
    if (!key) return;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY })
      .then((r) => mini.cap("storage.kv", "set", { key: DONE_KEY, value: withDone(readDone(r?.value), key) }))
      .catch(() => { /* not remembered: a reload fills it in once more */ });
  };
  const forget = () => {
    settleSent(currentDrafts.current.get(draftWorkspace)?.sent);
    updateDraft({ from: undefined, sent: undefined });
  };
  const toStart = useRef(false);
  const receive = useRef<(sent: Sent, key: string) => void>(() => {});
  receive.current = (sent, key) => takeIn(mini.context?.workspace ?? draftWorkspace, { title: sent.title, from: sent.origin ?? undefined, sent: key });
  useEffect(() => {
    try {
      return mini.onViewParams(async (p, h) => {
        if (!h.resume && (p as { startWith?: unknown }).startWith === "hour") { setForHour(true); setHourAsked(true); }
        const sent = readSent(p);
        // An earlier document of this window already took the task it was opened with.
        if (!sent) { if (!h.resume) takeTask.current(p); return; }
        const key = handoffKey(mini.view?.instance, p);
        if (h.initial) {
          const done = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY }).then((r) => readDone(r?.value), (): string[] => []);
          if (done.includes(key)) return;
        }
        receive.current(sent, key);
      });
    } catch { return undefined; }
  }, []);
  const heading = focusTitle(state);
  const paused = state?.status === "paused", active = state?.status === "active" || paused;
  const nowNotes = useNowNotes(teamHere, inFocus, notes, active);
  /** When a finished block really ended (FixEnd.tsx), and the recent block whose end is being changed. */
  const fixEnd = useFixEnd(draftWorkspace, state?.session?.startedAt, setAnnouncement, minutesShort, () => refreshDigests.current()), [fixing, setFixing] = useState("");
  // Starting or ending a block swaps the whole card, and a button is off while its request runs: both take focus away. It
  // goes to the card that came (the running timer, where Space pauses; else Start), or back to the button that was off.
  const card = useRef<HTMLElement>(null);
  const had = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const letGo = () => { had.current = null; };
    // Focus in another part of the page (parked thoughts, recent blocks) is that part's own to look after.
    const elsewhere = (e: FocusEvent) => { if (e.target instanceof Node && !card.current?.contains(e.target)) letGo(); };
    // Left on purpose: the control is still there and still on, so there is nothing to give back.
    const left = (e: FocusEvent) => { const el = e.target as Element; queueMicrotask(() => { if (el === had.current && el.isConnected && !el.matches(":disabled")) letGo(); }); };
    document.addEventListener("pointerdown", letGo, true);
    document.addEventListener("focusin", elsewhere);
    document.addEventListener("focusout", left);
    return () => { document.removeEventListener("pointerdown", letGo, true); document.removeEventListener("focusin", elsewhere); document.removeEventListener("focusout", left); };
  }, []);
  useLayoutEffect(() => {
    const was = had.current, now = document.activeElement;
    // The timer card itself is a stop only while a block runs.
    const ended = was === card.current && !active;
    // `hasFocus`: the person may have gone on to the shell round this frame, which also leaves the page without focus here.
    if (!was || !card.current || !document.hasFocus() || (now && now !== document.body && !ended)) return;
    const to = was.isConnected && !ended ? was : active ? card.current : card.current.querySelector<HTMLElement>(".cta");
    if (to && !to.matches(":disabled")) to.focus();
  });
  // What was just sent: focus goes to Start once it can be pressed.
  useEffect(() => {
    if (!toStart.current || !state || timerUnavailable) return;
    toStart.current = false;
    if (!active) card.current?.querySelector<HTMLElement>(".cta")?.focus();
  });
  // While a block runs, the timer keeps the window title (with the time left); otherwise the heading does.
  useEffect(() => { if (!active && breakUntil === undefined) setTitle(heading); }, [heading, active, breakUntil]);
  // Mini keeps the break and says when it is over, also with Focus closed (takeBreak.ts). Where it cannot, this screen counts it down alone.
  const tellBreak = (name: "start" | "end", input: object) => {
    breakHere.current = true;
    void mini.call(`focus.break.${name}.v1`, { ...input, expectedWorkspace: workspace.current }).then(() => { breakHere.current = false; }, () => { breakHere.current = name === "start"; });
  };
  const startBreak = (min: number) => { setBreakLength(min); setBreakUntil(Date.now() + min * 60_000); setAnnouncement(`Break started: ${min} minutes.`); tellBreak("start", { minutes: min }); };
  const endBreak = (announce: string) => { setBreakUntil(undefined); setAnnouncement(announce); tellBreak("end", {}); };
  // Nothing chosen yet: the length the last two blocks were set to, where it is a saved one, so whoever works in fifties need not
  // choose that every day. One block alone may have been a teammate's or a plan's.
  const usual = recent.length > 1 && recent[0]?.plannedMin === recent[1]?.plannedMin ? recent[0]?.plannedMin : undefined;
  const usualAt = presets.findIndex(p => p.minutes === usual), preferred = usualAt >= 0 ? usualAt : presets.findIndex(p => p.minutes === 25);
  const indexFor = (choice?: Preset) => {
    const selected = choice ? presets.findIndex(p => p.title === choice.title && p.minutes === choice.minutes) : -1;
    return selected >= 0 ? selected : Math.max(preferred, 0);
  };
  const lengthOf = (d: SetupDraft): Preset | undefined => (d.once === undefined ? presets[indexFor(d.chosen)] : { title: "", minutes: d.once });
  const index = once === undefined ? indexFor(chosen) : -1;
  const preset = once === undefined ? presets[index] : { title: "Just this block", minutes: once };
  const clockNow = useMinute(!active && until !== undefined);
  const minutesPlanned = until && until.title === title.trim() && !plan.planning ? minutesUntil(until.at, clockNow) : null;
  const minutes = minutesPlanned ?? preset?.minutes ?? 25;
  /** Start a block from this screen, once at a time and only while the timer shown is confirmed. */
  const begin = (block: { title: string; minutes: number; linkedTaskId?: string; from?: Origin }, done: (answer: unknown) => void) => {
    const version = generation.current;
    if (!state || state !== confirmedStatus.current || composingIntentionAt.current === version || startInFlight.current === version ||
        draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
    startInFlight.current = version;
    setHanded("");
    setStartingAt(version);
    void act("start", block, done).finally(() => {
      if (startInFlight.current !== version) return;
      startInFlight.current = undefined;
      if (alive.current && generation.current === version) setStartingAt(undefined);
    });
  };
  /** Start a block with what it is for: its board task, and the next step it takes up. */
  const startFor = ({ title, minutes, task, todos, from }: PlannedStart & { from?: Origin }, then?: (answer: unknown) => void) => {
    const step = nextStep.taking(title);
    begin({ title, minutes, ...(task ? { linkedTaskId: task.taskId } : {}), ...(from ? { from } : {}) }, answer => { then?.(answer); updateDraft({ until: undefined }); taskLink.started(answer, task); blockTodos.started(answer, todos); nextStep.started(answer, step); });
  };
  /** What stands in the setup fields; `other` gives the length, and the name when the person wrote none. */
  const start = (other?: { title: string; minutes: number }, began?: (startedAt: string) => void) => {
    const current = currentDrafts.current.get(draftWorkspace) ?? emptySetup;
    const left = current.until && current.until.title === current.title.trim() ? minutesUntil(current.until.at, Date.now()) : null;
    // The planned time ran out since the button was drawn: the usual lengths come back, and nothing starts that it did not say.
    if (!other && minutesPlanned !== null && left === null) { updateDraft({ until: undefined }); return; }
    const block = other ?? (left !== null ? { title: "", minutes: left } : lengthOf(current));
    const task = taskLink.fromPick(current.title.trim());
    startFor({ title: (task ? current.title.trim() : titleFor(current.title, block?.minutes)) || block?.title || "", minutes: block?.minutes ?? 25, ...(task ? { task } : {}), ...(current.from ? { from: current.from } : {}) },
      answer => {
        settleSent(current.sent); updateDraft({ sent: undefined });
        const at = (answer as { session?: { startedAt?: unknown } } | null)?.session?.startedAt;
        if (typeof at === "string") began?.(at);
      });
  };
  // The timer is asked for again each time Focus comes back into view, which is when these are pressed most. A press meanwhile is
  // kept and goes once the answer is here, unless a block runs by then. When there is no answer, the page says that instead.
  const kept = useRef<{ version: number; go: () => void }>();
  const confirmed = !!state && state === confirmedStatus.current;
  const onceConfirmed = (go: () => void) => { if (confirmed) go(); else if (!statusError) kept.current = { version: generation.current, go }; };
  useEffect(() => {
    const press = kept.current;
    if (!press || (!confirmed && !statusError)) return;
    kept.current = undefined;
    if (confirmed && !active && press.version === generation.current) press.go();
  });
  /** A block of the person's own that ends in the same minute as theirs. The end may have come closer since the line was drawn. */
  const joinIn = (row: FocusRow) => {
    const left = Math.floor(row.until / 60_000) - Math.floor(Date.now() / 60_000);
    if (left < JOIN_MIN) { setAnnouncement("That block ends too soon to join."); inFocus?.look(); return; }
    had.current = card.current; // the timer takes the keyboard once it runs
    start({ title: `Focus with ${peopleWords({ me: false, names: row.names })}`, minutes: left }, promises?.joined(row));
  };
  /** The block of a plan whose time has come. Someone late gets one that ends when everyone's does. */
  const startPlan = (row: PlanRow) => {
    const left = minutesLeft(row, Date.now());
    if (left < BLOCK_MIN) { setAnnouncement("That block is nearly over."); together?.look(); return; }
    had.current = card.current;
    start({ title: row.words || (row.names.length ? `Focus with ${peopleWords({ me: false, names: row.names })}` : "Focus together"), minutes: left });
  };
  /** A block in the time the team keeps free of meetings. A press in its last minutes gets the shortest one. */
  const startKept = (offer: Offer) => {
    if (offer.end <= Date.now()) { setAnnouncement("That time is over."); inFocus?.look(); return; }
    had.current = card.current;
    start({ title: "", minutes: offer.toEnd ? minutesUntil(offer.end, Date.now()) ?? BLOCK_MIN : offer.minutes });
  };
  const latest = useRef({ joinIn, startPlan, startKept });
  latest.current = { joinIn, startPlan, startKept };
  /** Plan a few blocks (labs): the setup fields fill the plan instead of starting. */
  const addToPlan = () => {
    if (plan.full || starting || composingIntentionAt.current === generation.current || draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
    const current = currentDrafts.current.get(draftWorkspace) ?? emptySetup;
    const selectedPreset = lengthOf(current);
    const task = taskLink.fromPick(current.title.trim());
    const name = (task ? current.title.trim() : titleFor(current.title, selectedPreset?.minutes)) || selectedPreset?.title || "";
    void plan.add({ title: name, minutes: selectedPreset?.minutes ?? 25, ...(task ? { task: { taskId: task.taskId, place: task.place } } : {}) }).then(kept => {
      if (!kept && !currentDrafts.current.get(draftWorkspace)?.title) updateDraft({ title: current.title });
    });
    settleSent(current.sent);
    updateDraft({ title: "", from: undefined, sent: undefined });
    setAddingBlock(true);
    intentionInput.current?.focus();
    setAnnouncement(`${name || "Focus block"} added to your plan.`);
  };
  /** A new name for the running block. A button pressed to leave the field (Finish early, say) waits until the name is kept. */
  const renaming = useRef<Promise<void>>();
  const rename = (name: string, done: () => void) => {
    if (state !== confirmedStatus.current || controlInFlight.current === generation.current || !state?.session) return;
    const { startedAt, endsAt, status, remainingMs } = state.session;
    const flight = act("rename", { title: name, expectedTimer: { startedAt, endsAt, status, ...(remainingMs === undefined ? {} : { remainingMs }) } }, done, `This block is now ${name}.`)
      .finally(() => { if (renaming.current === flight) renaming.current = undefined; });
    renaming.current = flight;
  };
  /** `more`: what the request carries besides the timer it is about, and what to say and do once it went through. */
  const controlTimer = (name: "pause" | "resume" | "cancel" | "complete" | "extend" | "restore", more: { status?: unknown; endsAt?: string; said?: string; done?: (answer: unknown) => void } = {}) => {
    const version = generation.current;
    if (state !== confirmedStatus.current || controlInFlight.current === version || draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace || !state?.session) return;
    const { startedAt, endsAt, status, remainingMs } = state.session;
    if (!startedAt || !endsAt) {
      invalidate.current();
      return;
    }
    controlInFlight.current = version;
    setControllingAt(version);
    const { said, done, ...input } = more;
    const go = () => act(name, { ...(name === "extend" && !more.endsAt ? { minutes: MORE_MIN } : {}), ...input, expectedTimer: { startedAt, endsAt, status, ...(remainingMs === undefined ? {} : { remainingMs }) } }, done, said);
    void (renaming.current ? renaming.current.then(go) : go()).finally(() => {
      if (controlInFlight.current !== version) return;
      controlInFlight.current = undefined;
      if (alive.current && generation.current === version) setControllingAt(undefined);
    });
  };
  // "Press Space to pause" holds wherever in Focus the last press was, as long as no control has the keyboard.
  const spaceTo = useRef<(() => void) | null>(null);
  spaceTo.current = active ? () => controlTimer(paused ? "resume" : "pause") : null;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !spaceTo.current) return;
      if (document.activeElement && document.activeElement !== document.body || (e.target !== document.body && e.target !== document.documentElement)) return;
      e.preventDefault();
      spaceTo.current();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const isCut = !!cut && cut.after === state?.session?.endsAt;
  /** End the running block sooner, before an event. The end it had is kept for the way back. */
  const endAt = (at: number) => {
    const before = state?.session?.endsAt;
    if (before) controlTimer("extend", { endsAt: new Date(at).toISOString(), said: `The block now ends at ${timeOfDay(at)}.`, done: answer => {
      const after = (answer as { session?: { endsAt?: unknown } } | null)?.session?.endsAt;
      setCut(typeof after === "string" ? { before, after } : undefined);
    } });
  };
  const uncut = () => { if (cut) controlTimer("extend", { endsAt: cut.before, said: `The block ends at ${timeOfDay(Date.parse(cut.before))} again.`, done: () => setCut(undefined) }); };
  const toggle = () => controlTimer(paused ? "resume" : "pause");
  // Offered only while the block may still grow, so the button never answers with a refusal.
  const canExtend = active && typeof state?.session?.durationMin === "number" && extendProblem(MORE_MIN, state.session.durationMin, (state.remainingSeconds ?? 0) * 1000) === null;
  /** A teammate's note as what the next block is about. */
  const noteNext = (n: Note) => {
    intend({ title: n.text });
    setTimeout(() => intentionInput.current?.focus(), 0);
    setAnnouncement(`The note from ${n.who} is the intention. ${planning ? "Press Add to plan to line it up." : "Press Start when you are ready."}`);
  };
  const keepNote = async (n: Note): Promise<string | undefined> => {
    if (await parked.putBack(thoughtOf(n, Date.now()))) return undefined;
    return parked.thoughts.length >= PARKED_MAX ? `${PARKED_MAX} lines are kept already, the most Focus holds. Clear one to make room.` : `The note from ${n.who} could not be kept on this computer. Try again.`;
  };
  /** "Again" on a recent block: its title becomes the intention, with the length it was set to. The list is
   *  below the timer, often out of sight of it, so the keyboard and the page go to the button that starts it. */
  const setUpAgain = (d: Digest) => {
    const set = d.plannedMin ?? d.focusedMin, match = presets.find(p => p.minutes === set);
    // A block cut short for a meeting, say: a length that is no preset is used for this one alone.
    const alone = match ? undefined : onceAsked(String(set));
    if (match || alone) presetChoiceRevision.current++;
    intend({ title: d.title, until: undefined, ...(match ? { chosen: match, once: undefined } : alone ? { once: alone } : {}) });
    const origin = readOrigin(d.from);
    if (origin) updateDraft({ from: origin });
    setAnnouncement(`Ready to start ${d.title}.`);
    const next = card.current?.querySelector<HTMLElement>(".cta") ?? intentionInput.current;
    next?.focus({ preventScroll: true });
    next?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const savingPreset = savingPresetAt === generation.current;
  const completed = !active && state?.session?.status === "completed";
  // "Take a breath" is for the minutes after a block. Later, or once the plan has moved on to a time block that is on, the screen is
  // ready for the next one again. What the block still asks (is the task done, a line for the note) stays until it is answered.
  const lately = completed && justEnded(state.session ?? {}, Date.now()), minuteNow = useMinute(lately);
  const breath = lately && !((planned.shown?.lead.start ?? Infinity) <= minuteNow);
  const linkedHourId = completed ? state.session?.linkedHourId : undefined;
  const completedGeneration = generation.current;
  const closeOutHour = () => {
    if (!linkedHourId || !alive.current || generation.current !== completedGeneration ||
        state !== confirmedStatus.current || startInFlight.current === completedGeneration ||
        draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
    mini.ui.openView({ app: "dev.mini.capital", view: "main", params: { closeHourId: linkedHourId } });
  };
  const today = state?.todayCount ?? 0;
  // Nobody who has finished a block is offered anything new here.
  const firstTime = digestRead && recent.length === 0 && today === 0;
  // The bar knows the pane: a dry run of starting or changing a block, drawn from what the view already holds (BarDryRun.tsx).
  const dryRun = useBarDryRun(() => {
    const now = Date.now();
    const running = state?.status === "active" && deadline !== undefined;
    return {
      status: state?.status ?? null,
      title: state?.session?.title ?? "",
      durationMin: typeof state?.session?.durationMin === "number" ? state.session.durationMin : null,
      remainingSeconds: running ? Math.max(0, Math.ceil((deadline - now) / 1000)) : state?.remainingSeconds ?? 0,
      todayCount: today,
      presets,
      workspace: workspace.current,
      cancelled: cancelledOf(state?.session),
      now,
      timeOf: timeOfDay,
    };
  });
  const dryStart = dryRun?.kind === "start" ? dryRun : null;
  const dryMark = !!dryRun && dryRun.kind !== "refused" && dryRun.kind !== "start" && dryRun.known;
  // One problem shows at a time, in its own place. The reply to the person's own Save comes first; then the timer, then a
  // refused action, then presets and history reads (the top "Try again" re-runs every read that failed).
  const presetsFailed = presetStatus === "unavailable" || presetStatus === "stale";
  // Most saves and reads end within a moment: words that came and went would push the page down and up again.
  const slowSave = useDelayed(savingPreset), slowPresets = useDelayed(presetStatus === "loading");
  const problem = presetError ? "presets" : statusError ? "status" : error ? "action" : presetsFailed ? "presets" : digestError ? "history" : null;
  const retryAll = () => {
    if (statusError) refreshStatus.current();
    if (presetsFailed) refreshPresets.current();
    if (digestError) refreshDigests.current();
  };
  const draftClause = presetTitle.trim() ? " Your draft is still here." : "";
  // The preset form opens itself when it holds a draft or a problem; the person can still close it.
  const customNeeds = !!presetTitle.trim() || problem === "presets";
  useEffect(() => { if (customNeeds) setCustomOpen(true); }, [customNeeds]);

  // While a plan is under way the screen is about its next block; the fields come back to add one, or when they hold a line.
  const planning = plan.planning && !!state && !active;
  const composing = !planning || !plan.begun || addingBlock || title.trim() !== "";
  const dialMinutes = composing ? minutes : plan.rest[0]?.minutes ?? minutes;
  // The thing the block on the timer is about; under the intention, the thing it was filled in from.
  const blockFrom = state && (active || completed) ? readOrigin(state.from) : null, noteId = noteOf(blockFrom);
  const toIntention = () => { setTimeout(() => intentionInput.current?.focus(), 0); };
  // A break never runs into the next event: one that would is not offered, and the line about that event says why.
  const breaks = breaksThatFit([BREAK_MIN, LONG_BREAK_MIN], events, Date.now());
  const breakTime = breakUntil !== undefined || (breath && breaks.length < 2);
  // Another block for the task just worked on, as long as the last one. While its title still stands in the intention, Start is that.
  const lastTask = taskLink.finished;
  const keepGoing = lastTask && taskLink.fromPick(title.trim())?.taskId !== lastTask.taskId
    ? () => startFor({ title: state?.session?.title ?? "", minutes: Math.min(BLOCK_MAX, Math.max(BLOCK_MIN, state?.session?.durationMin ?? minutes)), task: lastTask }) : undefined;
  // The button above already is the block for what the plan says now, so the card does not offer it a second time.
  const planTaken = minutesPlanned !== null && !!planned.shown?.lead.taskId && planned.shown.lead.taskId === taskLink.fromPick(title.trim())?.taskId;
  // What speaks under Start, one at a time (underTimer.ts). The goal waits until the plan and the schedule have been read, so it does not
  // move as they arrive; opened, it stays where it was pressed.
  const nextEvent = nextOf(events, Date.now(), AHEAD_MS), inEvent = !!onNow(events, Date.now());
  const stepOffered = nextLab && composing && !(planning && plan.blocks.some(b => b.title === nextStep.offer?.step));
  const now = underTimer({
    planned: !!planned.shown && !planTaken,
    eventClose: inEvent || !!nextEvent && (breakTime || runsInto(nextEvent, dialMinutes, Date.now())),
    step: stepOffered && !!nextStep.offer,
    eventLater: !!nextEvent,
    tasks: tasksLab && composing,
    goal: goalLab && !planning,
  });
  const goalWas = useRef<UnderTimer["goal"]>("below");
  if (!goal.open || active) goalWas.current = now.goal;
  const goalAt = goalWas.current, goalView = goalLab && !active && state && draftWorkspace && planned.settled && day !== UNREAD
    ? <WeekGoal key={`goal ${draftWorkspace}`} lab={goal} usual={dialMinutes} say={minutesShort} /> : null;
  const pauseRow = underPause({ asks: away.asks, reason: away.reason, writing: parked.draft.trim() !== "" || parked.unsaved.length > 0 });
  const pausedSaid = awayLab && completed ? blockSaid(away.list, state?.session?.startedAt) : "";
  /** Under a recent block: how often it was paused and why. The one that just ended says it above. */
  const pausesOf = (id: string) => { const said = awayLab && !(completed && breakUntil === undefined && id === state?.session?.startedAt) ? blockSaid(away.list, id) : ""; return said && <span class="recent-m">{said}</span>; };
  const untilNext = planning || breakUntil !== undefined ? {} : { onUntil: (minutes: number) => start({ title: "", minutes }) };
  const afterBlock = <>
    {breakUntil !== undefined
      ? <div class="done-row">
        <p class="done">On a break until {timeOfDay(breakUntil)}.</p>
        <button type="button" class="sec-btn quiet" onClick={() => endBreak("Break ended.")}><Icon name="x" size={14} />End break</button>
      </div>
      : breath && <div class="done-row">
        <p class="done">{doneWords((state && summaryOf(state)) || celebration || "Block complete")}. Take a breath.</p>
        {pausedSaid && <p class="lab-line done-paused">{pausedSaid}</p>}
        {breaks.includes(BREAK_MIN) && <button type="button" class="sec-btn" onClick={() => startBreak(BREAK_MIN)} disabled={starting}><Icon name="clock" size={14} />Take a {BREAK_MIN} min break</button>}
        {breaks.includes(LONG_BREAK_MIN) && <button type="button" class="sec-btn quiet" aria-label={`Take a ${LONG_BREAK_MIN} min break`} title="A longer break, for after a few blocks" onClick={() => startBreak(LONG_BREAK_MIN)} disabled={starting}>{LONG_BREAK_MIN} min</button>}
      </div>}
    {completed && digestRead && draftWorkspace && <WentOn key={`went ${draftWorkspace}`} list={recent} workspace={draftWorkspace} fix={fixEnd} say={minutesShort} timeOf={timeOfDay} rests={breakUntil !== undefined} quiet={inEvent || planning} disabled={starting} onOther={setFixing} onDone={() => card.current?.querySelector<HTMLElement>(".cta")?.focus()} />}
    <FixedLine fix={fixEnd} say={minutesShort} at="timer" />
    {/* A Capital hour has its own way back above this list. */}
    {breath && blockFrom && !from && !(linkedHourId && blockFrom.app === "dev.mini.capital") && <FromLine origin={blockFrom} beside="" onProblem={setError} />}
    {completed && noteId && draftWorkspace && <LineToNote key={`${draftWorkspace} ${state.session?.startedAt}`} noteId={noteId} workspace={draftWorkspace} />}
    {nextLab && completed && <NextStepField key={`${draftWorkspace} ${state?.session?.startedAt}`} lab={nextStep} />}
    {linkedHourId && <button type="button" class="sec-btn" onClick={closeOutHour} disabled={timerUnavailable || starting}><Icon name="chart" size={14} />Close out hour in Capital</button>}
    {taskLink.finished && <TaskAfterBlock key={`${taskLink.finished.startedAt} ${taskLink.finished.place.project ?? ""}`} link={taskLink.finished} disabled={starting} onMoved={() => { planned.answered(); setTasksMoved(n => n + 1); }} {...(keepGoing ? { onKeep: keepGoing } : {})} />}
    {blockTodos.finished && draftWorkspace && <BlockTodosView key={blockTodos.finished.startedAt} todos={blockTodos.finished.todos} workspace={draftWorkspace} disabled={starting} onTicked={(todo, at) => { blockTodos.ticked(todo, at); planned.answered(); }} />}
    {state && <KeptPages key={draftWorkspace} lab={sites} onSay={setAnnouncement} />}
  </>;

  // Motion (docs/design/design-system/motion.md): the stage settles when the person starts, finishes or cancels a block. A block
  // that ends by itself does not move anything. What stands under the stage follows it, and a finished block joins the list.
  const page = useRef<HTMLElement>(null), stage = useRef<HTMLElement>(null);
  const showing = active ? "timer" : breakUntil !== undefined ? "break" : breath ? "done" : "setup", shownBefore = useRef(showing);
  useLayoutEffect(() => {
    // From one ready screen to another (a break after a block) only a line under the dial changes: that is no new stage.
    const swapped = (shownBefore.current === "timer") !== (showing === "timer");
    shownBefore.current = showing;
    if (swapped && stage.current && personActed()) settle(stage.current, SETTLE_SM);
  }, [showing]);
  // Within one stage (a break after a block, and the end of it) the line that says so comes in, and the dial and the rest make room.
  const whole = shownBefore.current === "timer" || showing === "timer", nowhere = useRef<HTMLElement>(null);
  useMakesRoom(whole ? nowhere : stage, showing, ":scope > .done-row");
  // The bars say the week's total themselves, so the line above them leaves it out.
  // The opened goal draws the week itself, once there is one: while it is being set, the last 7 days stand by it.
  const goalWeekShown = goalLab && goal.open && goal.goal !== null && goal.spent !== null;
  const showWeek = !active && !hoursLab && !goalWeekShown && weekBars(week).length > 0;
  const hasStats = today > 0 || dayStats.streak > 1, hasRecent = recent.length > 0 || problem === "history" || (!active && !!fixEnd.last && fixEnd.at === "list");
  // Notes from others wait until no block of the person's own runs, here or on another computer. Until the timer is read, that is unknown.
  const notesDue = !!state && !active && !!inFocus && !inFocus.elsewhere, notesShown = notesDue ? notes?.got.length ?? 0 : 0;
  const promisesShown = !!state && showsPromises(promises, active);
  useListMotion(page, [...(active && nowNotes.list.length ? ["now-notes"] : []), ...(promisesShown ? ["in-block"] : []), ...(notesShown ? ["notes"] : []), ...(inFocus?.mayShare || inFocus?.rows.length || (!active && (notes?.left.length || notes?.read.length || together?.coming.length)) ? ["in-focus"] : []), ...(hasStats ? ["stats"] : []), ...(goalView && goalAt === "below" ? ["week-goal"] : []), ...(hasRecent ? ["recent"] : [])], { selector: ":scope > .now-notes, :scope > .in-block, :scope > .notes-for-me, :scope > .in-focus, :scope > .stats, :scope > .week-goal, :scope > .recent:not(.parked)", layout: `${showing}/${planning}/${composing}/${plan.blocks.length}/${inFocus?.rows.length ?? 0}/${notesShown}/${active ? nowNotes.list.length : 0}/${notes?.left.length ?? 0}/${notes?.read.length ?? 0}/${together?.coming.length ?? 0}` });
  const blocks = useRef<HTMLUListElement>(null);
  useListMotion(blocks, recent.map(d => d.id));

  return <main ref={page} class={`focus${shell ? " in-shell" : ""}${dryRun ? " dry" : ""}`}>
    {shell
      ? <h1 class="sr-only">{heading}</h1>
      : <header class="masthead"><h1>{APP_NAME}</h1><p>Timed single-task sessions</p></header>}
    {problem === "action" && <p role="alert" class="error">{error}</p>}
    {problem === "status" && <div>
      <p role="alert" class="error">{state ? "Last confirmed Focus timer shown. " : ""}Could not check Focus timer: {statusError}</p>
      <button type="button" class="sec-btn" disabled={checkingStatus} onClick={retryAll}>Try again</button>
    </div>}
    <p class="sr-only" aria-live="polite">{announcement}</p>
    {active ? <section ref={(el) => { card.current = el; stage.current = el; }} onFocusIn={e => { had.current = e.target as HTMLElement; }} class={`stage-card timer${dryMark ? " dry-mark" : ""}`} data-mini-region="session" data-mini-region-label="Focus session" tabIndex={0} aria-label="Focus timer" aria-describedby="focus-left" aria-keyshortcuts="Space" onKeyDown={e => { if (e.code === "Space" && e.target === e.currentTarget && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) toggle(); } }}>
      <div class="intent-row">
        <BlockTitle key={state?.session?.startedAt} title={state?.session?.title ?? ""} disabled={timerUnavailable} onRename={rename} />
        {blockFrom && <FromLine origin={blockFrom} beside={state.session?.title ?? ""} onProblem={setError} />}
      </div>
      <TimerDial
        paused={paused}
        deadline={deadline}
        syncedAt={syncedAt}
        remainingSeconds={state?.remainingSeconds ?? 0}
        durationMin={state?.session?.durationMin}
        baseProgress={state?.progress ?? 0}
        state={state}
        onExpire={() => invalidate.current()}
        {...(timerFace ? { timer: timerFace } : {})}
        more={canExtend && <button type="button" class="sec-btn quiet more-time" title={`Give this block ${MORE_MIN} more minutes`} onClick={() => controlTimer("extend")} disabled={controlling || timerUnavailable}><Icon name="plus" size={12} />Add {MORE_MIN} min</button>}
      />
      <RunningEventLine events={events} deadline={paused ? undefined : deadline} cut={isCut} disabled={controlling || timerUnavailable} onEndAt={endAt} onUndo={uncut} />
      <div class="actions">
        <button type="button" class="btn primary cta" title={paused ? "Resume the timer" : "Pause the timer"} onClick={toggle} disabled={controlling || timerUnavailable}><Icon name={paused ? "play" : "pause"} size={14} />{paused ? "Resume" : "Pause"}</button>
        <button type="button" class="sec-btn" title="End now and count the time focused so far" onClick={() => controlTimer("complete")} disabled={controlling || timerUnavailable}><Icon name="check" size={14} />Finish early</button>
        <button type="button" class="sec-btn quiet" title="Stop without saving this block" onClick={() => controlTimer("cancel")} disabled={controlling || timerUnavailable}><Icon name="x" size={14} />Cancel</button>
      </div>
      {handed && handed === title && <p class="handed">“{handed}” is ready for your next block.</p>}
      {away.asks && paused && <PulledAway key={`${draftWorkspace} ${state?.session?.endsAt}`} lab={away} onThought={() => { if (parkLab) setTakeThought(t => ({ end: state?.session?.endsAt, n: t.n + 1 })); }} />}
      {blockTodos.running && draftWorkspace && <BlockTodosView key={blockTodos.running.startedAt} todos={blockTodos.running.todos} workspace={draftWorkspace} disabled={false} onTicked={blockTodos.ticked} />}
      {parkLab && pauseRow.park && <ParkField key={draftWorkspace} parked={parked} take={paused && takeThought.end === state?.session?.endsAt ? takeThought.n : 0} />}
      {(pauseRow.sites || sites.editing) && <SitesRow key={draftWorkspace} lab={sites} state={paused ? "paused" : "active"} />}
      {plan.ready && plan.rest.length > 0 && (paused || deadline !== undefined) && <BlockPlanAhead rest={plan.rest} endsAt={paused ? undefined : deadline} leftMs={(state?.remainingSeconds ?? 0) * 1000} breakMin={BREAK_MIN} timeOf={timeOfDay} />}
      <p class="hint" aria-hidden="true">Press <kbd>Space</kbd> to {paused ? "resume" : "pause"}</p>
    </section> : <section ref={(el) => { card.current = el; stage.current = el; }} onFocusIn={e => { had.current = e.target as HTMLElement; }} class={`stage-card setup${dryStart ? " dry-mark" : ""}`} aria-labelledby="focus-setup-h" data-mini-region="session" data-mini-region-label="Focus session">
      <h2 id="focus-setup-h" class="sr-only">Start a block</h2>
      {/* What just ended, and a break, come before the next block: in one place, so nothing typed in them moves. */}
      {afterBlock}
      {/* One box whichever dial is in it, so it slides from where the last one stood. */}
      <div class="dial-place">{dryStart
        ? <Dial state="idle" fraction={Math.min(1, dryStart.minutes / 60)} time={clock(dryStart.minutes * 60)} caption="Preview" />
        : breakUntil !== undefined ? <BreakDial until={breakUntil} minutes={breakLength} onEnd={() => endBreak("Break is over. Ready for the next block.")} />
        : <Dial state="idle" fraction={Math.min(1, dialMinutes / 60)} time={clock(dialMinutes * 60)} caption={!composing ? "Next block" : minutesPlanned !== null && until ? `Until ${timeOfDay(until.at)}` : preset?.title || "Ready"} set />}</div>
      {composing && <label class="intention">
        <span class="sr-only">What will you work on? (optional)</span>
        <input ref={intentionInput} value={title} placeholder="What will you work on? (optional)" readOnly={starting}
          onInput={e => retitle(e.currentTarget.value)}
          onCompositionStart={() => {
            if (draftWorkspace === workspace.current && draftWorkspace === mini.context?.workspace) composingIntentionAt.current = generation.current;
          }}
          onCompositionEnd={e => {
            if (draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
            composingIntentionAt.current = undefined;
            retitle(e.currentTarget.value);
          }}
          onKeyDown={e => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && composingIntentionAt.current !== generation.current) { e.preventDefault(); if (e.repeat) return; if (planning) addToPlan(); else start(); } }} />
      </label>}
      {composing && !tasksLab && !planning && state && !completed && (forHour || (firstTime && !checkingDigest)) && planned.settled && <FocusSuggestions key={draftWorkspace} title={title.trim()} disabled={starting} hidden={s => planned.has({ id: s.task?.id ?? "", title: s.title })}
        onPick={(s, place) => { if (s.task) taskLink.pick({ ...s.task, title: s.title }, place); intend({ title: s.title }); setAnnouncement(`${s.title} is the intention. Press Start when you are ready.`); }} />}
      {composing && from && <FromLine origin={from} beside={title} onProblem={setError} onRemove={() => { forget(); intentionInput.current?.focus(); }} />}
      {composing && presets.length > 0 && <Durations presets={presets} index={minutesPlanned === null ? index : -1} disabled={starting} onChoose={p => { presetChoiceRevision.current++; updateDraft({ chosen: p, once: undefined, until: undefined }); }}
        once={{ minutes: minutesPlanned === null ? once : undefined, onSet: n => { presetChoiceRevision.current++; updateDraft({ once: n, until: undefined }); }, onStart: () => card.current?.querySelector<HTMLElement>(".cta")?.focus() }} />}
      {planning
        ? composing && !plan.full && <button type="button" class={plan.canStart ? "sec-btn" : "btn primary cta"} onClick={addToPlan} disabled={starting}><Icon name="plus" size={14} />Add to plan</button>
        : <button type="button" class="btn primary cta" onClick={() => start()} disabled={starting || timerUnavailable}><Icon name="play" size={14} />{starting ? "Starting focus…" : minutesPlanned !== null && until ? `Focus until ${timeOfDay(until.at)}` : breath ? `Start another ${minutes}m` : `Start ${minutes}m focus`}</button>}
      {composing && once !== undefined && minutesPlanned === null && presetStatus === "loaded" && !presets.some(p => p.minutes === once) && <button type="button" class="sec-btn quiet keep-length" title="Offers this length with the others from now on" disabled={starting || savingPreset} onClick={() => keepLength(once)}><Icon name="plus" size={12} />Keep {once}m with the lengths</button>}
      <CancelledBlock key={`${draftWorkspace} ${state?.session?.startedAt}`} session={state?.session} disabled={controlling || starting || timerUnavailable} onBringBack={was => controlTimer("restore", { status: was })} />
      {/* One place speaks for the schedule: what was planned for now, with the next event in it, or that event alone. */}
      {now.event && planned.settled && <NextEventLine events={events} minutes={dialMinutes} soon={breakTime} disabled={starting || timerUnavailable} {...untilNext} />}
      {plannedLab && state && !planning && !planTaken && <PlannedCard key={`plan ${draftWorkspace}`} lab={planned} usual={preset?.minutes ?? 25} events={events} disabled={starting || timerUnavailable} timeOf={timeOfDay} onStart={startFor} {...(title.trim() ? untilNext : {})} />}
      {plan.ready && state && !planning && <BlockPlanStart lab={plan} disabled={starting} onOpen={() => { plan.open(); toIntention(); setAnnouncement("Planning a few blocks. Add each one with its length."); }} onUndo={toIntention} />}
      {planning && <>
        <BlockPlanList key={draftWorkspace} lab={plan} breakUntil={breakUntil} breakMin={BREAK_MIN} timeOf={timeOfDay} disabled={starting} canStart={!timerUnavailable} composing={composing} onAdd={() => { setAddingBlock(true); toIntention(); }} onCleared={toIntention}
          onStart={b => startFor(b, answer => plan.started(answer, b.id))} />
      </>}
      {stepOffered && state && planned.settled && (now.step || !nextStep.offer) && <NextStepCard key={draftWorkspace} lab={nextStep} disabled={starting}
        onUse={step => { intend({ title: step }); intentionInput.current?.focus(); setAnnouncement(`${step} is set for this block. ${planning ? "Press Add to plan to line it up." : "Press Start when you are ready."}`); }} />}
      {tasksLab && state && composing && planned.settled && <FocusTasks key={draftWorkspace} folded={now.tasks === "folded"} pickedId={taskLink.fromPick(title.trim())?.taskId} disabled={starting} hidden={t => t.id === taskLink.finished?.taskId || planned.has(t)} changed={tasksMoved}
        onPick={(task, place) => { taskLink.pick(task, place); intend({ title: task.title }); setAnnouncement(`${task.title} is set for this block. ${planning ? "Press Add to plan to line it up." : "Press Start when you are ready."}`); }} />}
      {goalAt === "under" && goalView}
      {composing && <details class="custom" open={customOpen} onToggle={e => setCustomOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary><Icon name="plus" size={12} />Add or remove a length</summary>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter in either field saves the length, as in any form */}
        <div class="custom-row" onKeyDown={e => { if (e.key === "Enter" && !e.repeat && !e.isComposing && e.keyCode !== 229 && e.target instanceof HTMLInputElement) { e.preventDefault(); void savePreset(); } }}>
          <label>Name (optional)<input ref={presetNameInput} value={presetTitle} readOnly={savingPreset}
            onInput={e => { setPresetError(""); updateDraft({ presetTitle: e.currentTarget.value }); }}
            onCompositionStart={() => {
              if (draftWorkspace === workspace.current && draftWorkspace === mini.context?.workspace) composingPresetAt.current = generation.current;
            }}
            onCompositionEnd={e => {
              if (draftWorkspace !== workspace.current || draftWorkspace !== mini.context?.workspace) return;
              composingPresetAt.current = undefined;
              updateDraft({ presetTitle: e.currentTarget.value });
            }}
            placeholder="e.g. Writing" /></label>
          <label class="mins">Minutes<input ref={presetMinutesInput} aria-invalid={!!presetError && !presetLengthOk(presetMinutes)} aria-describedby={presetError ? "preset-error" : undefined} type="number" min={BLOCK_MIN} max={BLOCK_MAX} value={presetMinutes} readOnly={savingPreset} onInput={e => { setPresetError(""); updateDraft({ presetMinutes: e.currentTarget.value }); }} /></label>
          <button type="button" class="sec-btn" disabled={savingPreset || presetStatus !== "loaded"} onClick={() => void savePreset()}>{slowSave ? "Saving preset…" : "Save"}</button>
        </div>
        {slowPresets && <p role="status">Checking focus presets…</p>}
        {problem === "presets" && (presetError
          ? <p id="preset-error" role="alert" class="custom-error">{presetError}</p>
          : <div>
            <p role="alert" class="custom-error">{presetStatus === "stale" ? "Saved presets changed." : "Could not load presets."}{draftClause}</p>
            <button type="button" class="sec-btn" onClick={() => refreshPresets.current()}>Try again</button>
          </div>)}
        {presets.length > 0 && <PresetList key={draftWorkspace} presets={presets} disabled={savingPreset || starting || presetStatus !== "loaded"} onSave={changePresets} />}
      </details>}
      {/* Last in the card, at rest and after a block: what can be started, the break and the block's task all come before it. */}
      {state && <SitesRow key={`${draftWorkspace} sites`} lab={sites} state="setup" disabled={starting} />}
    </section>}
    {inFocus && notes && <NowNotesView key={`now ${inFocus.at}`} now={active ? nowNotes : { ...nowNotes, list: [] }} whenOf={whenShort} onLost={() => (active ? card.current : card.current?.querySelector<HTMLElement>(".cta"))?.focus()} />}
    {state && promises && inFocus && <PromisesView key={`promises ${inFocus.at}`} promises={promises} active={active} title={titleToShare(state.session?.title ?? "", [...presets.map(p => p.title), ...(together?.rows.map(r => r.words) ?? [])])}
      onCarry={words => { intend({ title: words }); toIntention(); setAnnouncement(`${words} is the intention. ${planning ? "Press Add to plan to line it up." : "Press Start when you are ready."}`); }}
      onLost={() => (active ? card.current : card.current?.querySelector<HTMLElement>(".cta"))?.focus()} />}
    {inFocus && notes && <NotesForMe key={`notes ${inFocus.at}`} notes={notes} show={notesDue} place={inFocus.place} whenOf={whenShort} onNext={noteNext} onKeep={keepNote} onLost={() => card.current?.querySelector<HTMLElement>(".cta")?.focus()} />}
    {(parkLab || notes) && !active && state && draftWorkspace && <ParkedList key={draftWorkspace} parked={listed} {...(parkLab ? {} : { title: "Kept for later" })} workspace={draftWorkspace} project={mini.context?.project} shared={!!mini.context?.org} />}
    {inFocus && <InFocusView key={inFocus.at} me={teamHere?.self?.id} focus={inFocus} notes={notes} together={together} began={state?.session?.startedAt ? Date.parse(state.session.startedAt) : null} usual={minutes} lengths={presets.map(p => p.minutes)} active={active} canJoin={!!state && !active} onJoin={row => onceConfirmed(() => latest.current.joinIn(row))} onPlan={row => onceConfirmed(() => latest.current.startPlan(row))} free={{ kept: planning || breakUntil !== undefined ? NONE_KEPT : day.kept, events: day.events, last: state?.session?.startedAt && state.session.endsAt ? { began: Date.parse(state.session.startedAt), ends: Date.parse(state.session.endsAt) } : undefined }} onKept={offer => onceConfirmed(() => latest.current.startKept(offer))} onLost={() => card.current?.querySelector<HTMLElement>(".cta")?.focus()} />}
    {hasStats && <p class="stats" data-mini-region="stats" data-mini-region-label="Stats">
      {today > 0 && <span class="stat"><b><RollingNumber value={today} /></b> {today === 1 ? "block" : "blocks"} completed today</span>}
      {today > 0 && dayStats.minutesToday > 0 && <span class="stat"><b>{minutesShort(dayStats.minutesToday)}</b> focused</span>}
      {dayStats.streak > 1 && <span class="stat streak"><b>{dayStats.streak}</b> days in a row</span>}
      {dayStats.streak > 1 && dayStats.minutesWeek > dayStats.minutesToday && !showWeek && !goalWeekShown && <span class="stat"><b>{minutesShort(dayStats.minutesWeek)}</b> in the last 7 days</span>}
    </p>}
    {goalAt === "below" && goalView}
    {/* When you focus best (labs) draws the days itself, so only one chart shows. */}
    {showWeek && <WeekBars days={week} say={minutesShort} />}
    {hasRecent && <section class="recent" aria-labelledby="recent-h" data-mini-region="recent" data-mini-region-label="Recent focus">
      <h2 id="recent-h">Recent focus</h2>
      {problem === "history" && <div>
        <p role="alert" class="error">{recent.length ? "Last confirmed history shown. " : ""}Could not load recent focus: {digestError}</p>
        <button type="button" class="sec-btn" disabled={checkingDigest} onClick={() => refreshDigests.current()}>
          {checkingDigest ? "Checking…" : "Try again"}
        </button>
      </div>}
      {!active && <FixedLine fix={fixEnd} say={minutesShort} at="list" />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      {recent.length > 0 && <ul ref={blocks} role="list" aria-labelledby="recent-h">
        {recent.map(d => <li key={d.id} data-flip-key={d.id}>
          <span class="recent-b"><strong>{d.title || "Focus block"}</strong><span class="recent-m">{d.focusedMin ? minutesShort(d.focusedMin) : "Under a minute"}{d.category ? ` · ${d.category}` : ""} · <time dateTime={d.completedAt} title={new Date(d.completedAt).toLocaleString()}>{whenShort(d.completedAt)}</time></span>{/* Said over the list while it is the block that just ended. */}{!(completed && d.id === state.session?.startedAt) && <RecentFrom from={d.from} onProblem={setError} />}
            {pausesOf(d.id)}</span>
          {!active && <FixEndButton d={d} open={fixing === d.id} onOpen={() => setFixing(fixing === d.id ? "" : d.id)} />}
          {!active && d.title && <Chip size="sm" icon="play" class="again" disabled={starting} label={`Set up ${d.title} again`} onClick={() => setUpAgain(d)}>Again</Chip>}
          {!active && fixing === d.id && <FixEndForm d={d} list={recent} fix={fixEnd} say={minutesShort} timeOf={timeOfDay} onClose={() => { setFixing(""); requestAnimationFrame(() => (blocks.current?.querySelector<HTMLElement>(`[data-flip-key="${d.id}"] .mini-ib`) ?? document.querySelector<HTMLElement>(".recent .fixed-end button"))?.focus()); }} />}</li>)}
      </ul>}
      {recent.length > 0 && <TimeByTask {...(awayLab ? { pauses: away.list } : {})} workspace={draftWorkspace} changed={blocksRead} say={minutesShort} />}
    </section>}
    {hoursLab && !active && state && draftWorkspace && <BestHours key={draftWorkspace} workspace={draftWorkspace} changed={blocksRead} ready={!checkingDigest} say={minutesShort} />}
    {dryRun && <BarDryRunView run={dryRun} timeOf={timeOfDay} />}
  </main>;
}
