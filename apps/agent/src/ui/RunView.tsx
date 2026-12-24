import { RunAnnouncer } from "./RunAnnouncer";
import { usdWords } from "../core/backup-model";
import { costLabel } from "../core/pricing";
import { runModeWords } from "../core/chat-mode";
// A4 · Run inspector (AGT-08): big step count with where the steps reached, step list, trace on a shared time axis, what
// it can touch, and the receipt (Reversible or not, a short table, then the Activity rows).
import type { ActivityEvent } from "@mini/types";
import { isMiniError } from "@mini/sdk";
import { Banner, Button, Empty, EmptyPanel, ErrorNote, IconSwapButton, LinkButton, Pill, RollingNumber, Skeleton, StepsBar, Tile, textPx } from "@mini/kit";
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { accessFor } from "../core/access";
import { whoTried } from "../core/guard";
import type { ActionInfo, Run, RunAttempt, RunSkill, SkillInfo, Step } from "../core/types";
import { runSkillStatus, sortedRunSkills, type RunSkillStatus } from "../core/skillUse";
import { sourceLabel } from "../core/skills";
import { stepTitleWords } from "../core/virtual-names";
import { reviewRequest } from "./askBridge";
import { BotFace, BotFaceOf } from "./BotFace";
import { runStartedBy, type RunStarterContext } from "./bot";
import { runCameFrom } from "./bots/startedWork";
import { HaltedCard } from "./HaltedCard";
import type { Controller, SavedRecipe } from "./controller";
import { copyText, replyText } from "./copy";
import { ChangeSetCard } from "./ChangeSetCard";
import { AgentSaid, Noticed } from "./Noticed";
import { AppsUsedList } from "./AppsUsed";
import { saveRunMessage } from "./composerAdd";
import { PlanCard } from "./PlanCard";
import { ReviewCard } from "./PlanReviewCards";
import { PlaybookRunPanel } from "./Playbooks";
import { ERROR_CLASS_WORDS } from "./runHealth";
import { marksFor } from "./trustMark";
import { reachLine, receiptRows, runReach, runReversibility, sideEffectWords } from "./runReach";
import { isLiveRun } from "./run/RunClock";
import { runEnd } from "./run/summary";
import { InterruptedRunActions, RunClock, StatusPill, StepList, TodoList, dur, kTokens, openView, toast, useCtl } from "./parts";
import { preciseDur, toastError } from "./common";
import { ReplayTraceActions, useTraceReplay } from "./ReplayStepEntry";
import { NumbersMasked, shownMasked, stepTitleMasked } from "./numbersShown";
import { RunHistory, RunRecordActions, stepShown } from "./RunHistory";
import { CustomsCarrying } from "./CustomsCarrying";
import { TimeSplitStrip, useTimeSplit } from "./TimeSplit";
import { CostWaterfall, useCostSplit } from "./CostSplit";
import { AwayRecapCard, useAwayRecap } from "./AwayRecap";
import { PlanTodoList, usePlanActual } from "./PlanActual";
import { lazyModule } from "./lazy";

const LazyDiagnose = lazyModule(() => import("./Diagnose").then((m) => m.DiagnoseSheet));
const LazyBotStudioModal = lazyModule(() => import("./BotStudio").then((m) => m.BotStudioModal));

function fmtTime(ms: number) {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function recordedTraceEnd({ startedAt, endedAt }: Step): number | undefined {
  return endedAt !== undefined && Number.isFinite(endedAt) && Number.isFinite(startedAt) && endedAt >= startedAt ? endedAt : undefined;
}

/** A person reads the action's own title; the raw id (`agent.conversations.search.v1`) is only a fallback for an action the app no longer lists. */
export function actionName(a: { id: string; title?: string }): string {
  const t = (a.title ?? "").trim();
  return t && t !== a.id ? t : a.id.replace(/\.v\d+$/, "");
}
/** What to call an action the catalog no longer holds (its app is gone): the step's own title, with any number in it masked. */
function recordedName(step: Step | undefined): string | undefined {
  return (step && stepTitleMasked(step).split(" · ")[0]) || undefined;
}
export function traceActionName(c: Pick<Controller, "state">, id: string): string {
  const a = c.state.actions.find((x) => x.id === id);
  return a ? actionName(a) : id.replace(/\.v\d+$/, "");
}
/** A step as the trace names it: its action's own name, else the step's title. An id or a tool's name is never its label. */
function traceStepName(c: Pick<Controller, "state">, step: Step): string {
  const known = step.action && c.state.actions.some((a) => a.id === step.action);
  return known ? traceActionName(c, step.action ?? "") : recordedName({ ...step, title: stepTitleWords(step) }) || traceActionName(c, step.action ?? "");
}
function Trace({ c, run }: { c: Controller; run: Run }) {
  // Replay (labs): a tool step's row opens to "See the world here" and "Rewind to here", like a step of the run view.
  const replay = useTraceReplay(c, run);
  const [opened, setOpened] = useState<string | undefined>(undefined);
  const t0 = run.startedAt;
  const live = isLiveRun(run);
  // A saved trace's shared axis stops at the last recorded observation, not the clock at reopening.
  const end = live
    ? run.endedAt ?? Math.max(Date.now(), ...run.steps.map((s) => s.endedAt ?? s.startedAt))
    : run.steps.reduce((latest, step) => {
        const at = recordedTraceEnd(step) ?? step.startedAt;
        return Number.isFinite(at) ? Math.max(latest, at) : latest;
      }, run.endedAt !== undefined && Number.isFinite(run.endedAt) ? Math.max(t0, run.endedAt) : t0);
  const span = Math.max(1, end - t0);
  const rows = run.steps.filter((s) => s.kind === "tool" || (s.endedAt ?? 0) - s.startedAt > 0 || s.status === "running");
  if (!rows.length) return <EmptyPanel size="inline" icon={null} title="Nothing to trace yet." />;
  // A real table for assistive tech: each row wraps its cells (`display: contents` keeps the shared grid), and what the
  // bar shows (when, how long, how many tokens) is also there as text.
  return (
    <div class="trace" role="table" aria-label="Trace" style={{ gridTemplateColumns: "fit-content(180px) minmax(60px, 1fr) fit-content(45%)" }}>
      <div role="row" class="visually-hidden">
        <span role="columnheader">Step</span>
        <span role="columnheader">When</span>
        <span role="columnheader">Duration and tokens</span>
      </div>
      {rows.map((s) => {
        const left = ((s.startedAt - t0) / span) * 100;
        const stepEnd = live ? s.endedAt ?? end : recordedTraceEnd(s);
        const elapsed = stepEnd === undefined ? undefined : stepEnd - s.startedAt;
        const w = elapsed === undefined ? undefined : (elapsed / span) * 100;
        const label = s.kind === "model" ? ["Model", shownMasked(s.summary)].filter(Boolean).join(" · ") : `${traceStepName(c, s)}${s.status === "waiting" ? " (waiting)" : ""}`;
        const cls = s.kind === "model" ? "model" : s.status === "waiting" ? "waiting" : s.status === "denied" || s.status === "error" ? s.status : "";
        const took = elapsed === undefined ? "Duration unavailable" : preciseDur(elapsed);
        const tokens = s.tokens ? `${kTokens(s.tokens.inputTokens)} in${s.tokens.cachedInputTokens ? ` (${kTokens(s.tokens.cachedInputTokens)} cached)` : ""} / ${kTokens(s.tokens.outputTokens)} out` : "";
        const at = s.kind === "model" ? undefined : replay?.(s.id);
        const open = !!at && opened === s.id;
        const title = stepTitleMasked(s);
        const named = <>{label}{title && title !== label && <span class="visually-hidden"> ({title})</span>}</>;
        return (
          <Fragment key={s.id}>
          <div role="row" style={{ display: "contents" }}>
            <span class="lab" role="cell">{at
              ? <button type="button" class="trace-step" aria-expanded={open} aria-controls={open ? `trace-replay-${s.id}` : undefined} title="Open this step in Replay"
                  onClick={() => setOpened(open ? undefined : s.id)}
                  style={{ display: "block", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: 0, border: 0, background: "transparent", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer", textDecoration: "underline dotted" }}>{named}</button>
              : named}</span>
            <span class="lane" role="cell">
              {w !== undefined && <span class={`bar ${cls}`} aria-hidden="true" style={{ left: `${Math.min(99, left)}%`, width: `${Math.max(0.6, Math.min(100 - left, w))}%` }} />}
              <span class="visually-hidden">starts {preciseDur(Math.max(0, s.startedAt - t0))} in{s.status === "error" ? ", failed" : s.status === "denied" ? ", not allowed" : ""}</span>
            </span>
            <span class="num muted" role="cell" style={{ textAlign: "right", fontSize: "var(--fs-meta)" }}>{[took, tokens].filter(Boolean).join(" · ")}</span>
          </div>
          {open && at && (
            <div role="row" id={`trace-replay-${s.id}`} style={{ gridColumn: "1 / -1" }}>
              <div role="cell"><ReplayTraceActions c={c} run={run} at={at} stepId={s.id} /></div>
            </div>
          )}
          </Fragment>
        );
      })}
    </div>
  );
}

/** Each try of the run: its model, how long it took, why it ended, and whether it compacted or fell back. */
function Attempts({ attempts, live }: { attempts: RunAttempt[]; live: boolean }) {
  return (
    <section class="run-attempts" aria-label="Attempts" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <span class="cap">Attempts · {attempts.length}</span>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        {attempts.map((a) => (
          <li key={a.attempt} style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: "var(--fs-sm)" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" }}>
              <b class="num" style={{ fontWeight: "var(--fw-semibold)" }}>Attempt {a.attempt}</b>
              <span class="muted num">{[a.model, a.endedAt ? dur(a.endedAt - a.startedAt) : live ? "going" : "No end recorded"].filter(Boolean).join(" · ")}</span>
              {a.fallback && <Pill kind="warn">Backup model</Pill>}
              {a.asked && <Pill kind="neutral">You chose it</Pill>}
              {a.reread && <span class="muted">{`Read the chat again${usdWords(a.reread.usd) ? `, ${usdWords(a.reread.usd)}` : ""}`}</span>}
              {a.compacted && <Pill kind="neutral">Compacted first</Pill>}
              {a.errorClass ? <Pill kind="danger">{ERROR_CLASS_WORDS[a.errorClass] ?? "Error"}</Pill> : a.endedAt && !a.error ? <Pill kind="ok">OK</Pill> : null}
            </div>
            {a.error && <div style={{ color: "var(--danger-ink)", overflowWrap: "anywhere" }}>{a.error}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Save as recipe": saved to Recipes (with a way to open it there), kept by the Agent, or waiting for an OK. */
function SaveRecipe({ c, run, live }: { c: Controller; run: Run; live: boolean }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedRecipe | null>(null);
  const [error, setError] = useState("");
  const active = useRef(false);
  const pending = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const save = async () => {
    if (pending.current || !active.current || live || !run.prompt) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await c.saveRecipe(run);
      if (!active.current) return;
      setSaved(r);
      if (r.where === "unconfirmed") toastError(c, saveRunMessage(r));
      else toast(c, saveRunMessage(r));
    } catch (e) {
      if (active.current) setError(`Could not save the recipe: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <>
      {saved && (
        <div role={saved.where === "unconfirmed" ? "alert" : "status"} class="saved-recipe">
          <span>{saved.where === "unconfirmed" ? saveRunMessage(saved) : saved.where === "recipes" ? "Saved to Recipes" : saved.where === "pending" ? "Waiting for your OK in Requests." : `Saved “${saved.title}” as a recipe.`}</span>
          {saved.where === "unconfirmed" && (
            <Button size="sm" icon="wand" onClick={() => openView(c, { app: "dev.mini.recipes", view: "main" })}>Open Recipes</Button>
          )}
          {saved.where === "recipes" && saved.recipeId && (
            <Button size="sm" icon="wand" onClick={() => openView(c, { app: "dev.mini.recipes", view: "main", params: { recipeId: saved.recipeId } })}>Open in Recipes</Button>
          )}
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{error}</div>}
      <Button icon="wand" disabled={live || !run.prompt || busy} onClick={() => void save()}>{busy ? "Saving…" : saved?.where === "recipes" ? "Save again" : "Save as recipe"}</Button>
    </>
  );
}

const USE_LABEL: Record<RunSkill["uses"][number], string> = { invoked: "invoked", read: "read", listed: "available" };
const STATUS_PILL: Partial<Record<RunSkillStatus, { kind: "warn" | "danger" | "neutral"; label: string }>> = {
  superseded: { kind: "warn", label: "Superseded" },
  retracted: { kind: "danger", label: "Retracted" },
  unknown: { kind: "neutral", label: "Can't check" },
};

/**
 * The skills that governed the run. Keep the original version and compare it only against a readable saved list
 * for the original workspace/project; this is not a fresh Portal check or a Resume decision.
 */
function RunSkills({ c, run }: { c: Controller; run: Run }) {
  const list = sortedRunSkills(run.skills);
  const workspace = run.skillsContext?.workspace;
  const project = run.skillsContext?.project;
  const canCheck = !!workspace && list.some((sk) => sk.version !== undefined);
  const active = c.mini.context;
  const scope = JSON.stringify([run.id, workspace, project, active?.account, active?.org, active?.workspace, active?.project]);
  const [stored, setStored] = useState<{ scope: string; controller: Controller; list: SkillInfo[] | undefined; retrying?: boolean }>();
  const retryRead = useRef<() => void>(() => {});
  const result = stored?.scope === scope && stored.controller === c ? stored : undefined;
  const current = !canCheck ? undefined : result ? result.list : null;
  useEffect(() => {
    if (!workspace || !canCheck) return;
    let alive = true, reading = false, failed = false;
    const load = async () => {
      reading = true;
      const saved = await c.readSavedRunSkills({ workspace, project });
      reading = false;
      if (!alive) return;
      failed = saved === undefined;
      setStored({ scope, controller: c, list: saved });
    };
    const retry = () => {
      if (!alive || reading || !failed) return;
      setStored({ scope, controller: c, list: undefined, retrying: true });
      void load();
    };
    retryRead.current = retry;
    setStored(undefined);
    void load();
    return () => {
      alive = false;
      if (retryRead.current === retry) retryRead.current = () => {};
    };
  }, [c, scope, workspace, project, canCheck]);
  return (
    <>
      {/* A skill the run was only offered was not used: say which of the two this list is. */}
      <div class="cap">{list.some((sk) => sk.uses.some((u) => u !== "listed")) ? "Skills" : "Skills it could use"}</div>
      {canCheck && current === undefined && <div>
        <span class="muted" role="status">{result?.retrying ? "Checking saved skill versions…" : "Could not read the saved skill list. The recorded versions are unchanged."}</span>{" "}
        <Button size="sm" busy={result?.retrying} onClick={() => retryRead.current()}>Retry skill versions</Button>
      </div>}
      <ul aria-label="Skills used" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        {list.map((sk) => {
          const status = current === null ? undefined : runSkillStatus(sk, current);
          const pill = status ? STATUS_PILL[status] : undefined;
          return (
            <li class="touch" data-skill={sk.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div class="nm">/{sk.name}{sk.version !== undefined ? <span class="muted num"> v{sk.version}</span> : null}</div>
                <div class="s">{[sourceLabel(sk.source, sk.scope), sk.uses.map((u) => USE_LABEL[u]).join(", ")].join(" · ")}</div>
              </div>
              {pill && <Pill kind={pill.kind}>{pill.label}</Pill>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function RunReplyCopy({ reply, interrupted, current }: { reply: string; interrupted: boolean; current: () => boolean }) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const label = interrupted ? "Copy saved reply" : "Copy reply";
  return <IconSwapButton icon="copy" activeIcon="check" label={label} activeLabel="Copied" size={14}
    onClick={() => copyText(reply, () => mounted.current && current())}>{label}</IconSwapButton>;
}

const TECH_KEY = "agent.run.technical";
/** Whether the technical part is open, as the person left it on this device. */
function useTechnical(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(TECH_KEY) === "1"; } catch { return false; } });
  return [open, (next) => { setOpen(next); try { if (next) localStorage.setItem(TECH_KEY, "1"); else localStorage.removeItem(TECH_KEY); } catch { /* for this page only */ } }];
}

/**
 * Round two hundred and thirty: the run inspector shows every step's title, line, input, output and diff, the trace's names
 * and the run's activity lines with a card or routing number masked (`NumbersMasked`); the run and its steps are unchanged.
 */
export function RunView(props: { c: Controller; runId?: string }) {
  return <NumbersMasked.Provider value={true}><RunDetails key={props.runId} {...props} /></NumbersMasked.Provider>;
}

function runActivityScope(c: Controller, runId?: string): string {
  const view = c.mini.context;
  return JSON.stringify([runId, view?.account, view?.org, view?.workspace, view?.project]);
}

function RunDetails({ c, runId }: Parameters<typeof RunView>[0]) {
  const s = useCtl(c);
  const timeSplit = useTimeSplit(c);
  const planOn = usePlanActual(c);
  const costSplitShown = useCostSplit(c);
  const awayOn = useAwayRecap(c);
  const [technical, setTechnical] = useTechnical();
  const [run, setRun] = useState<Run | null | undefined>(undefined);
  const [readIssue, setReadIssue] = useState<"failed" | "retrying">();
  const readFailed = readIssue !== undefined;
  const retryRead = useRef<() => void>(() => {});
  const retryRegion = useRef<HTMLDivElement>(null);
  const recoveredHeading = useRef<HTMLElement>(null);
  const moveRetryFocus = useRef<HTMLDivElement>();
  useLayoutEffect(() => {
    const from = moveRetryFocus.current;
    moveRetryFocus.current = undefined;
    const active = from?.ownerDocument.activeElement;
    if (from && (active === from || (!from.isConnected && active === from.ownerDocument.body))) {
      recoveredHeading.current?.focus({ preventScroll: true });
    }
  }, [readIssue, run]);
  // What was loaded is kept with the run (or chat) it was loaded for, so one run's page never shows another's.
  const activityScope = runActivityScope(c, runId);
  const opening = useRef({ controller: c, scope: activityScope, retired: false });
  const [openingRetired, setOpeningRetired] = useState(false);
  useLayoutEffect(() => {
    if (!runId) return;
    const opened = opening.current;
    const retire = () => {
      if (!opened.retired && (opened.controller !== c || runActivityScope(c, runId) !== opened.scope)) {
        opened.retired = true;
        setOpeningRetired(true);
      }
    };
    retire();
    return c.mini.on?.("context", retire);
  }, [c, runId, activityScope]);
  const [stopStatus, setStopStatus] = useState<"requesting" | "requested" | "unconfirmed">();
  const liveControls = !readFailed && !!run && run.id === runId && (run.status === "running" || run.status === "waiting");
  const liveView = useRef<{ stopPending: boolean }>();
  useLayoutEffect(() => {
    liveView.current = liveControls ? { stopPending: false } : undefined;
    setStopStatus(undefined);
    return () => { liveView.current = undefined; };
  }, [c, activityScope, liveControls]);
  const [activity, setActivity] = useState<{ scope: string; controller: Controller; events: ActivityEvent[]; failed: boolean; retrying?: boolean; checked?: boolean }>();
  const retryActivity = useRef<(from?: HTMLButtonElement) => void>(() => {});
  const activityRegion = useRef<HTMLDivElement>(null);
  const activityFocus = useRef<{ from: HTMLButtonElement; value: NonNullable<typeof activity> }>();
  const triggerOrigin = useRef({ scope: activityScope, controller: c });
  const [triggers, setTriggers] = useState<{
    of: string; source: string; scope: string; controller: Controller;
    list?: RunStarterContext["triggers"]; retry?: (event: MouseEvent) => void; retrying?: boolean;
  }>();
  const triggerLabel = useRef<HTMLSpanElement>(null);
  const triggerFocus = useRef<{ from: HTMLButtonElement; value: NonNullable<typeof triggers> }>();

  useEffect(() => {
    if (!runId) return;
    let alive = true, reading = false, failed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A pane the shell has parked keeps a visible document, so the shell's word decides too. Only the onActive
    // subscription below sets `shown`: it must not wait for the controller to hear the same change first.
    let shown = c.isViewVisible();
    const hidden = () => !shown;
    const load = async () => {
      if (!alive || reading) return;
      reading = true;
      clearTimeout(timer);
      timer = undefined;
      let r: Run | null | undefined;
      const before = c.state.runs[runId];
      try {
        const own = Object.values(c.state.sessions).some((session) => session.running && session.runId === runId);
        r = (own ? before : undefined) ?? (await c.store.getRun(runId));
      } catch {
        if (alive) { failed = true; setReadIssue("failed"); }
        return;
      } finally { reading = false; }
      if (!alive) return;
      // A decision can update the open run without changing its status while this saved record is being read.
      const newer = c.state.runs[runId];
      if (newer?.id === runId && newer !== before && runActivityScope(c, runId) === activityScope) r = newer;
      const region = retryRegion.current;
      if (failed && region && region.ownerDocument.activeElement === region && (!r || r.id === runId)) {
        moveRetryFocus.current = region;
      }
      failed = false;
      setReadIssue(undefined);
      setRun(r ?? null);
      if (r) {
        try {
          // The shell already shows the app's name beside this: the band reads "Run" and the run's own title, no "Agent ·".
          c.mini.ui.setTitle("Run", r.title);
        } catch {
          // outside the shell
        }
      }
      // A finished run does not change: no timer at all. A live one is followed every second while the view can be seen.
      const live = r && (r.status === "running" || r.status === "waiting");
      if (live && !hidden()) timer = setTimeout(load, 1000);
    };
    const retry = () => {
      if (!failed || reading) return;
      setReadIssue("retrying");
      void load();
    };
    retryRead.current = retry;
    void load();
    const back = () => { if (alive && !failed && !hidden() && !timer) void load(); };
    // Parked or hidden: drop the 1 s timer. Shown again: one catch-up read, which re-arms it while the run is live.
    const onActive = (active: boolean) => {
      shown = active;
      if (active) back();
      else { clearTimeout(timer); timer = undefined; }
    };
    // Test fakes of the SDK may lack onActive: the controller's view, re-read on `visibilitychange`, stands in.
    const offActive = typeof c.mini.onActive === "function" ? c.mini.onActive(onActive) : (() => {
      const vis = () => onActive(c.isViewVisible());
      document.addEventListener("visibilitychange", vis);
      return () => document.removeEventListener("visibilitychange", vis);
    })();
    window.addEventListener("focus", back);
    return () => {
      alive = false;
      if (retryRead.current === retry) retryRead.current = () => {};
      clearTimeout(timer);
      offActive();
      window.removeEventListener("focus", back);
    };
  }, [c, runId, runId ? s.runs[runId]?.status : undefined]);

  // An action taken in this window (a change set applied or reverted) lands on the controller's copy of the run; show it
  // here too, since a finished run is not polled.
  const kept = runId ? s.runs[runId] : undefined;
  useEffect(() => {
    if (kept) setRun(kept);
  }, [kept]);

  useEffect(() => {
    if (!runId || run?.id !== runId) return;
    let alive = true, reading = false, failed = false;
    const active = () => alive && runActivityScope(c, runId) === activityScope;
    const load = async (from?: HTMLButtonElement) => {
      if (!active() || reading) return;
      const ownedFocus = from?.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from;
      reading = true;
      try {
        const events = await c.mini.activity.list({ actor: `agent:${runId}`, limit: 100 });
        if (!active()) return;
        failed = false;
        const value = { scope: activityScope, controller: c, failed, checked: !!from, events: events.filter(e => !e.task || e.task === runId) };
        if (ownedFocus && from && from.ownerDocument.activeElement === from) activityFocus.current = { from, value };
        setActivity(value);
      } catch (e) {
        if (!active()) return;
        failed = true;
        // Only a transport failure can keep prior evidence; access refusals and unknown failures still clear it.
        const keep = isMiniError(e) && (e.code === "network_error" || e.code === "timeout");
        setActivity((prev) => ({
          scope: activityScope, controller: c, failed: true,
          events: keep && prev?.scope === activityScope && prev.controller === c ? prev.events : [],
        }));
      } finally { reading = false; }
    };
    const retry = (from?: HTMLButtonElement) => {
      if (!active() || reading || !failed) return;
      setActivity((prev) => prev?.scope === activityScope && prev.controller === c && prev.failed
        ? { ...prev, retrying: true }
        : prev);
      void load(from);
    };
    retryActivity.current = retry;
    void load();
    return () => {
      alive = false;
      if (retryActivity.current === retry) retryActivity.current = () => {};
    };
  }, [c, runId, run?.id, run?.status, run?.steps.length, activityScope]);
  const shownActivity = activity?.scope === activityScope && activity.controller === c ? activity : undefined;
  const events = shownActivity?.events ?? [];
  useLayoutEffect(() => {
    const focus = activityFocus.current;
    activityFocus.current = undefined;
    const target = activityRegion.current;
    if (!focus || !target?.isConnected || shownActivity !== focus.value || runActivityScope(c, runId) !== activityScope) return;
    const { ownerDocument: doc } = focus.from;
    if (doc.hasFocus() && target.ownerDocument === doc &&
        (doc.activeElement === focus.from || (!focus.from.isConnected && doc.activeElement === doc.body))) {
      target.focus({ preventScroll: true });
    }
  }, [shownActivity, c, runId, activityScope]);

  // Read the named trigger only within the run pane's original scope; reopening a run makes a fresh lookup.
  const triggerSource = !readFailed && run?.id === runId && run?.triggerSource?.startsWith("trigger:") ? run.triggerSource : undefined;
  const triggersOf = triggerSource ? run?.conversationId : undefined;
  useEffect(() => {
    if (!triggersOf || !triggerSource || triggerOrigin.current.scope !== activityScope || triggerOrigin.current.controller !== c) return;
    const target = { of: triggersOf, source: triggerSource, scope: activityScope, controller: c };
    let alive = true, failed = false;
    const current = () => alive && runActivityScope(c, runId) === target.scope;
    const load = async (from?: HTMLButtonElement) => {
      if (!current()) return;
      failed = false;
      setTriggers(from ? { ...target, retry, retrying: true } : undefined);
      const unavailable = () => {
        failed = true;
        setTriggers({ ...target, retry });
      };
      try {
        const conv = await c.store.getConversation(target.of);
        if (!current()) return;
        // A missing or different bot record does not establish that this bot removed the trigger.
        if (conv?.id !== target.of) { unavailable(); return; }
        const value = { ...target, list: conv.botTriggers };
        if (from && from.ownerDocument.activeElement === from) triggerFocus.current = { from, value };
        setTriggers(value);
      } catch {
        if (current()) unavailable();
      }
    };
    const retry = (event: MouseEvent) => {
      if (failed && event.currentTarget instanceof HTMLButtonElement) void load(event.currentTarget);
    };
    void load();
    return () => { alive = false; };
  }, [c, runId, triggersOf, triggerSource, activityScope]);
  const visibleTrigger = triggers?.scope === activityScope && triggers.controller === c &&
    triggers.of === triggersOf && triggers.source === triggerSource ? triggers : undefined;
  useLayoutEffect(() => {
    const focus = triggerFocus.current;
    triggerFocus.current = undefined;
    if (!focus || !triggerLabel.current || visibleTrigger !== focus.value) return;
    const active = focus.from.ownerDocument.activeElement;
    if (active === focus.from || (!focus.from.isConnected && active === focus.from.ownerDocument.body)) {
      triggerLabel.current.focus({ preventScroll: true });
    }
  }, [visibleTrigger]);

  if (!runId) return <Empty icon="list" title="No run selected" sub="Open a run from a chat to inspect it." />;
  if (readFailed) return <div ref={retryRegion} tabIndex={-1} role="region" aria-label="Saved run details" style={{ padding: "var(--sp-6)" }}>
    {readIssue === "retrying" ? <p class="muted" role="status">Checking saved run details…</p>
      : <ErrorNote error="Could not read this run. Checking again will not restart it." />}
    <Button size="sm" disabled={readIssue === "retrying"} busy={readIssue === "retrying"} onClick={event => {
      if (readIssue !== "failed") return;
      const region = retryRegion.current;
      if (region && event.currentTarget === region.ownerDocument.activeElement) region.focus({ preventScroll: true });
      retryRead.current();
    }}>Retry run details</Button>
  </div>;
  if (run === undefined || (run && run.id !== runId)) return <div style={{ padding: "var(--sp-6)", display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}><Skeleton width="50%" height={18} /><Skeleton /><Skeleton width="70%" /></div>;
  if (run === null) return <div ref={node => { recoveredHeading.current = node; }} tabIndex={-1} role="region" aria-label="This run is gone">
    <Empty icon="list" title="This run is gone" sub="It may have been deleted with its chat." />
  </div>;
  // Whose run this is (when its chat is a bot this view lists) and who started it, in words.
  const bot = s.convs.find((x) => x.id === run.conversationId && x.bot);
  const startedBy = runStartedBy(run, { triggers: visibleTrigger?.list, convs: s.convs });
  // A piece of another run's work leads back to what began it, and its chat is the one that work belongs to (a
  // sub-task's own conversation is never saved).
  const from = runCameFrom(run, s.convs);
  const chatId = run.parentRunId ? run.rootConversationId ?? run.conversationId : run.conversationId;
  const goBack = () => {
    if (from?.botId) openView(c, { view: "main", slot: "full-page", params: { conversationId: from.botId } });
    else if (from?.runId) openView(c, { view: "run", params: { runId: from.runId }, slot: "pane" });
  };

  const tools = run.steps.filter((x) => x.kind === "tool");
  // The steps that ran under a line in the Trust ledger, from the activity rows this page already reads (ui/trustMark.ts).
  const marks = marksFor(tools, events);
  const done = tools.filter((x) => x.status === "ok" || x.status === "denied" || x.status === "error").length;
  const current = tools.findIndex((x) => x.status === "running" || x.status === "waiting");
  const live = run.status === "running" || run.status === "waiting";
  const currentScope = () => runActivityScope(c, run.id) === activityScope;
  const inOpening = () => {
    const opened = opening.current;
    return !openingRetired && !opened.retired && opened.controller === c && runActivityScope(c, run.id) === opened.scope;
  };
  const mayRecover = () => {
    if (!inOpening() || !c.mini.context?.workspace) return false;
    const latest = c.state.runs[run.id];
    return !latest || (latest.id === run.id && latest.status === "interrupted" && latest.conversationId === run.conversationId &&
      latest.resume?.ownerId === run.resume?.ownerId && latest.resume?.generation === run.resume?.generation);
  };
  const mayControl = () => {
    const latest = c.state.runs[run.id];
    return liveView.current && !liveView.current.stopPending && currentScope() &&
      (!latest || latest.status === "running" || latest.status === "waiting");
  };
  const requestStop = async () => {
    const view = liveView.current;
    if (!view || !mayControl()) return;
    view.stopPending = true;
    setStopStatus("requesting");
    let result: "requested" | "unconfirmed";
    try {
      await c.requestStop(run.id);
      result = "requested";
    } catch {
      result = "unconfirmed";
    } finally {
      view.stopPending = false;
    }
    if (liveView.current === view && currentScope()) setStopStatus(result);
  };
  const requestingStop = stopStatus === "requesting";
  const pausing = live && !run.paused && c.state.tasks.pausing.includes(run.id);
  const interrupted = run.status === "interrupted";
  // An interrupted run's recorded end can be its last heartbeat, not a completed duration.
  const recordedAt = interrupted ? runEnd(run) : run.endedAt;
  const known = recordedAt !== undefined && Number.isFinite(recordedAt) && recordedAt >= run.startedAt;
  const finishedAt = !live && !interrupted && known ? recordedAt : undefined;
  const lastRecorded = interrupted && known && recordedAt > run.startedAt ? fmtTime(recordedAt) : undefined;
  const elapsed = live ? dur((run.endedAt ?? Date.now()) - run.startedAt) : finishedAt === undefined ? "" : dur(finishedAt - run.startedAt);
  const used = [...new Set(tools.map((x) => x.action).filter(Boolean) as string[])];
  const infos: Pick<ActionInfo, "id" | "sideEffect" | "appName" | "title">[] = used.map((id) => s.actions.find((a) => a.id === id) ?? { id, sideEffect: tools.some((x) => x.action === id && x.risk !== "read") ? "local" : "none", appName: "", title: recordedName(tools.find((x) => x.action === id)) ?? id });
  const reply = live ? "" : replyText(run);
  // The saved reply may still be painted after a context event or a newer observation of the same run.
  const mayCopy = () => {
    if (!inOpening()) return false;
    const latest = c.state.runs[run.id];
    return !latest || latest === run || (latest.id === run.id && latest.conversationId === run.conversationId &&
      latest.status !== "running" && latest.status !== "waiting" && replyText(latest) === reply);
  };
  // Where the steps reached (ui/runReach.ts), and whether that can be undone.
  const reach = runReach(run.steps, s.actions);
  const reversible = runReversibility(run, reach);
  const receipt = receiptRows({ started: fmtTime(run.startedAt),
    finished: finishedAt === undefined ? undefined : fmtTime(finishedAt), lastRecorded,
    cost: costLabel(run.cost, run.costBudgetUsd), t: reach, checkpoint: !!run.checkpointId, grants: run.grantsUsed.length });

  return (
    <div class="run"><div class="run-body" data-tech={technical && !run.cleared ? "" : undefined}>
      <div class="run-main" data-mini-region="run" data-mini-region-label="Run details">
        <RunAnnouncer s={s} conv={undefined} run={run} name={bot?.title.trim() || undefined} />
        <div class="run-head">
          {bot ? <BotFace s={s} bot={bot} size="lg" /> : <Tile icon="agent" size={36} radius={10} color="var(--agent)" />}
          <div class="run-head-text">
            <h1 ref={node => { recoveredHeading.current = node; }} tabIndex={-1} style={{ margin: 0, fontSize: "var(--fs-head)", fontWeight: "var(--fw-semibold)", letterSpacing: "var(--track-head)", lineHeight: "var(--lh-tight)" }}>{run.title}</h1>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 3 }}>
              {bot && <><b class="run-bot">{bot.title.trim() || "This bot"}</b> · </>}{from
                ? <button type="button" class="lnk run-started" onClick={goBack}>{from.botId && <BotFaceOf s={s} id={from.botId} otherwise={null} />}{from.words}</button>
                : <span class="run-started" ref={triggerLabel} tabIndex={triggerSource ? -1 : undefined}>{startedBy}</span>} · {runModeWords(run)}{run.model ? ` · ${run.model}` : ""} · <span style={{ whiteSpace: "nowrap" }}>started {fmtTime(run.startedAt)}</span>{run.costBudgetUsd !== undefined && (run.cost?.usd ?? 0) > 0 && <> · <span class="num">{costLabel(run.cost, run.costBudgetUsd)}</span></>}
            </div>
          </div>
          {live && (run.takenOver
            ? <Button icon="play" kind="primary" disabled={requestingStop} onClick={() => { if (mayControl()) void c.handBack(run.id); }}>Hand back</Button>
            : run.paused || pausing
              ? <Button icon="play" kind="primary" disabled={requestingStop} onClick={() => { if (mayControl()) void c.requestResume(run.id); }}>{pausing ? "Cancel pause" : "Resume"}</Button>
              : <Button icon="pause" disabled={requestingStop} onClick={() => { if (mayControl()) void c.requestPause(run.id); }}>Pause</Button>)}
          {live && <Button icon="stop" disabled={requestingStop} onClick={() => void requestStop()}>{requestingStop ? "Requesting stop…" : "Stop"}</Button>}
          {run.status === "interrupted" && (mayRecover()
            ? <InterruptedRunActions c={c} runId={run.id} current={mayRecover} />
            : <span role="status">Reopen this run before resuming or discarding it.</span>)}
          {reply && mayCopy() && <RunReplyCopy key={reply} reply={reply} interrupted={interrupted} current={mayCopy} />}
          <Button onClick={() => openView(c, { view: "main", slot: "full-page", params: { conversationId: chatId } })}>Open chat</Button>
        </div>

        {interrupted && reply && <Banner role="note">This run was interrupted. The saved reply may be incomplete.</Banner>}
        {run.dryRun && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>A dry run: actions that change things were recorded, not carried out.</div>}
        {awayOn && <AwayRecapCard c={c} run={run} />}

        {!from && visibleTrigger?.retry && <div>
          <span class="muted" role="status">{visibleTrigger.retrying ? "Checking trigger details…" : "Could not read trigger details. "}</span>
          <Button size="sm" busy={visibleTrigger.retrying} onClick={visibleTrigger.retry}>Retry trigger details</Button>
        </div>}
        {live && stopStatus === "requested" && <Banner role="status" icon="clock">Stop requested. Waiting for the run to stop.</Banner>}
        {live && stopStatus === "unconfirmed" && <ErrorNote error="Could not confirm the stop request. Check that the run is still going before trying again." />}
        {pausing && <Banner role="status" icon="clock">Pausing. The run holds at its next step; a step that is already going finishes first.</Banner>}
        {run.paused && live && <Banner role="status" icon="pause">{run.takenOver ? "You took this run over. It holds until you hand it back." : "Paused. The run holds at its next step until you resume it."}</Banner>}
        {run.escalatedAt && <Banner role="note" icon="zap">Escalated to the primary model{run.escalationReason ? `: ${run.escalationReason}` : "."}</Banner>}
        {run.guard?.flagged && (
          <Banner tone="warn" role="alert" icon="shield">
            {whoTried(run.guard.source)} tried to give the agent instructions. {run.mode === "read" ? "The agent was told to ignore them." : "Mini asks you before each change for the rest of this task."}
            {run.guard.reasons.length > 0 && <details><summary>What it said</summary>{run.guard.reasons.slice(0, 3).map((r) => <div key={r}>{r}</div>)}</details>}
          </Banner>
        )}
        {run.todo && run.todo.length > 0 && (planOn ? <PlanTodoList run={run} /> : <TodoList items={run.todo} expanded />)}
        {run.error && <ErrorNote error={run.error} />}
        {run.status === "stopped" && <HaltedCard run={run} />}
        <Noticed run={run} c={c} />
        <AgentSaid run={run} c={c} />

        <RunHistory c={c} run={run} />
        {tools.some((x) => x.status === "waiting") && (
          <div><Button size="sm" kind="primary" onClick={() => reviewRequest(c, tools.find((x) => x.status === "waiting")?.request)}>Review the request</Button></div>
        )}

        {run.plan && <PlanCard plan={run.plan} />}
        {run.review && <ReviewCard review={run.review} />}
        <ChangeSetCard c={c} run={run} />
        <div class="run-next">
          {!run.cleared && <SaveRecipe key={run.id} c={c} run={run} live={live} />}
          <PlaybookRunPanel key={`pb-${run.id}`} c={c} run={run} />
        </div>

        {/* Without its steps the count, the trace and the receipt would say that nothing was done. */}
        {!run.cleared && <details class="ag-fold run-tech" open={technical} onToggle={(e) => { const now = e.currentTarget.open; if (now !== technical) setTechnical(now); }}>
          <summary>Technical details</summary>
          <div class="run-tech-body">
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-4)" }}>
          <div class="run-count" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
            <div class="num" style={{ fontSize: textPx(34), fontWeight: "var(--fw-semibold)", lineHeight: "var(--lh-flat)" }}>
              {live
                ? <><RollingNumber value={done} /><span style={{ fontSize: "var(--fs-lead)", color: "var(--muted)", fontWeight: "var(--fw-medium)" }}> of {Math.max(tools.length, done + 1)}</span></>
                : <><RollingNumber value={tools.length} /><span style={{ fontSize: "var(--fs-lead)", color: "var(--muted)", fontWeight: "var(--fw-medium)" }}> step{tools.length === 1 ? "" : "s"}</span></>}
            </div>
            {reachLine(reach) && <div class="run-reach muted num" style={{ fontSize: "var(--fs-sm)" }}>{reachLine(reach)}</div>}
          </div>
          <div style={{ flex: 1 }}>{live && tools.length > 0 && <StepsBar done={done} total={Math.max(tools.length, 1)} current={current >= 0 ? current : undefined} />}</div>
          {live && <span class="muted"><RunClock run={run} /></span>}
          {run.dryRun && <Pill kind="warn">Dry run</Pill>}
          {run.escalatedAt && <Pill kind="agent" icon="zap">Escalated</Pill>}
          <StatusPill status={run.status} />
        </div>
        <div>
          {tools.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-body)", padding: "var(--sp-2) 0" }}>No actions used{live ? " yet" : ""}.</div> : <div class="steps run-steps" role="group" aria-label={`${tools.length} steps`}><StepList steps={tools.map((s) => stepShown(s, run))} run={run} c={c} trace marks={marks} /></div>}
        </div>
        {run.attempts && (run.attempts.length > 1 || run.attempts.some((a) => a.error || a.errorClass || a.fallback || a.compacted)) && <Attempts attempts={run.attempts} live={live} />}

        <section style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            {/* The one place the run's tokens are counted; the receipt says what it cost. */}
            <span class="cap">Trace</span>
            <span style={{ flex: 1 }} />
            <span class="muted num" style={{ fontSize: "var(--fs-sm)" }}>{elapsed || "Duration unavailable"} · {kTokens(run.tokens.inputTokens)} tokens in{run.tokens.cachedInputTokens ? ` (${kTokens(run.tokens.cachedInputTokens)} cached)` : ""} · {kTokens(run.tokens.outputTokens)} out{run.tokens.reasoningTokens ? ` (${kTokens(run.tokens.reasoningTokens)} reasoning)` : ""}{run.thinking ? ` · thinking ${run.thinking}` : ""}</span>
          </div>
          {timeSplit && <TimeSplitStrip run={run} />}
          {costSplitShown && <CostWaterfall run={run} />}
          <Trace c={c} run={{ ...run, steps: run.steps.map((s) => (s.kind === "model" ? s : stepShown(s, run))) }} />
        </section>
        <RunRecordActions c={c} run={run} />
          </div>
        </details>}
      </div>

      <aside class="run-side" aria-label="What it can touch">
        <div class="cap">What it can touch</div>
        <div>
          {infos.length === 0 && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing yet. {run.mode === "read" ? "Read mode: only read-only actions are offered." : "Read-only actions are allowed; anything that changes things follows your mode and rules."}</div>}
          {infos.map((a) => {
            const acc = accessFor(a, run.mode, run.grantsUsed);
            return (
              <div class="touch">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div class="nm" title={a.id}>{actionName(a)}</div>
                  <div class="s">{[a.appName, run.grantsUsed.includes(a.id) ? "this task" : sideEffectWords(a.sideEffect)].filter(Boolean).join(" · ")}</div>
                </div>
                <Pill kind={acc.kind}>{acc.label}</Pill>
              </div>
            );
          })}
          {run.grantsUsed.length > 0 && (
            <LinkButton style={{ marginTop: "var(--sp-2)" }} onClick={() => openView(c, { app: "core", view: "settings", params: { section: "permissions" } })}>Manage rules</LinkButton>
          )}
        </div>
        <AppsUsedList c={c} run={run} heading="Apps it used" />
        {c.state.customsLab && <CustomsCarrying run={run} />}
        {(run.skills?.length ?? 0) > 0 && <RunSkills key={run.id} c={c} run={run} />}
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="cap" style={{ flex: 1 }}>Receipt</span>
          {!live && <Pill kind={reversible.kind}>{reversible.label}</Pill>}
        </div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>
          {live
            ? "When it finishes, this page is the run's receipt: steps, what it was allowed, and cost. Mini's Activity has the same record."
            : `${reversible.why} ${tools.length} action${tools.length === 1 ? "" : "s"}${elapsed ? ` in ${elapsed}.` : ". Duration unavailable."}`}
        </div>
        {!live && (
          <dl class="run-receipt" aria-label="Receipt" style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content 1fr", columnGap: "var(--sp-3)", rowGap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
            {receipt.map(([k, v]) => <Fragment key={k}><dt class="muted">{k}</dt><dd style={{ margin: 0, overflowWrap: "anywhere" }}>{v}</dd></Fragment>)}
          </dl>
        )}
        {shownActivity?.failed && <div>
          <p class="muted" role="status">{shownActivity.retrying
            ? "Checking this run’s activity…"
            : events.length
              ? "Could not refresh this run’s activity. Showing the last confirmed activity."
              : "Could not load this run’s activity."}</p>
          <Button size="sm" busy={shownActivity.retrying} onClick={event => retryActivity.current(event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : undefined)}>Retry run activity</Button>
        </div>}
        {(events.length > 0 || shownActivity?.checked) && (
          <div ref={activityRegion} role="region" aria-label="Run activity" tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
            {events.length === 0 && <p class="muted">No activity was returned for this run.</p>}
            {events.slice(0, 8).map((e) => (
              <div style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
                <span class="muted num" style={{ flex: "none" }}>{fmtTime(e.at)}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={shownMasked(e.summary)}>{shownMasked(e.summary)}</span>
                <Pill kind={e.result === "ok" ? "ok" : e.result === "denied" || e.result === "error" ? "danger" : "agent"}>{e.result}</Pill>
              </div>
            ))}
            {events.length > 0 && <LinkButton style={{ alignSelf: "flex-start" }} onClick={() => openView(c, { app: "core", view: "activity", params: { task: run.id } })}>Open in Activity</LinkButton>}
          </div>
        )}
      </aside>
    </div>
      {s.diagnose && <LazyDiagnose c={c} s={s} />}
      {s.studioOpen && <LazyBotStudioModal c={c} s={s} />}
    </div>
  );
}
