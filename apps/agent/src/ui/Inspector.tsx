/// <reference types="vite/client" />
import { FilesTree } from "./FilesTree";
import { GraphHandoffOffer } from "./GraphHandoffOffer";
import { costLabel } from "../core/pricing";
import { runModeWords } from "../core/chat-mode";
import { runTrace } from "./trace-export";
import { downloadText } from "./export";
// The inspector beside the thread: the open run, the plan, changed files, what is in the model's context (with pinned
// context and permission rules), the rules that applied in the run (AGT-17), the agent's health as this view knows it,
// and the open bot's health.
import { Button, Dialog, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, Pill, Popover, Tabs, ago, useSettle, SETTLE_SM } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { guideCovers } from "../core/team/guide";
import type { ContextBreakdown, Conversation, Goal, PermissionDecision, RewindReviewedFile, Run, StepDiff } from "../core/types";
import { runEnd } from "./run/summary";
import { TodoList, dur, kTokens, openRun, openView } from "./common";
import { leavesNothing } from "./firstChange";
import { openFileAt } from "./openPlace";
import { DECISION_WORDS, healthOf, rulesThatMatched } from "./inspectorTabs";
import { ledgerParams, markWords, useTrustMarks } from "./trustMark";
import { chatKinFrom } from "./sidebar";
import type { Controller, GoalModelReview, InspectorTab, UiState } from "./controller";
import { BotFace } from "./BotFace";
import { botHealth, botStanding } from "./bot";
import { ChangesPane } from "./ChangesPane";
import { messageBox } from "./keyFocus";
import { DiffView } from "./DiffView";
import { TimelinePane } from "./TimelinePane";
import { PlanCard } from "./PlanReviewCards";
import { ConsumedContextView } from "./ContextReviewPanel";
import { TaskGraphCard } from "./TaskGraphCard";
import { GraphProgressPreview } from "./GraphProgressPreview";
import { SavedAgentProgress } from "./SavedAgentProgress";
import { IssuesTab } from "./IssuesTab";
import { AgentsPanel } from "./agents/AgentsPanel";
import { agentsTabLabel, agentsTabWaiting, familyCounts, runFamily } from "./agents/family";
import { issuesTabLabel } from "./runHealth";
import { GraphProgressSenderReview } from "./GraphProgressSenderReview";
import { NumbersMasked, shownMasked } from "./numbersShown";
import { TeamDoor } from "./team/door";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const RUN_STATUS: Record<string, [string, "agent" | "ok" | "neutral" | "danger"]> = { running: ["Working", "agent"], waiting: ["Waiting for you", "agent"], done: ["Done", "ok"], stopped: ["Stopped", "neutral"], interrupted: ["Interrupted", "neutral"], error: ["Failed", "danger"] };

const empty = (text: string) => <div class="muted ag-insp-empty" role="status" style={{ fontSize: "var(--fs-sm)" }}>{text}</div>;
const head = (text: string) => <div class="cap">{text}</div>;

const inspectorRunId = (s: UiState) =>
  (s.session.conversationId === s.conv?.id ? s.session.runId : undefined) ?? s.conv?.lastRunId;
const checkpointScope = (c: Controller) => {
  const { account, workspace, org, project } = c.mini.context;
  return JSON.stringify([account, workspace, org, project]);
};

type CheckpointActions = { current: () => boolean; claim: () => boolean; release: () => void; busy: boolean };

function RunTab({ c, s, run, conv, actions }: { c: Controller; s: UiState; run?: Run; conv?: Conversation; actions: CheckpointActions }) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (!run) return empty(inspectorRunId(s)
    ? "Details for this run aren’t available."
    : "No run yet. Send a message and its steps, cost and checkpoints show here.");
  const [label, kind] = RUN_STATUS[run.status] ?? [run.status, "neutral"];
  const tools = run.steps.filter((x) => x.kind === "tool");
  const t = run.tokens;
  // The footer's own end for a run that is over, so the two never tell different times.
  const ended = run.status === "running" || run.status === "waiting" ? undefined : runEnd(run);
  const rows: [string, string][] = [
    ["Mode", runModeWords(run)],
    ["Model", run.model ?? "—"],
    ["Steps", `${tools.length} action${tools.length === 1 ? "" : "s"} of ${run.maxSteps} allowed`],
    ["Tokens", `${kTokens(t.inputTokens)} in / ${kTokens(t.outputTokens)} out`],
    ["Cost", costLabel(run.cost, run.costBudgetUsd)],
    ["Time", ended !== undefined ? dur(ended - run.startedAt) : `started ${ago(run.startedAt)}`],
  ];
  const cps = (conv?.checkpoints ?? []).slice().reverse();
  const restore = async (id: string) => {
    const current = () => mounted.current && actions.current();
    if (!current() || !c.state.conv?.checkpoints?.some(cp => cp.id === id) || !actions.claim()) return;
    setBusy(id);
    setNote("");
    try {
      const r = await c.restoreCheckpointFiles(id);
      const outcome = r.errors.length ? `Restored ${r.restored}; ${r.errors.join(" ")}` : r.restored ? `Restored ${r.restored} file${r.restored === 1 ? "" : "s"}.` : "Nothing needed restoring.";
      if (current()) setNote([outcome, r.recordWarning].filter(Boolean).join(" "));
    } catch (e) {
      if (current()) setNote(errText(e));
    } finally {
      actions.release();
      if (mounted.current) setBusy("");
    }
  };
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", minWidth: 0 }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: "var(--fw-semibold)" }} title={run.prompt}>{run.title || run.prompt}</span>
        <Pill kind={kind} dot={run.status === "running" || run.status === "waiting"}>{label}</Pill>
      </div>
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content 1fr", columnGap: "var(--sp-3)", rowGap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
        {rows.map(([k, v]) => (<><dt class="muted">{k}</dt><dd style={{ margin: 0, overflowWrap: "anywhere" }}>{v}</dd></>))}
      </dl>
      {(run.attempts?.length ?? 0) > 1 && (
        <div>
          {head("Attempts")}
          <ol style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18, fontSize: "var(--fs-sm)" }}>
            {run.attempts!.map((a) => <li>{a.model ?? "model"}{a.fallback ? " (fallback)" : ""}{a.compacted ? ", after a summary" : ""}{a.error ? `: ${a.error}` : ""}</li>)}
          </ol>
        </div>
      )}
      {run.error && <div style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{run.error}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        <Button size="sm" onClick={() => { if (!downloadText(`${run.id}.jsonl`, runTrace(run), "application/x-ndjson")) setNote("Could not export trace."); }}>Export trace</Button>
        <Button size="sm" icon="popout" onClick={() => openRun(c, run.id)}>See steps</Button>
        {s.session.running && s.session.runId === run.id && <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop run</Button>}
      </div>
      {run.consumedContext && (
        <div>
          {head("What this run received")}
          <ConsumedContextView c={c} run={run} consumed={run.consumedContext} />
        </div>
      )}
      <div>
        {head("Checkpoints")}
        {cps.length === 0 ? empty("None yet. A checkpoint is kept when a run changes files.") : (
          <ul class="ag-checkpoint-list" aria-label="Checkpoints" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0 }}>
            {cps.map((cp) => (
              <li key={cp.id}>
                <Icon name="history" size={12} />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{cp.label} <span class="muted">· {cp.files.length} file{cp.files.length === 1 ? "" : "s"} · {ago(cp.createdAt)}</span></span>
                {cp.files.length > 0 && <Button size="sm" kind="ghost" disabled={actions.busy || s.session.running} label={`Restore files of checkpoint ${cp.label}`} onClick={() => void restore(cp.id)}>{busy === cp.id ? "Restoring…" : "Restore files"}</Button>}
              </li>
            ))}
          </ul>
        )}
        {note && <div class="muted" role="status" style={{ fontSize: "var(--fs-meta)", marginTop: "var(--sp-1)" }}>{shownMasked(note)}</div>}
      </div>
    </>
  );
}

function GoalCard({ goal, c, chatId }: { goal: Goal; c: Controller; chatId: string }) {
  const [review, paintReview] = useState<GoalModelReview>();
  const currentReview = useRef<GoalModelReview>();
  const changePending = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; currentReview.current = undefined; }, []);
  const setReview = (next?: GoalModelReview) => {
    currentReview.current = next;
    paintReview(next);
  };
  const reviewChange = async () => {
    if (!mounted.current || currentReview.current || changePending.current) return;
    changePending.current = true;
    try {
      const next = await c.previewGoalModelChange();
      if (mounted.current) setReview(next);
    } catch (e) { if (mounted.current) c.set({ error: errText(e) }); }
    finally { changePending.current = false; }
  };
  const cancelChange = () => { if (currentReview.current === review) setReview(); };
  const confirmChange = () => {
    if (!review || currentReview.current !== review || changePending.current) return;
    changePending.current = true;
    setReview();
    void c.goalCommand("resume", review).finally(() => { changePending.current = false; });
  };
  const editGoal = (action: "pause" | "clear") => {
    if (mounted.current) void c.goalCommand(action, undefined, { chatId, goalId: goal.id });
  };
  const kind = goal.status === "complete" ? "ok" : goal.status === "blocked" ? "danger" : goal.status === "active" ? "agent" : "neutral";
  const reasons: Record<string, string> = { max_tokens: "Token limit reached", max_minutes: "Time limit reached", max_continuations: "Continuation limit reached", cancelled: "Run cancelled", stalled: "Repeated answer" };
  const reason = goal.blockedReason || (goal.stopReason && !["complete", "paused", "blocked"].includes(goal.stopReason) ? reasons[goal.stopReason] ?? goal.stopReason : "");
  const usage = [
    `Cost: ${costLabel({ usd: goal.usage.usd ?? 0, unpriced: !!goal.usage.unpriced }, goal.limits.maxCostUsd)}`,
    `Tokens: ${kTokens(goal.usage.tokens)} / ${goal.limits.maxTokens === undefined ? "unlimited" : kTokens(goal.limits.maxTokens)}`,
    `Time: ${dur(goal.usage.ms)} / ${goal.limits.maxMinutes === undefined ? "unlimited" : `${goal.limits.maxMinutes} min`}`,
    `Continuations: ${goal.usage.continuations} / ${goal.limits.maxContinuations}`,
  ];
  return (
    <section aria-label="Goal" style={{ border: "1px solid var(--agent-line)", borderRadius: "var(--r-xl)", background: "var(--raised)", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", minWidth: 0 }}>
      {head("Goal")}
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start" }}>
        <div style={{ flex: 1, fontWeight: 650, overflowWrap: "anywhere" }}>{goal.objective}</div>
        <Pill kind={kind} dot={goal.status === "active"}>{goal.status[0]!.toUpperCase() + goal.status.slice(1)}</Pill>
      </div>
      {goal.successCriteria.length ? <ul aria-label="Success criteria" style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        {goal.successCriteria.map((criterion) => <li key={criterion.id} style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>
          <span aria-label={criterion.met ? "Met" : "Not met"}>{criterion.met ? "☑" : "☐"}</span>
          <span style={{ flex: 1 }}>{criterion.text}</span>
          {criterion.evidence && <span class="muted" title={criterion.evidence} aria-label={`Evidence: ${criterion.evidence}`}>Evidence</span>}
        </li>)}
      </ul> : empty("The agent has not proposed success criteria yet.")}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>{usage.map((line) => <div key={line}>{line}</div>)}</div>
      {reason && <div class="muted" style={{ fontSize: "var(--fs-meta)", overflowWrap: "anywhere" }}>{reason}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        {goal.status === "active" && <Button size="sm" onClick={() => editGoal("pause")}>Pause</Button>}
        {(goal.status === "paused" || goal.status === "blocked") && <>
          <Button size="sm" onClick={() => void c.goalCommand("resume")}>Resume</Button>
          <Button size="sm" onClick={() => void reviewChange()}>Review model change</Button>
        </>}
        <Button size="sm" kind="ghost" onClick={() => editGoal("clear")}>Clear</Button>
      </div>
      {review && <Dialog title="Review goal model change" onClose={cancelChange}
        footer={<><Button onClick={cancelChange}>Cancel</Button><Button kind="primary" onClick={confirmChange}>Resume with reviewed model</Button></>}>
        <p>Previous: {review.fromLabel}</p>
        <p>Next: {review.toLabel}</p>
        <p>The first turn is read-only, keeps this goal's limits and won't fall back to another model. Billing isn't verified here.</p>
      </Dialog>}
    </section>
  );
}

const TERMINAL_NODE_STATUSES = new Set(["done", "approved", "rejected", "skipped"]);

function PlanTab({ c, s, conv }: { c: Controller; s: UiState; conv?: Conversation }) {
  const plan = conv?.activePlan;
  const goal = conv?.goal;
  const todo = c.todoItems();
  const fail = (e: unknown) => c.set({ error: errText(e) });
  const graphId = conv?.activeGraphId;
  const graph = s.taskGraph?.id === graphId ? s.taskGraph : undefined;
  const ownsGraph = !!graph && c.ownsTaskGraph(graph.id);
  const terminalGraph = !!graph && !graph.owner && !graph.handoffDraft?.offering && graph.nodes.length > 0 && graph.nodes.every((n) => TERMINAL_NODE_STATUSES.has(n.status));
  const chatId = conv?.id;
  const scope = checkpointScope(c);
  const planKey = JSON.stringify([chatId, graphId, scope]);
  type FailedRead = { controller: Controller; key: string; pending: boolean; retry: () => void };
  const [failedRead, showFailedRead] = useState<FailedRead>();
  const unreadable = failedRead?.key === planKey && failedRead.controller === c ? failedRead : undefined;
  useEffect(() => {
    if (!graphId) return;
    let active = true, loading = false;
    let failed: FailedRead | undefined;
    const current = () => active && c.state.inspectorOpen && c.state.inspectorTab === "plan" &&
      c.state.conv?.id === chatId && c.state.conv?.activeGraphId === graphId && checkpointScope(c) === scope;
    const refresh = async (from?: FailedRead) => {
      if (!current() || (from && from !== failed) || loading || !c.isViewVisible()) return;
      loading = true;
      if (failed) showFailedRead({ ...failed, pending: true });
      try {
        await c.loadTaskGraph(graphId, { readOnly: true });
        if (current()) { failed = undefined; showFailedRead(undefined); }
      } catch {
        if (current()) {
          const reply: FailedRead = { controller: c, key: planKey, pending: false, retry: () => void refresh(reply) };
          failed = reply;
          showFailedRead(reply);
        }
      } finally { loading = false; }
    };
    void refresh();
    // Start watching before another pane claims the graph, not only after we know it owns it. The interval sleeps while
    // the view is parked and catches up once when it is shown again.
    const stop = terminalGraph ? undefined : c.mini.activeInterval(() => { void refresh(); }, 1500, { resume: "overdue" });
    return () => {
      active = false;
      stop?.();
    };
  }, [c, chatId, graphId, scope, planKey, terminalGraph]);
  const progressEnabled = import.meta.env.VITE_MINI_AGENT_PROGRESS_PREVIEW === "1" && c.canPreviewTaskGraphProgress();
  const savedProgress = progressEnabled ? <>
    <SavedAgentProgress c={c} />
    {(!graph || unreadable) && <GraphProgressSenderReview c={c} />}
  </> : null;
  if (!plan && !todo.length && !goal && !graph && !unreadable) {
    return (
      <>
        {graphId ? empty("Saved plan details aren’t available here.")
          : <EmptyPanel size="compact" icon="list" announce title="No plan in this chat." body="Switch to Plan and the agent looks things over without changing anything, then proposes steps for you to approve."
              secondary={s.interactionMode === "plan" ? undefined : { label: "Switch to Plan", onClick: () => c.setInteractionMode("plan") }} />}
        {savedProgress}
      </>
    );
  }
  return (
    <>
      {conv && goal && <GoalCard key={`${conv.id}:${goal.id}`} goal={goal} c={c} chatId={conv.id} />}
      {unreadable && <div>
        {empty(unreadable.pending ? "Checking the saved plan…" : "Could not refresh this plan. It may have changed in another pane.")}
        <Button size="sm" disabled={unreadable.pending} onClick={unreadable.retry}>Retry saved plan</Button>
      </div>}
      {graph && (
        <TaskGraphCard
          key={graph.id}
          graph={graph}
          running={ownsGraph}
          busy={s.session.running || s.taskGraphRunning || !!unreadable}
          onRun={() => void c.runTaskGraph(graph).catch(fail)}
          onStop={() => c.stopTaskGraph(graph.id)}
          onInspect={() => c.inspectTaskGraph(graph.id)}
          recoveryScope={c.mini}
          onDecide={(id, d) => void c.decideTaskGraphNode(id, d, graph).catch(fail)}
          onRetry={(id) => void c.retryTaskGraphNode(id, graph).catch(fail)}
          onPark={(id) => void c.parkTaskGraphForHandoff(graph, id).catch(fail)}
          onReturnToReview={(draftId) => void c.returnTaskGraphToReview(graph.id, draftId).catch(fail)}
          handoffOffer={graph.handoffDraft?.scope && <GraphHandoffOffer key={graph.handoffDraft.id}
            mini={c.mini} store={c.store.kv} graph={graph} onSaved={(saved) => {
              if (c.state.conv?.activeGraphId === saved.id) c.set({ taskGraph: saved });
            }} />}
        />
      )}
      {progressEnabled && graph && !unreadable && (
          <GraphProgressPreview c={c} key={JSON.stringify([conv?.id, graph.id, c.mini.context.account, c.mini.context.org,
            c.mini.context.workspace, c.mini.context.project])} observe={() => c.previewTaskGraphProgress(graph.id)} />
      )}
      {savedProgress}
      {conv && plan && <PlanCard key={JSON.stringify([conv.id, plan.id])} plan={plan} busy={s.session.running} onApprovePlan={(mode) => c.approvePlan(conv.id, plan, mode).catch(e => { fail(e); return false; })} onRevisePlan={(feedback) => c.revisePlan(conv.id, plan, feedback).catch(e => { fail(e); return false; })} />}
      {todo.length > 0 && <div>{head("Checklist")}<TodoList items={todo} /></div>}
    </>
  );
}

function FilesTab({ c, s, run, conv, actions }: { c: Controller; s: UiState; run?: Run; conv?: Conversation; actions: CheckpointActions }) {
  const [busy, setBusy] = useState("");
  const [notes, setNotes] = useState<Record<string, { text: string; conflict?: RewindReviewedFile }>>({});
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // A file can be put back when the run's checkpoint kept it.
  const cp = run ? conv?.checkpoints?.find((x) => x.runId === run.id) : undefined;
  type NetRead = { diffs: StepDiff[]; checking: boolean; retry?: () => void };
  const [net, setNet] = useState<NetRead>({ diffs: [], checking: true });
  useEffect(() => {
    let alive = true, loading = false;
    let confirmed: StepDiff[] = [];
    let failed: NetRead | undefined;
    const current = () => alive && actions.current() &&
      (!cp || c.state.conv?.checkpoints?.find(x => x.id === cp.id && x.runId === run?.id)?.files === cp.files);
    const showFailure = () => {
      const attempt: NetRead = { diffs: confirmed, checking: false, retry: () => void refresh(attempt) };
      failed = attempt;
      setNet(attempt);
    };
    const refresh = async (from?: NetRead) => {
      if (!current() || loading || (from && from !== failed)) return;
      loading = true; failed = undefined;
      setNet({ diffs: confirmed, checking: true });
      try {
        const { diffs, unavailable } = await c.netRunDiffs(cp?.files ?? []);
        if (!current()) return;
        confirmed = diffs;
        if (unavailable) showFailure();
        else setNet({ diffs: confirmed, checking: false });
      } catch {
        if (current()) showFailure();
      } finally { loading = false; }
    };
    void refresh();
    return () => { alive = false; };
  }, [c, run?.id, cp?.files]);
  // A checkpoint also keeps notes and the like, which are no files the Editor could open.
  const isFile = (path: string) => !!cp?.files.some((f) => f.path === path);
  const kept = (path: string) => !!cp?.files.some((f) => f.path === path || (f.id && `notes/${f.id}` === path));
  const revert = async (path: string, reviewed?: RewindReviewedFile) => {
    const currentCheckpoint = c.state.conv?.checkpoints?.find(x => x.id === cp?.id && x.runId === run?.id);
    if (!cp || !mounted.current || !actions.current() ||
        !currentCheckpoint?.files.some(f => f.path === path || (f.id && `notes/${f.id}` === path)) || !actions.claim()) return;
    setBusy(path);
    let note: { text: string; conflict?: RewindReviewedFile };
    try {
      const r = await c.restoreCheckpointFiles(cp.id, { paths: [path], ...(reviewed ? { reviewed: [reviewed] } : {}) });
      const conflict = reviewed ? undefined : r.reviewedFiles?.find(file => file.path === path);
      const outcome = r.errors.length ? r.errors.join(" ") : r.restored ? "Reverted to how it was before the run." : r.steps?.find((x) => x.op === "skip")?.reason ?? "Nothing needed reverting.";
      note = conflict ? { text: "This file was changed after the run. Reverting it overwrites that change.", conflict }
        : { text: [outcome, r.recordWarning].filter(Boolean).join(" ") };
    } catch (e) {
      note = { text: errText(e) };
    }
    actions.release();
    if (mounted.current) {
      if (actions.current()) setNotes((n) => ({ ...n, [path]: note }));
      setBusy("");
    }
  };
  const diffs = (run?.steps ?? []).filter((x) => x.diff);
  const seen = new Set(diffs.map((x) => x.diff!.path));
  // The run can record another file without changing the retained checkpoint or its read.
  const snapshotted = new Set([...(cp?.files.map(f => f.path) ?? []), ...net.diffs.map(diff => diff.path)]);
  const unavailablePaths = [...new Set([...seen, ...(run?.files?.flatMap(f => f.path ? [f.path] : []) ?? [])])]
    .filter(path => !snapshotted.has(path));
  const others = (run?.files ?? []).filter((f) => !seen.has(f.path ?? f.title ?? ""));
  const cpFiles = (conv?.checkpoints ?? []).filter((cp) => cp.runId !== run?.id).reduce((n, cp) => n + cp.files.length, 0);
  if (!diffs.length && !others.length && !cp?.files.length) return empty(cpFiles ? `This run changed no files. Earlier runs changed ${cpFiles}; see Checkpoints under Run.` : "This run changed no files.");
  return (
    <>
      {head("This run's edits")}
      <span>Net changes in this run</span>
      {net.checking && empty("Checking saved snapshots…")}
      {net.retry && <div>
        {empty("Could not read all saved snapshots.")}
        <Button size="sm" onClick={net.retry}>Retry saved snapshots</Button>
      </div>}
      {net.diffs.map((diff) => <div key={diff.path}><DiffView diff={diff} maskNumbers onOpenInEditor={isFile(diff.path) && !leavesNothing(diff.unified) ? (p, line) => openFileAt(c, p, line, undefined, chatKinFrom(conv, s.runs, run)) : undefined} />{!diff.complete && <span>Incomplete: snapshots unavailable or too large.</span>}</div>)}
      {unavailablePaths.map(path => <div class="muted" key={path}>{shownMasked(path)}: Incomplete: snapshots unavailable.</div>)}
      {!net.diffs.length && !unavailablePaths.length && !net.checking && !net.retry && empty("No net changes in available snapshots.")}
      <details class="ag-fold ag-step-diffs"><summary>Individual step diffs</summary>
      {head("This run's edits")}
      {diffs.map((st) => {
        const diff = st.diff;
        if (!diff) return null;
        const path = diff.path;
        const note = notes[path];
        return (
          <div key={st.id} class="ag-change" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
            <DiffView diff={diff} maskNumbers onOpenInEditor={(p, line) => openFileAt(c, p, line, undefined, chatKinFrom(conv, s.runs, run))} />
            {kept(path) && (
              <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", flexWrap: "wrap", fontSize: "var(--fs-meta)" }}>
                {note && <span class="ag-change-note" role={note.conflict ? "alert" : "status"} style={{ flex: 1, minWidth: 0, color: note.conflict ? "var(--danger-ink)" : "var(--muted)" }}>{shownMasked(note.text)}</span>}
                {!note && <span style={{ flex: 1 }} />}
                {note?.conflict
                  ? <Button size="sm" kind="ghost" disabled={actions.busy || s.session.running} label={`Revert ${shownMasked(path)} anyway`} onClick={() => void revert(path, note.conflict)}>Revert anyway</Button>
                  : <Button size="sm" kind="ghost" icon="history" disabled={actions.busy || s.session.running} label={`Revert ${shownMasked(path)}`} onClick={() => void revert(path)}>{busy === path ? "Reverting…" : "Revert"}</Button>}
              </div>
            )}
          </div>
        );
      })}
      {others.length > 0 && (
        <ul aria-label="Files this run made or replaced" style={{ listStyle: "none", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
          {others.map((f) => (
            <li style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
              <Icon name="file" size={12} />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{shownMasked(f.path ?? f.title ?? f.id ?? f.action)}</span>
              <Pill kind={f.existed ? "neutral" : "ok"}>{f.existed ? "Replaced" : "New"}</Pill>
            </li>
          ))}
        </ul>
      )}
      </details>
    </>
  );
}

const CTX_PARTS: [keyof ContextBreakdown, string, string][] = [
  ["system", "Instructions", "var(--ink2)"],
  ["tools", "Tools", "var(--agent)"],
  ["memory", "Memory", "var(--ok)"],
  ["pinned", "Pinned", "var(--warn-ink)"],
  ["history", "Messages", "var(--muted)"],
  ["toolResults", "Tool results", "var(--danger)"],
];

function ContextTab({ c, s, conv, scope, currentVisit }: { c: Controller; s: UiState; conv?: Conversation; scope: string; currentVisit: () => boolean }) {
  const door = useContext(TeamDoor), guide = door && conv && guideCovers(conv, { project: door.scope.projectId }) ? door.kept : undefined;
  const [pin, setPin] = useState("");
  const pinEdit = useRef(0);
  const pinTarget = useMemo(() => ({}), [c, conv?.id, scope]);
  const pinFlight = useRef<object>();
  const [pinBusy, setPinBusy] = useState<object>();
  useLayoutEffect(() => () => {
    pinEdit.current++;
    if (pinFlight.current === pinTarget) pinFlight.current = undefined;
  }, [pinTarget]);
  const [pattern, setPattern] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const [decision, setDecision] = useState<PermissionDecision>("ask");
  const m = c.contextMeter();
  const b = m?.breakdown;
  const total = b ? Math.max(1, CTX_PARTS.reduce((n, [k]) => n + (b[k] ?? 0), 0)) : 0;
  const fail = (e: unknown) => c.set({ error: errText(e) });
  const locked = s.session.running;
  const pins = conv?.pinnedContext ?? [];
  const rules = conv?.permissionRules ?? [];
  const addPin = async (value: string) => {
    const text = value.trim();
    if (!text || !currentVisit() || c.state.session.running || pinFlight.current === pinTarget) return;
    const submitted = pinEdit.current;
    pinFlight.current = pinTarget;
    setPinBusy(pinTarget);
    try {
      await c.pinContext({ kind: "text", label: text.length > 40 ? `${text.slice(0, 39)}…` : text, content: text });
      // A late acknowledgement clears exactly the edit that was submitted, not even identical retyped words.
      if (pinEdit.current === submitted && currentVisit()) setPin("");
    } catch (e) {
      if (currentVisit()) fail(e);
    } finally {
      if (pinFlight.current === pinTarget) {
        pinFlight.current = undefined;
        setPinBusy(undefined);
      }
    }
  };
  const shared = s.workspaceRules ?? [];
  useEffect(() => { void c.refreshWorkspaceRules().catch(fail); }, [c]);
  const addRule = () => {
    if (!pattern.trim()) return;
    const added = everywhere ? c.addWorkspaceRule({ actionPattern: pattern.trim(), decision }) : c.addPermissionRule({ actionPattern: pattern.trim(), decision, scope: conv?.bot ? "bot" : "chat" });
    void added.then(() => setPattern(""), fail);
  };
  return (
    <>
      <div class="ag-ctx-breakdown" role="group" aria-label="Context use">
        {head("Context")}
        {!m ? empty("Nothing is in the context yet.") : (
          <>
            <div style={{ fontSize: "var(--fs-sm)", margin: "var(--sp-1) 0" }}>{m.estimated ? "About " : ""}{kTokens(m.used)} of {kTokens(m.window)} tokens ({Math.min(100, Math.round(m.ratio * 100))}%){m.near ? " · older messages are summarized on the next send" : ""}</div>
            {b ? (
              <>
                <div class="ag-ctx-bar" role="img" aria-label={CTX_PARTS.filter(([k]) => b[k] > 0).map(([k, l]) => `${l} ${Math.round((b[k] / total) * 100)}%`).join(", ")} style={{ display: "flex", height: 8, borderRadius: "var(--r-pill)", overflow: "hidden", background: "var(--wash)" }}>
                  {CTX_PARTS.map(([k, , color]) => b[k] > 0 && <span style={{ width: `${(b[k] / total) * 100}%`, background: color }} />)}
                </div>
                <ul class="ag-ctx-legend" style={{ listStyle: "none", padding: 0 }}>
                  {CTX_PARTS.map(([k, l, color]) => (
                    <li data-part={k} style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-meta)" }}>
                      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "var(--r-2xs)", background: color, flex: "none" }} />
                      <span style={{ flex: 1 }}>{l}</span>
                      <span class="muted num">{kTokens(b[k] ?? 0)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : empty("The breakdown shows after the next run.")}
            {conv && <Button size="sm" kind="ghost" icon="layers" disabled={locked || s.compacting} onClick={() => void c.compact()}>Summarize older messages</Button>}
          </>
        )}
      </div>
      {conv && (
        <div>
          {head("Project instructions")}
          {guide && (
            <ul aria-label="Team guidelines" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0 }}>
              <li class="ag-ctx-file">
                <Icon name="users" size={12} />
                <span style={{ flex: 1, minWidth: 0 }}>Team guidelines</span>
                <span class="muted num">by {guide.by.name}</span>
                <IconButton icon="popout" size={12} label="Open team guidelines" onClick={() => door?.guide()} />
              </li>
            </ul>
          )}
          {guide && !conv.projectContext?.files.length ? null : (conv.projectContext?.files.length ?? 0) === 0 ? (
            <>
              {empty("This chat has no project instructions.")}
              <div class="muted" style={{ fontSize: "var(--fs-meta)", marginTop: "var(--sp-05)" }}>They come from a file named AGENTS.md or .mini/AGENT.md in the project’s folder.</div>
            </>
          ) : (
            <ul aria-label="Project instruction files" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 3 }}>
              {conv.projectContext!.files.map((f) => (
                <li key={f.path} class="ag-ctx-file">
                  <Icon name="doc" size={12} />
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{f.path}</span>
                  <span class="muted num">{f.bytes.toLocaleString("en-US")} bytes · loaded {ago(f.loadedAt)}</span>
                  <IconButton icon="popout" size={12} label={`Open ${f.path} in Editor`} onClick={() => openFileAt(c, f.path, undefined, undefined, chatKinFrom(conv, s.runs))} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div>
        {head("Pinned context")}
        <div class="muted" style={{ fontSize: "var(--fs-meta)", margin: "var(--sp-1) 0 var(--sp-2)" }}>Stays in front of the model even after older messages are summarized.</div>
        {pins.length > 0 && (
          <ul class="ag-pin-list" aria-label="Pinned context" style={{ listStyle: "none", margin: "0 0 var(--sp-15)", padding: 0 }}>
            {pins.map((p) => (
              <li key={p.id} title={p.content}>
                <Icon name="pin" size={12} />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{p.label}</span>
                <IconButton icon="x" size={12} label={`Unpin ${p.label}`} disabled={locked} onClick={() => void c.unpinContext(p.id).catch(fail)} />
              </li>
            ))}
          </ul>
        )}
        {conv ? (
          <form style={{ display: "flex", gap: "var(--sp-15)" }} onSubmit={(e) => { e.preventDefault(); void addPin(String(new FormData(e.currentTarget).get("pin") ?? "")); }}>
            <input class="inp" name="pin" aria-label="Context to pin" placeholder="A fact, a path, a constraint…" value={pin} disabled={locked} onInput={(e) => { pinEdit.current++; setPin(e.currentTarget.value); }} style={{ flex: 1, minWidth: 0 }} />
            <Button size="sm" type="submit" disabled={locked || pinBusy === pinTarget || !pin.trim()}>{pinBusy === pinTarget ? "Pinning…" : "Pin"}</Button>
          </form>
        ) : empty("Send a first message to pin context to this chat.")}
      </div>
      <div>
        {head("Permission rules")}
        <div class="muted" style={{ fontSize: "var(--fs-meta)", margin: "var(--sp-1) 0 var(--sp-2)" }}>Which actions this {conv?.bot ? "bot" : "chat"} may do. Mini's own rules still apply on top.</div>
        {rules.length > 0 && (
          <ul class="ag-rule-list" aria-label="Permission rules" style={{ listStyle: "none", margin: "0 0 var(--sp-15)", padding: 0 }}>
            {rules.map((r) => (
              <li key={r.id}>
                <Pill kind={r.decision === "allow" ? "ok" : r.decision === "deny" ? "danger" : "neutral"}>{DECISION_WORDS[r.decision]}</Pill>
                <code style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontSize: "var(--fs-meta)" }}>{r.actionPattern}{r.inputPrefix ? ` (${r.inputPrefix}…)` : ""}{r.host ? ` @ ${r.host}` : ""}</code>
                <IconButton icon="x" size={12} label={`Remove rule ${r.decision} ${r.actionPattern}`} disabled={locked} onClick={() => void c.removePermissionRule(r.id).catch(fail)} />
              </li>
            ))}
          </ul>
        )}
        {shared.length > 0 && (
          <>
            <div class="muted" style={{ fontSize: "var(--fs-meta)", margin: "0 0 var(--sp-05)" }}>Every chat in this workspace</div>
            <ul class="ag-rule-list" aria-label="Workspace permission rules" style={{ listStyle: "none", margin: "0 0 var(--sp-15)", padding: 0 }}>
              {shared.map((r) => (
                <li key={r.id}>
                  <Pill kind={r.decision === "allow" ? "ok" : r.decision === "deny" ? "danger" : "neutral"}>{DECISION_WORDS[r.decision]}</Pill>
                  <code style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontSize: "var(--fs-meta)" }}>{r.actionPattern}{r.inputPrefix ? ` (${r.inputPrefix}…)` : ""}{r.host ? ` @ ${r.host}` : ""}</code>
                  <IconButton icon="x" size={12} label={`Remove workspace rule ${r.decision} ${r.actionPattern}`} disabled={locked} onClick={() => void c.removeWorkspaceRule(r.id).catch(fail)} />
                </li>
              ))}
            </ul>
          </>
        )}
        {conv && (
          <form style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); addRule(); }}>
            <select class="inp" aria-label="Applies to" value={everywhere ? "workspace" : "here"} disabled={locked} onChange={(e) => setEverywhere(e.currentTarget.value === "workspace")}>
              <option value="here">{conv.bot ? "This bot" : "This chat"}</option>
              <option value="workspace">Every chat</option>
            </select>
            <select class="inp" aria-label="Decision" value={decision} disabled={locked} onChange={(e) => setDecision(e.currentTarget.value as PermissionDecision)}>
              <option value="allow">Allow</option>
              <option value="ask">Ask</option>
              <option value="deny">Don't allow</option>
            </select>
            <input class="inp" aria-label="Action pattern" placeholder="Action, like notes.*" title="One action by its name, such as mail.send.v1, or every action of an app, such as notes.*" value={pattern} disabled={locked} onInput={(e) => setPattern(e.currentTarget.value)} style={{ flex: 1, minWidth: 80 }} />
            <Button size="sm" type="submit" disabled={locked || !pattern.trim()}>Add rule</Button>
          </form>
        )}
      </div>
    </>
  );
}

const DECISION_PILL = { allow: "ok", ask: "neutral", deny: "danger" } as const;

/** AGT-17: the permission rules that decide this run's recorded calls (ui/inspectorTabs.ts), its task yeses and lasting yeses. Read-only. */
function RulesTab({ c, s, run, conv }: { c: Controller; s: UiState; run?: Run; conv?: Conversation }) {
  const fail = (e: unknown) => c.set({ error: errText(e) });
  useEffect(() => { void c.refreshWorkspaceRules().catch(fail); }, [c]);
  const marks = useTrustMarks(c.mini?.activity, run?.id, run?.steps ?? []);
  if (!run) return empty("No run yet. The rules that applied to its steps show here.");
  const r = rulesThatMatched(run.steps, conv?.permissionRules, s.workspaceRules);
  const lines = new Map<string, { mark: import("./trustMark").TrustMark; n: number }>();
  for (const m of marks.values()) {
    const l = lines.get(m.line);
    if (l) l.n++;
    else lines.set(m.line, { mark: m, n: 1 });
  }
  const nothing = !r.matched.length && !r.recordedDenials.length && !run.grantsUsed.length && !lines.size;
  return (
    <>
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>Rules that applied in this run: the rules this {conv?.bot ? "bot" : "chat"} holds now, checked against the {r.checked} call{r.checked === 1 ? "" : "s"} the run recorded. Nothing is run again.</div>
      {nothing && empty(r.checked ? "No rule of this chat or workspace decided any of its calls. They followed the mode." : "This run made no calls a rule could apply to.")}
      {r.matched.length > 0 && (
        <ul class="ag-rule-list ag-rules-applied" aria-label="Rules that applied" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {r.matched.map((m) => (
            <li key={m.rule.id}>
              <Pill kind={DECISION_PILL[m.rule.decision]}>{DECISION_WORDS[m.rule.decision]}</Pill>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontSize: "var(--fs-meta)" }}>
                <code>{m.rule.actionPattern}{m.rule.inputPrefix ? ` (${m.rule.inputPrefix}…)` : ""}{m.rule.host ? ` @ ${m.rule.host}` : ""}</code>
                <span class="muted"> · {m.steps.length} call{m.steps.length === 1 ? "" : "s"}: {m.actions.join(", ")} · {m.from === "workspace" ? "every chat" : conv?.bot ? "this bot" : "this chat"}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {r.recordedDenials.length > 0 && (
        <div>
          {head("Stopped by a rule")}
          <ul aria-label="Calls a rule stopped" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
            {r.recordedDenials.map((d) => <li key={d.stepId} style={{ overflowWrap: "anywhere" }}>{shownMasked(d.text)}</li>)}
          </ul>
        </div>
      )}
      {run.grantsUsed.length > 0 && (
        <div>
          {head("Allowed for this task")}
          <div style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-1)", overflowWrap: "anywhere" }}>{run.grantsUsed.map((a) => a.replace(/\.v\d+$/, "")).join(", ")}</div>
        </div>
      )}
      {lines.size > 0 && (
        <div>
          {head("Your lasting yeses")}
          <ul aria-label="Trust lines this run used" style={{ listStyle: "none", margin: "var(--sp-1) 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
            {[...lines.values()].map(({ mark, n }) => (
              <li key={mark.line} style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)" }}>
                <span style={{ flex: 1 }}>{markWords(mark)} · {n} call{n === 1 ? "" : "s"}</span>
                <Button size="sm" kind="ghost" onClick={() => openView(c, { app: "core", view: "settings", params: ledgerParams(mark) })}>Open in the Trust ledger</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div class="muted" style={{ fontSize: "var(--fs-meta)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
        {r.siteUnknown > 0 && <div>{r.siteUnknown} call{r.siteUnknown === 1 ? " names" : "s name"} no site, so rules for a site were not checked against {r.siteUnknown === 1 ? "it" : "them"}.</div>}
        <div>A rule changed since the run shows as it is now. Mini's own rules are applied by Mini and are not listed here. Add or remove this chat's rules under Context.</div>
      </div>
    </>
  );
}

/** AGT-17: the agent's health from what this view already holds (ui/inspectorTabs.ts). Nothing is probed. */
function HealthTab({ s, run, conv }: { s: UiState; run?: Run; conv?: Conversation }) {
  const model = conv?.bot && conv.botModel ? conv.botModel : s.model;
  const fallbackModel = (conv?.bot && conv.botFallbackModel) || s.fallbackModel;
  const h = healthOf({ model, fallbackModel, models: s.models, providers: s.modelProviders, modelsLoaded: s.modelsLoaded, modelsError: s.modelsError, run, slots: s.slots, queuedHere: conv ? (s.queuedMessages[conv.id]?.length ?? 0) : 0, running: s.session.running });
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <b style={{ flex: 1 }}>Agent</b>
        <Pill kind={h.ok ? "ok" : "danger"}>{h.ok ? "Healthy" : "Needs a look"}</Pill>
      </div>
      <dl class="ag-health" aria-label="Health" style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content 1fr", columnGap: "var(--sp-3)", rowGap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
        {h.rows.map((r) => (<><dt class="muted">{r.label}</dt><dd style={{ margin: 0, overflowWrap: "anywhere", color: r.bad ? "var(--danger-ink)" : undefined }}>{r.value}</dd></>))}
      </dl>
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>From what this window already knows; nothing is sent to check.{conv?.bot ? " The bot's own record is under Bot." : ""}</div>
    </>
  );
}

function BotTab({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const h = conv.botHealth;
  const health = botHealth(botStanding(s, conv));
  const fail = (e: unknown) => c.set({ error: errText(e) });
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <BotFace s={s} bot={conv} size="md" />
        <b style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{conv.title}</b>
        <Pill kind={health.tone || "neutral"}>{health.label}</Pill>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{conv.botRole || "Assistant"}</div>
      {h ? (
        <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content 1fr", columnGap: "var(--sp-3)", rowGap: "var(--sp-1)", fontSize: "var(--fs-sm)" }}>
          <dt class="muted">Runs</dt><dd style={{ margin: 0 }}>{h.totalRuns} ({h.successRuns} done, {h.failedRuns} failed)</dd>
          <dt class="muted">Failures in a row</dt><dd style={{ margin: 0 }}>{h.consecutiveFailures}</dd>
          {h.lastRunAt && <><dt class="muted">Last run</dt><dd style={{ margin: 0 }}>{ago(h.lastRunAt)}</dd></>}
          {h.lastError && <><dt class="muted">Last error</dt><dd style={{ margin: 0, overflowWrap: "anywhere" }}>{h.lastError}</dd></>}
        </dl>
      ) : empty("No runs yet.")}
      {h?.circuitOpen && <div style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{h.circuitReason ?? "It failed too many times in a row and no longer runs by itself."}</div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
        <Button size="sm" icon="wand" onClick={() => c.openBotStudio(conv.id)}>Open bot settings</Button>
        {h?.circuitOpen && <Button size="sm" disabled={s.session.running} onClick={() => void c.resetBotCircuitBreaker(conv.id).catch(fail)}>Let it run again</Button>}
      </div>
    </>
  );
}

export function BackgroundTasks({ c, run }: { c: Pick<Controller, "refreshBackgroundTasks" | "set">; run: Run }) {
  const latest = useRef(run);
  latest.current = run;
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const stopping = useRef(new Set<string>());
  const [, repaint] = useState(0);
  const stopKey = (id: string) => JSON.stringify([run.id, id]);
  const stop = async (taskId: string) => {
    const key = stopKey(taskId);
    const current = () => live.current && latest.current.id === run.id;
    if (!current() || stopping.current.has(key) || !latest.current.bgTasks?.some(task => task.taskId === taskId && task.state === "running")) return;
    stopping.current.add(key);
    repaint(n => n + 1);
    try { await c.refreshBackgroundTasks(latest.current, taskId); }
    catch (e) { if (current()) c.set({ error: errText(e) }); }
    finally {
      stopping.current.delete(key);
      if (live.current) repaint(n => n + 1);
    }
  };
  const running = run.bgTasks?.some(task => task.state === "running");
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const current = () => !stopped && latest.current.id === run.id &&
      latest.current.bgTasks?.some(task => task.state === "running");
    const refresh = async () => {
      if (!current()) return;
      try { await c.refreshBackgroundTasks(latest.current); }
      catch (e) { if (current()) c.set({ error: errText(e) }); }
      if (current()) timer = setTimeout(() => void refresh(), 1000);
    };
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [run.id, running]);
  return <section class="ag-bgtasks" aria-label="Background tasks">{head("Background tasks")}{run.bgTasks?.map(task => <div key={task.taskId}>
    <div><code>{task.command}</code> · {task.state}</div>
    <pre style={{ whiteSpace: "pre-wrap", maxHeight: 150, overflow: "auto" }}>{task.tail}</pre>
    {task.state === "running" && <Button size="sm" disabled={stopping.current.has(stopKey(task.taskId))} onClick={() => void stop(task.taskId)}>
      {stopping.current.has(stopKey(task.taskId)) ? "Stopping…" : "Kill"}
    </Button>}
  </div>)}</section>;
}

/** Which edges of a tab row have a tab past them, from the tabs' own boxes: "" when every tab fits whole. Only a tab the
 *  edge actually cuts (or one wholly past it) counts, so a row whose tabs all fit never shows the overflow cue. */
export function tabRowMore(scrollLeft: number, width: number, tabs: readonly { left: number; width: number }[]): "" | "start" | "end" | "both" {
  const start = tabs.some((t) => t.left < scrollLeft - 0.5);
  const end = tabs.some((t) => t.left + t.width > scrollLeft + width + 0.5);
  return start && end ? "both" : start ? "start" : end ? "end" : "";
}

/** The room the overflow chevron takes beside the last whole tab on a cut edge: its gap (--sp-1) and its 6px box. */
export const TAB_CUE_ROOM = 10;

/** Where a scrolled tab row is cut, in px in from each edge of its box: `*Cut` is where the first tab cut by that edge
 *  begins (0 when no tab crosses it), `*Full` where the last whole tab before it ends. The row is drawn up to `*Full`
 *  and not at all past `*Cut` (agent.css, .ag-insp-tabs), so every tab it shows is whole: no stub of a cut label.
 *  On an edge that cuts a tab, `reserve` px at that edge are kept for the overflow chevron, which is drawn in the blank
 *  past the last whole tab (so it never takes width from the row, and the row never changes size when it comes). */
export function tabRowCuts(scrollLeft: number, width: number, tabs: readonly { left: number; width: number }[], reserve = 0): { startCut: number; startFull: number; endCut: number; endFull: number } {
  const start = scrollLeft, end = scrollLeft + width;
  const more = tabRowMore(scrollLeft, width, tabs);
  const endAt = more === "end" || more === "both" ? end - reserve : end;
  const startAt = more === "start" || more === "both" ? start + reserve : start;
  let endCut = 0, endFull = 0, startCut = 0, startFull = 0;
  const after = tabs.findIndex((t) => t.left + t.width > endAt + 0.5);
  const t = tabs[after];
  if (t) {
    const prev = tabs[after - 1];
    endCut = Math.max(0, end - t.left);
    endFull = Math.max(endCut, end - (prev ? prev.left + prev.width : start));
  }
  let before = -1;
  tabs.forEach((x, i) => { if (x.left < startAt - 0.5) before = i; });
  const u = tabs[before];
  if (u) {
    const next = tabs[before + 1];
    startCut = Math.max(0, u.left + u.width - start);
    startFull = Math.max(startCut, (next ? next.left : end) - start);
  }
  return { startCut, startFull, endCut, endFull };
}

/** The sections that are always tabs; the rest are rows of "More sections", and one of them is a tab while it is open. */
export const INSPECTOR_MAIN_TABS: readonly InspectorTab[] = ["run", "agents", "files", "tree", "context"];
const SECTIONS_WIDTH = 220;

/** The Inspector's "More sections" menu: the sections that are not tabs, each under its tab's name. `attention`: a quiet
 *  dot on the button, and its tooltip says why. */
function InspectorMore({ items, attention, onPick }: { items: { value: InspectorTab; name: string }[]; attention?: string | undefined; onPick: (t: InspectorTab) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!items.length) return null;
  const close = () => setAt(null);
  return (
    <span class="ag-more-wrap">
      <IconButton icon="more" size={13} label="More sections" title={attention ? `More sections (${attention})` : undefined} haspopup="menu" expanded={!!at}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          if (at) close(); else setAt({ x: Math.max(0, r.right - SECTIONS_WIDTH), y: r.bottom + 4 });
        }} />
      {attention && <span class="ag-attn-dot ag-more-dot" data-attn="" aria-hidden="true" />}
      {at && (
        <Popover x={at.x} y={at.y} width={SECTIONS_WIDTH} label="More sections" onClose={close}>
          {items.map((it) => <MenuItem key={it.value} onClick={() => { close(); onPick(it.value); }}>{it.name}</MenuItem>)}
        </Popover>
      )}
    </span>
  );
}

/** The section tabs. A row that is wider than the panel scrolls; the open tab is kept in view so it never sits cut off
 *  at the edge, and a tab the edge cuts is not drawn (its stub read as a cut word: "File", "F"). */
function InspectorTabs({ tabs, tab, onChange }: { tabs: { value: InspectorTab; label: ComponentChildren }[]; tab: InspectorTab; onChange: (t: InspectorTab) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const measure = () => {
    const row = ref.current?.parentElement;
    const list = ref.current?.querySelector<HTMLElement>(".mini-tabs");
    if (!list || !row) return;
    const boxes = Array.from(list.querySelectorAll<HTMLElement>(':scope > [role="tab"]'), (b) => ({ left: b.offsetLeft, width: b.offsetWidth }));
    // One measure decides both the mask and the chevron, from the tabs' boxes: the chevron shows only on an edge that
    // really cuts a tab, and with every tab whole the row and its underline run the full width with no cue.
    const more = tabRowMore(list.scrollLeft, list.clientWidth, boxes);
    const cuts = tabRowCuts(list.scrollLeft, list.clientWidth, boxes, TAB_CUE_ROOM);
    if (more) row.dataset.cut = more;
    else delete row.dataset.cut;
    row.style.setProperty("--ag-tabs-start-cut", `${cuts.startCut}px`);
    row.style.setProperty("--ag-tabs-start-full", `${cuts.startFull}px`);
    row.style.setProperty("--ag-tabs-end-cut", `${cuts.endCut}px`);
    row.style.setProperty("--ag-tabs-end-full", `${cuts.endFull}px`);
  };
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" }); measure(); }, [tab]);
  // Labels change (the Agents count, its dot), so the cut is measured again on every render, on scroll and on resize.
  useLayoutEffect(measure);
  useEffect(() => {
    const list = ref.current?.querySelector<HTMLElement>(".mini-tabs");
    if (!list) return;
    list.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
    ro?.observe(list);
    for (const b of list.querySelectorAll<HTMLElement>(':scope > [role="tab"]')) ro?.observe(b);
    return () => { list.removeEventListener("scroll", measure); ro?.disconnect(); };
  }, [tabs.length]);
  // `.ag-insp-tabrow` draws a quiet chevron on a side with a cut tab past it (agent.css, from `data-cut` measured above),
  // in the blank just past the last whole tab: the cut tab is not drawn, so without it nothing said there were more. It
  // is drawn by CSS, so it is neither read nor focused; the arrow keys already move through every tab. With every tab
  // whole there is no chevron, and as it is laid over the row, it never takes room from the tabs.
  return (
    <div class="ag-insp-tabrow">
      <div ref={ref} class="ag-insp-tabs" style={{ flex: 1, minWidth: 0, overflowX: "auto" }}>
        <Tabs label="Inspector sections" items={tabs} value={tab} onChange={onChange} />
      </div>
    </div>
  );
}

/** The inspector: a column beside the thread, or (`sheet`) a panel over it on a narrow screen. */
export function Inspector({ c, s, sheet }: { c: Controller; s: UiState; sheet?: boolean }) {
  const visit = useRef(0);
  const restorePending = useRef(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  // Another section picked: its content settles into the body (the body stays, so its scroll and the tabs do not move).
  const body = useRef<HTMLDivElement>(null);
  useSettle(body, s.inspectorTab, SETTLE_SM);
  // Over the thread (`sheet`) it takes the keyboard when the keyboard opened it. Closed from inside, the keyboard goes back
  // to where it was, or to the header's Details button.
  const panel = useRef<HTMLElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const shown = !!s.inspectorOpen;
  useEffect(() => {
    const el = panel.current;
    const from = document.activeElement;
    if (!shown || !el) return;
    if (from instanceof HTMLElement && from !== document.body && !el.contains(from)) {
      cameFrom.current = from;
      if (sheet && document.hasFocus()) el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
    return () => {
      if (!el.contains(document.activeElement)) return;
      const back = cameFrom.current;
      (back?.isConnected ? back : document.querySelector<HTMLElement>('.ag-topbar [aria-label="Details"]') ?? messageBox())?.focus({ preventScroll: true });
    };
  }, [shown, sheet]);
  if (!s.inspectorOpen) return null;
  const conv = s.conv;
  const runId = inspectorRunId(s);
  const run = runId ? s.runs[runId] : undefined;
  // The tab is there whenever the controller has run health, on or off: the off tab carries the Clear action.
  const hasHealth = typeof c.healthOn === "function";
  const open = s.health?.on === false ? 0 : (s.health?.issues.filter((i) => i.group === "open").length ?? 0);
  // The Agents tab lists the sub-agents of the run a card or chip pointed at (a run of this chat), else the open run's.
  const pointed = s.agentFocus ? s.runs[s.agentFocus.runId] : undefined;
  const agentsRun = pointed && pointed.conversationId === conv?.id ? pointed : run;
  // The tab counts the rows the list shows (the run it lists); who waits on you is a dot beside the count, said aloud.
  const agentCounts = familyCounts(runFamily(s, agentsRun, Date.now()));
  const agentsName = agentsTabLabel(agentCounts);
  const agentsWaiting = agentsTabWaiting(agentCounts);
  const agentsLabel = agentsWaiting
    ? <>{agentsName}<span class="ag-attn-dot ag-tab-attn" data-attn="" aria-hidden="true" style={{ display: "inline-block", verticalAlign: "middle", marginInlineStart: "var(--sp-15)" }} /><span class="visually-hidden">{`, ${agentsWaiting}`}</span></>
    : agentsName;
  const tabs: { value: InspectorTab; label: ComponentChildren; name?: string }[] = [{ value: "run", label: "Run" }, { value: "agents", label: agentsLabel, name: agentsWaiting ? `${agentsName}, ${agentsWaiting}` : agentsName }, { value: "plan", label: "Plan" }, { value: "files", label: "Changes" }, { value: "tree", label: "Files" }, { value: "timeline", label: "Timeline" }, { value: "context", label: "Context" }, ...(hasHealth ? [{ value: "issues" as const, label: issuesTabLabel(open) }] : []), { value: "rules", label: "Rules" }, { value: "health", label: "Health" }, ...(conv?.bot ? [{ value: "bot" as const, label: "Bot" }] : [])];
  const tab = tabs.some((t) => t.value === s.inspectorTab) ? s.inspectorTab : "run";
  // Run, Agents, Changes, Files and Context are tabs; the other sections wait under "More sections" until one is opened.
  const shownTabs = tabs.filter((t) => INSPECTOR_MAIN_TABS.includes(t.value) || t.value === tab);
  const moreSections = tabs.filter((t) => !shownTabs.includes(t)).map((t) => ({ value: t.value, name: t.name ?? (typeof t.label === "string" ? t.label : t.value) }));
  const openTab = tabs.find((t) => t.value === tab);
  const panelName = openTab?.name ?? (typeof openTab?.label === "string" ? openTab.label : "Inspector content");
  const visitId = visit.current;
  const close = () => { visit.current++; c.toggleInspector(false); };
  const scope = checkpointScope(c);
  const reviewKey = JSON.stringify([conv?.id, runId, scope]);
  const currentVisit = () => visit.current === visitId && c.state.inspectorOpen && c.state.inspectorTab === tab
    && c.state.conv?.id === conv?.id && checkpointScope(c) === scope;
  const current = () => currentVisit() && inspectorRunId(c.state) === runId;
  const actions: CheckpointActions = {
    current,
    claim() {
      if (restorePending.current || !current() || c.state.session.running) return false;
      restorePending.current = true;
      setRestoreBusy(true);
      return true;
    },
    release() { restorePending.current = false; setRestoreBusy(false); },
    busy:restoreBusy,
  };
  // Round two hundred and thirty: every step the Inspector shows (its title, line, input, output and diff, the Agents
  // tab's step lists included) shows a card or routing number masked (`NumbersMasked`); the steps are unchanged.
  return (
    <NumbersMasked.Provider value={true}>
      {sheet && <div class="ag-list-scrim" aria-hidden="true" style={{ display: "block" }} onClick={close} />}
      <aside ref={panel} class={`ag-inspector${sheet ? " ag-inspector-sheet" : ""}`} aria-label="Inspector" data-mini-region="inspector" data-mini-region-label="Inspector" onKeyDown={(e) => { if (e.key === "Escape" && sheet) { e.stopPropagation(); close(); } }}>
        <div class="ag-insp-head" data-mini-region="inspector/tabs" data-mini-region-label="Inspector tabs" style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", padding: "var(--sp-15) var(--sp-2) 0 var(--sp-25)", flex: "none" }}>
          <InspectorTabs tabs={shownTabs} tab={tab} onChange={(t) => { if (t !== tab) visit.current++; c.toggleInspector(true, t); }} />
          <InspectorMore items={moreSections} attention={open > 0 && tab !== "issues" ? issuesTabLabel(open) : undefined} onPick={(t) => { if (t !== tab) visit.current++; c.toggleInspector(true, t); }} />
          <IconButton icon="x" size={13} label="Close inspector" onClick={close} />
        </div>
        <div ref={body} class="ag-inspector-body" data-mini-region="inspector/body" data-mini-region-label="Inspector content" role="tabpanel" aria-label={panelName}>
          {run?.bgTasks?.length ? <BackgroundTasks c={c} run={run} /> : null}
          {tab === "run" ? <RunTab key={reviewKey} c={c} s={s} run={run} conv={conv} actions={actions} /> : tab === "agents" ? (
            <>
              {agentsRun && runId && agentsRun.id !== runId && (
                <div class="ag-agents-earlier" role="note">
                  <span>Sub-agents of an earlier run.</span>
                  {run ? <LinkButton onClick={() => c.set({ agentFocus: undefined })}>Show the latest run</LinkButton>
                    : <span>The latest run’s details aren’t available.</span>}
                </div>
              )}
              <AgentsPanel key={agentsRun?.id} c={c} s={s} run={agentsRun} />
            </>
          ) : tab === "plan" ? <PlanTab c={c} s={s} conv={conv} /> : tab === "files" ? (
            // One place for what changed: the repository as git sees it (staged, unstaged, against the base), then the edits of this run.
            <>
              {c.mini.git ? <ChangesPane c={c} s={s} /> : null}
              {c.mini.git && <div class="ag-changes-sep" aria-hidden="true" />}
              <FilesTab key={reviewKey} c={c} s={s} run={run} conv={conv} actions={actions} />
            </>
          ) : tab === "tree" ? <FilesTree c={c} /> : tab === "timeline" ? <TimelinePane c={c} s={s} /> : tab === "context" ? <ContextTab c={c} s={s} conv={conv} scope={scope} currentVisit={currentVisit} /> : tab === "rules" ? <RulesTab c={c} s={s} run={run} conv={conv} /> : tab === "health" ? <HealthTab s={s} run={run} conv={conv} /> : tab === "issues" ? <IssuesTab c={c} s={s} /> : conv ? <BotTab c={c} s={s} conv={conv} /> : null}
        </div>
      </aside>
    </NumbersMasked.Provider>
  );
}
