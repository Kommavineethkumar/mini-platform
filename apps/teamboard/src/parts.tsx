import type { ComponentChildren, JSX, RefObject } from "preact";
import { Avatar, Button, EmptyPanel, Icon, Pill, toneOf, useKeepFocus } from "@mini/kit";
import "@mini/kit/src/parts/homeApp.css";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { assigneeKind, assigneeName, labelKind, workLabel, workTone } from "./core";
import type { Task, TaskWork } from "./core";
import { callInstalled } from "./installed";
import { blockedByServer, openBlockers } from "./triage";

/** A label of a task. One that means something (Bug, Waiting, Done) has that colour; any other has one of its own, the same everywhere. */
export function LabelPill({ label }: { label: string }) {
  const kind = labelKind(label);
  return kind === "neutral" ? <span class="t-tag mini-tone" data-tone={toneOf(label)}>{label}</span> : <Pill kind={kind}>{label}</Pill>;
}

export function AssigneeMark({ task, size = 20 }: { task: Pick<Task, "assignee" | "assigneeLabel">; size?: number }) {
  const kind = assigneeKind(task);
  if (!kind) return <span class="no-assignee" style={{ width: size, height: size }} title="Unassigned" aria-hidden="true" />;
  if (kind !== "user") return <span class="agent-av" style={{ width: size, height: size }} title={`${kind === "bot" ? "Bot" : "Agent"}: ${assigneeName(task)}`} aria-hidden="true"><Icon name="agent" size={Math.round(size * 0.6)} /></span>;
  return <Avatar name={assigneeName(task)} size={size} />;
}

/** Ref callback that focuses an element when it appears. (The `autofocus` attribute is blocked inside the app's sandboxed frame.) */
export const focusOnMount = (el: HTMLElement | null): void => { if (el) el.focus({ preventScroll: false }); };

const clip = (s: string, n = 28): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The search or the filters leave nothing: one line and the one step that brings the tasks back, the same in every view. */
export const NoMatches = ({ words = "No tasks match these filters.", onShowAll }: { words?: string; onShowAll?: () => void }) =>
  <EmptyPanel size="compact" icon="search" class="tb-nomatch" title={words} actions={onShowAll && <Button size="sm" onClick={onShowAll}>Show all tasks</Button>} />;

/** A crisp "Blocked" pill when the portal says the task is held up. A task only labelled "blocked" already shows that label. */
export function BlockedPill({ task }: { task: Pick<Task, "blocked" | "blockedBy"> }) {
  if (!blockedByServer(task)) return null;
  const open = openBlockers(task);
  // names what it waits on, so "why can't this start?" is answered on the card itself (hidden blockers stay unnamed)
  const why = open.length ? `Waiting on: ${open.map((b) => b.title).join(", ")}` : "Waiting on work you cannot see";
  return <span class="blocked-pill" title={why}><Pill kind="danger" icon="lock"><span class="ell">{open.length === 1 ? `Blocked by ${clip(open[0].title)}` : open.length ? `Blocked by ${open.length}` : "Blocked"}</span></Pill></span>;
}

/** "High risk" on a card, and where its approval stands. Low and medium risk draw nothing: only the exception is worth a pill. */
export function RiskPills({ task, personal = false }: { task: Pick<Task, "risk" | "approvalStatus">; personal?: boolean }) {
  if (task.risk !== "high") return null;
  const a = task.approvalStatus;
  return (
    <>
      <Pill kind="danger" icon="warn">High risk</Pill>
      {!personal && a === "pending" && <Pill kind="warn" icon="clock">Approval pending</Pill>}
      {!personal && a === "approved" && <Pill kind="ok" icon="check">Approved</Pill>}
      {!personal && a === "rejected" && <Pill kind="danger" icon="x">Sent back</Pill>}
    </>
  );
}

/** Where a bot's work on the task is (queued, working, waiting for its owner, done, failed). */
export function WorkPill({ work }: { work: TaskWork }) {
  const label = workLabel(work);
  return label ? <span class="t-work"><Pill kind={workTone(work)} icon="agent">{label}</Pill></span> : null;
}

/** The milestone a task belongs to, small and quiet. */
export function MilestoneBadge({ title }: { title: string | null | undefined }) {
  if (!title) return null;
  return <span class="t-ms" title={`Milestone: ${title}`}><Icon name="flag" size={12} /><span class="ell"><span class="sr-only">Milestone </span>{title}</span></span>;
}

export function botRunLabel(status: string): string {
  return status === "waiting" ? "Needs approval" : status === "running" ? "Working" : status === "done" ? "Done" : status;
}

type RunSnap = { id: string; status: string };
const RUNS_TTL_MS = 2_000;
let runsCache: { at: number; promise: Promise<RunSnap[]> } | null = null;
const botRunListeners = new Map<string, Set<() => void>>();

function listAgentRuns(force = false): Promise<RunSnap[]> {
  const now = Date.now();
  if (!force && runsCache && now - runsCache.at < RUNS_TTL_MS) return runsCache.promise;
  const promise = callInstalled<{ runs?: RunSnap[] }>("agent.runs.list.v1", { limit: 100 })
    .then((r) => r?.runs ?? [])
    .catch((e) => { runsCache = null; throw e; });
  runsCache = { at: now, promise };
  return promise;
}

export function notifyBotRun(taskId: string): void {
  runsCache = null;
  botRunListeners.get(taskId)?.forEach((fn) => fn());
}

const RUN_POLL_MS = 10_000;
const isActiveRun = (status: string): boolean => status === "running" || status === "waiting";

export function BotRun({ taskId }: { taskId: string }) {
  const [run, setRun] = useState<RunSnap | null>(null);
  useEffect(() => {
    let live = true;
    let loadGeneration = 0;
    let timer = 0;
    let active = false; // the last status we saw is still moving, so a poll is owed
    let miniShown = true; // the shell reports changes; the document covers a pane that starts hidden
    const isShown = () => miniShown && document.visibilityState === "visible";
    let shown = isShown();
    const load = async (force = false) => {
      const ticket = ++loadGeneration;
      const current = () => live && ticket === loadGeneration;
      window.clearTimeout(timer);
      active = false;
      try {
        const saved = await mini.kv.get(`bot-run:${taskId}`) as { runId?: string } | null;
        if (!current()) return;
        if (!saved?.runId) { setRun(null); return; }
        const runs = await listAgentRuns(force);
        const next = runs.find((r) => r.id === saved.runId) ?? { id: saved.runId, status: "unknown" };
        if (!current()) return;
        setRun(next);
        active = isActiveRun(next.status);
        // a hidden view does not poll: it refreshes once when it is shown again
        if (active && shown) { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), RUN_POLL_MS); }
      } catch { /* Agent may be unavailable. */ }
    };
    const syncShown = () => {
      const now = isShown();
      if (now === shown) return;
      shown = now;
      if (!now) window.clearTimeout(timer);
      else if (active) void load(); // not forced: badges resuming together share one run-list request
    };
    const wake = () => void load(true);
    const offVisibility = mini.on("visibility", (visible) => { miniShown = !!visible; syncShown(); });
    document.addEventListener("visibilitychange", syncShown);
    let set = botRunListeners.get(taskId);
    if (!set) { set = new Set(); botRunListeners.set(taskId, set); }
    set.add(wake);
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
      offVisibility();
      document.removeEventListener("visibilitychange", syncShown);
      set?.delete(wake);
      if (set && !set.size) botRunListeners.delete(taskId);
    };
  }, [taskId]);
  if (!run) return null;
  const label = botRunLabel(run.status);
  return <button type="button" class="bot-run" aria-label={`View Bot Run: ${label}`} onClick={(e) => { e.stopPropagation(); mini.ui.openView({ app: "dev.mini.agent", view: "run", params: { runId: run.id } }); }}>Bot · {label} · View Bot Run</button>;
}

/** Done out of total, with a thin bar. The bar grows with `transform`, never with layout. */
export function ProgressMark({ done, total }: { done: number; total: number }) {
  if (total <= 0) return <span class="ms-prog muted">No tasks yet</span>;
  const frac = Math.min(1, done / total);
  return (
    <span class="ms-prog" role="img" aria-label={`${done} of ${total} tasks done`}>
      <span class="num">{done}/{total}</span>
      <span class="ms-bar" aria-hidden="true"><i style={{ transform: `scaleX(${frac})` }} /></span>
    </span>
  );
}

/** A mention's words with each `@{id}` as the person's name, never the raw id. */
export function MentionText({ text, people, mark }: { text: string; people: readonly { id: string; name: string }[]; /** Draws the words between them (LinkedText.tsx). */ mark?: (words: string) => ComponentChildren }) {
  return <>{text.split(/(@\{[^}]+\})/).map((part, i) => {
    const id = /^@\{(?:user:)?([^}]+)\}$/.exec(part)?.[1];
    return id ? <span key={i} class="tb-in-mention">@{people.find((p) => p.id === id)?.name ?? "someone"}</span> : mark ? mark(part) : part;
  })}</>;
}

/** A box that keeps the keyboard when the control it was on goes: on to the one beside it. Not around a dialog, which looks after its own. */
export function KeepsFocus({ box, ...rest }: Omit<JSX.HTMLAttributes<HTMLDivElement>, "ref"> & { box: RefObject<HTMLDivElement> }) {
  useKeepFocus(box);
  return <div {...rest} ref={box} />;
}
