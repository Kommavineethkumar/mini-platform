// Prompt 23: a small same-project task graph.
//
// A graph is a handful of nodes with explicit dependencies. Three kinds:
//   - `read`   : read-only work (mode `read`, only the project's own `sideEffect: "none"` actions, no web/browser/net);
//                nodes whose dependencies are met run in parallel (bounded by MAX_FANOUT_CONCURRENCY);
//   - `review` : a human decision. It never runs; it waits for `decide(graph, id, "approve" | "reject")`;
//   - `apply`  : the proposed change. It must depend (directly or through other nodes) on a `review` node, so nothing
//                is applied before a person approved it. It runs in mode `ask` (every write still goes through the
//                guard's permission prompt) with only the project's `none`/`local` actions: never external, destructive
//                or web actions.
//
// Each node has exactly one durable status, saved under `K_GRAPH(id)` after every transition. A read or apply node runs
// as a Prompt 12 child job of the chat turn that proposed the graph (`ChildJobs` + `runChildTurn`): it keeps the id of
// its job and of its own durable run. A failed or stopped apply is not proof that the workspace was untouched;
// keep its worker record but report the outcome as unknown. Read-only work can be retried after an error or stop,
// and completed nodes are never rerun.
import { ChildJobs } from "./child-jobs";
import { deepCopy } from "./copy";
import { updateKvAtomic } from "./store";
import { RunGuard, WEB_ACTION } from "./guard";
import { MAX_FANOUT_CONCURRENCY, runChildTurn, type SubAgentSpec } from "./subagents";
import type { ActionInfo, AgentPlatform, ChildJob, KvStore, Run, RunOptions } from "./types";
import type { TurnInput, TurnResult } from "./loop";

export const MAX_GRAPH_NODES = 8;
export const MAX_NODE_ATTEMPTS = 3;
export const GRAPH_HEARTBEAT_MS = 10_000;
export const GRAPH_STALE_MS = 30_000;
export const K_GRAPH = (id: string) => `task-graph:${id}`;

export type NodeKind = "read" | "review" | "apply";
export type NodeStatus =
  /** Not started; waiting for its dependencies (or for the graph to be run). */
  | "pending"
  | "running"
  | "done"
  /** The read-only run failed (a child job's `error`); can be retried. */
  | "error"
  /** Stopped by a person while running; can be retried. */
  | "stopped"
  /** Was running when its owner went away (restart, crash); can be retried. */
  | "interrupted"
  /** An apply worker may already have changed something; never offer a blind retry. */
  | "outcome_unknown"
  /** A review node whose dependencies are met: waiting for a person. */
  | "awaiting_decision"
  | "approved"
  | "rejected"
  /** Will not run: a review it depends on was rejected. */
  | "skipped";

type RetriedReadStatus = Extract<NodeStatus, "error" | "stopped" | "interrupted">;

export interface GraphNode {
  id: string;
  title: string;
  kind: NodeKind;
  /** What the node's agent is told (read/apply), or what the person is asked to decide (review). */
  task: string;
  dependsOn: string[];
  status: NodeStatus;
  attempts: number;
  /** Recorded plan states of manually retried reads, in attempt order. Null means no saved state. */
  priorReadOutcomes?: (RetriedReadStatus | null)[];
  /** The node's latest Prompt 12 child job on the owner run (`Run.childJobs`). */
  childJobId?: string;
  /** The node's latest durable run. */
  runId?: string;
  /** The run's report (read/apply), trimmed. */
  result?: string;
  error?: string;
  decidedAt?: number;
  startedAt?: number;
  endedAt?: number;
}

export interface TaskGraph {
  id: string;
  title: string;
  nodes: GraphNode[];
  createdAt: number;
  updatedAt: number;
  /** The run (chat turn) that proposed the graph, when there is one. */
  fromRunId?: string;
  /** Kept on the same atomic record as progress so another pane cannot rewrite a live graph. */
  owner?: { token: string; heartbeatAt: number };
  /** A parked review. A reserved Portal send stays fenced until its outcome is known. */
  handoffDraft?: { id: string; reviewId: string; parkedAt: number; scope?: HandoffScope; offering?: { to: string; attempt: string; state: "prepared" | "dispatching" } };
}

export interface HandoffScope { account: string; workspace: string; org: string; project: string }

const MAX_RESULT_CHARS = 4000;
const SETTLED: readonly NodeStatus[] = ["done", "approved"];
const RETRYABLE: readonly NodeStatus[] = ["error", "stopped", "interrupted"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

// ---------------------------------------------------------------- parse and validate

/** Build a draft graph from `{title, nodes: [{id, title, kind, task, dependsOn}]}`, or say what is wrong in plain words. */
export function parseGraph(input: unknown, o: { now: number; newId: (prefix: string) => string; fromRunId?: string }): { graph: TaskGraph } | { error: string } {
  if (!isRecord(input)) return { error: "A task graph needs {title, nodes}." };
  const title = line(input.title, 200);
  if (!title) return { error: "title is required." };
  if (!Array.isArray(input.nodes) || !input.nodes.length) return { error: "nodes must be a non-empty list." };
  if (input.nodes.length > MAX_GRAPH_NODES) return { error: `A task graph has at most ${MAX_GRAPH_NODES} nodes.` };
  const nodes: GraphNode[] = [];
  for (const raw of input.nodes) {
    if (!isRecord(raw)) return { error: "Each node needs {id, title, kind, task}." };
    const id = line(raw.id, 40);
    const nodeTitle = line(raw.title, 200);
    const task = typeof raw.task === "string" ? raw.task.trim().slice(0, 4000) : "";
    const kind = raw.kind;
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return { error: `Node id "${id}" must be letters, digits, "-" or "_".` };
    if (!nodeTitle || !task) return { error: `Node ${id} needs a title and a task.` };
    if (kind !== "read" && kind !== "review" && kind !== "apply") return { error: `Node ${id}: kind must be read, review or apply.` };
    if (nodes.some((n) => n.id === id)) return { error: `Node id ${id} is used twice.` };
    const deps = Array.isArray(raw.dependsOn) ? [...new Set(raw.dependsOn.filter((d): d is string => typeof d === "string"))] : [];
    nodes.push({ id, title: nodeTitle, kind, task, dependsOn: deps, status: "pending", attempts: 0 });
  }
  const problem = validateGraph(nodes);
  if (problem) return { error: problem };
  return { graph: { id: o.newId("graph"), title, nodes, createdAt: o.now, updatedAt: o.now, ...(o.fromRunId ? { fromRunId: o.fromRunId } : {}) } };
}

/** Dependencies exist, there is no cycle, and every apply node sits behind a review node. */
export function validateGraph(nodes: readonly GraphNode[]): string | undefined {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) for (const d of n.dependsOn) {
    if (d === n.id) return `Node ${n.id} cannot depend on itself.`;
    if (!byId.has(d)) return `Node ${n.id} depends on ${d}, which is not in the graph.`;
  }
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 2) return true;
    if (state.get(id) === 1) return false;
    state.set(id, 1);
    for (const d of byId.get(id)!.dependsOn) if (!visit(d)) return false;
    state.set(id, 2);
    return true;
  };
  for (const n of nodes) if (!visit(n.id)) return `The dependencies loop back on themselves around ${n.id}.`;
  for (const n of nodes) if (n.kind === "apply" && !ancestors(nodes, n.id).some((a) => byId.get(a)!.kind === "review")) {
    return `Apply node ${n.id} must depend on a review node, so a person approves the change before it is applied.`;
  }
  return undefined;
}

function ancestors(nodes: readonly GraphNode[], id: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const stack = [...(byId.get(id)?.dependsOn ?? [])];
  while (stack.length) {
    const d = stack.pop()!;
    if (seen.has(d)) continue;
    seen.add(d);
    stack.push(...(byId.get(d)?.dependsOn ?? []));
  }
  return [...seen];
}

// ---------------------------------------------------------------- persistence

export async function saveGraph(store: KvStore, graph: TaskGraph, now = Date.now()): Promise<void> {
  graph.updatedAt = now;
  await store.set(K_GRAPH(graph.id), graph);
}

const UNKNOWN_APPLY = "This apply step may already have changed the workspace. Check the result before planning any new work.";

function uncertainApply(node: GraphNode): boolean {
  return node.kind === "apply" && (node.status === "outcome_unknown" || node.status === "running"
    || node.status === "interrupted" || node.status === "error" || (node.status === "stopped" && !!(node.childJobId || node.runId)));
}

function interrupted(g: TaskGraph): TaskGraph | undefined {
  if (g.owner) return undefined;
  let changed = false;
  const nodes = g.nodes.map((n): GraphNode => {
    if (n.status !== "outcome_unknown" && uncertainApply(n)) {
      changed = true;
      return { ...n, status: "outcome_unknown", error: UNKNOWN_APPLY };
    }
    if (n.status !== "running") return n;
    changed = true;
    return { ...n, status: "interrupted", error: "The app stopped while this was running. Retry it to run it again." };
  });
  return changed ? { ...g, nodes } : undefined;
}

/** Show live owner progress without repairing it. Unowned legacy records use the previous restart behavior. */
export async function loadGraph(store: KvStore, id: string, options?: { readOnly: boolean }): Promise<TaskGraph | undefined> {
  const key = K_GRAPH(id);
  const observed = await store.get<TaskGraph>(key);
  if (!observed) return undefined;
  const repair = interrupted(observed);
  if (!repair) return observed;
  if (options?.readOnly || !store.compareExchange) return repair; // Passive observation never rewrites the stored record.
  return updateKvAtomic<TaskGraph>(store, key, (g) => (g ? interrupted(g) : undefined));
}

function requireIdle(g: TaskGraph | undefined, now: number): TaskGraph {
  if (!g) throw new Error("This task graph is no longer stored.");
  if (g.owner) throw new Error(now - g.owner.heartbeatAt > GRAPH_STALE_MS
    ? "The previous pane stopped reporting. Its outcome must be checked before any new work starts."
    : "This plan is running in another pane.");
  if (g.handoffDraft) throw new Error("This plan is parked for a handoff. Return to local review before changing or running it.");
  return interrupted(g) ?? g;
}

function requireReviewedIdle(live: TaskGraph | undefined, now: number, shown?: TaskGraph): TaskGraph {
  const idle = requireIdle(live, now);
  if (shown && !sameGraph(idle, shown)) throw new Error("The plan changed in another pane. Refresh and review it before continuing.");
  return idle;
}

/** Claim an idle graph. A user action supplies the exact displayed version; no time-based takeover. */
export async function claimGraph(store: KvStore, id: string, token: string, now = Date.now(), shown?: TaskGraph): Promise<TaskGraph> {
  const g = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => ({
    ...requireReviewedIdle(live, now, shown), owner: { token, heartbeatAt: now },
  }));
  if (!g) throw new Error("This task graph is no longer stored.");
  return g;
}

export async function editIdleGraph(
  store: KvStore, id: string, change: (graph: TaskGraph) => void, now = Date.now(), shown?: TaskGraph,
): Promise<TaskGraph> {
  const g = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    const next = deepCopy(requireReviewedIdle(live, now, shown));
    change(next);
    next.updatedAt = now;
    return next;
  });
  if (!g) throw new Error("This task graph is no longer stored.");
  return g;
}

/** A safe park point: precisely one decision is waiting and no work is ready, running, or unresolved. */
export function handoffReview(graph: TaskGraph): GraphNode | undefined {
  if (!graph.fromRunId || graph.owner || graph.handoffDraft
    || graph.nodes.some((n) => n.status === "running" || RETRYABLE.includes(n.status)) || readyNodes(graph).length) return undefined;
  const reviews = graph.nodes.filter((n) => n.kind === "review" && n.status === "awaiting_decision");
  return reviews.length === 1 ? reviews[0] : undefined;
}

// A host can reorder JSON keys in storage; field order is not a change in the reviewed graph.
export const sameGraph = (a: TaskGraph, b: TaskGraph): boolean => {
  const canonical = (g: TaskGraph) => JSON.stringify(g, (_key, value) => isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value);
  return canonical(a) === canonical(b);
};

export async function parkGraphForHandoff(store: KvStore, shown: TaskGraph, reviewId: string, draftId: string, now = Date.now(), scope?: HandoffScope): Promise<TaskGraph> {
  const parked = await updateKvAtomic<TaskGraph>(store, K_GRAPH(shown.id), (live) => {
    const before = requireIdle(live, now);
    if (!sameGraph(before, shown) || handoffReview(before)?.id !== reviewId) {
      throw new Error("The plan changed or has unfinished work. Reopen its waiting review before parking it.");
    }
    return { ...before, updatedAt: now, handoffDraft: { id: draftId, reviewId, parkedAt: now, ...(scope ? { scope } : {}) } };
  });
  if (!parked) throw new Error("This task graph is no longer stored.");
  return parked;
}

export async function returnGraphToReview(store: KvStore, id: string, draftId: string, now = Date.now()): Promise<TaskGraph> {
  const returned = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    if (!live || live.owner || live.handoffDraft?.id !== draftId) throw new Error("This parked draft changed. Reopen the plan before returning to review.");
    if (live.handoffDraft.offering) throw new Error("Check Portal before returning this offered plan to local review.");
    const next = { ...live, updatedAt: now };
    delete next.handoffDraft;
    return next;
  });
  if (!returned) throw new Error("This task graph is no longer stored.");
  return returned;
}

/** Reserve the send before any Portal call. A competing pane cannot send or cancel this draft. */
export async function reserveHandoffOffer(store: KvStore, id: string, draftId: string, to: string, attempt: string): Promise<TaskGraph> {
  const graph = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    const draft = live?.handoffDraft;
    if (!live || live.owner || draft?.id !== draftId || !draft.scope || draft.offering) {
      throw new Error("The parked draft changed or a send was already reserved. Refresh the plan before offering it.");
    }
    return { ...live, updatedAt: Date.now(), handoffDraft: { ...draft, offering: { to, attempt, state: "prepared" } } };
  });
  if (!graph) throw new Error("This task graph is no longer stored.");
  return graph;
}

/** Fence an offer before its first request; a reopened view may clear an undispatched preparation. */
export async function dispatchHandoffOffer(store: KvStore, id: string, draftId: string, attempt: string): Promise<TaskGraph> {
  const graph = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    const draft = live?.handoffDraft;
    if (!live || live.owner || draft?.id !== draftId || draft.offering?.attempt !== attempt || draft.offering.state !== "prepared") {
      throw new Error("This offer preparation changed. No request was sent.");
    }
    return { ...live, updatedAt: Date.now(), handoffDraft: { ...draft, offering: { ...draft.offering, state: "dispatching" } } };
  });
  if (!graph) throw new Error("This task graph is no longer stored.");
  return graph;
}

/** Only the caller that verified this exact attempt may clear it. Return still does not run anything. */
export async function closeHandoffOffer(store: KvStore, id: string, draftId: string, attempt: string, state: "prepared" | "dispatching", returnToReview: boolean): Promise<TaskGraph> {
  const graph = await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    const draft = live?.handoffDraft;
    if (!live || live.owner || draft?.id !== draftId || draft.offering?.attempt !== attempt || draft.offering.state !== state) throw new Error("The parked offer changed. Refresh the plan.");
    const next = { ...live, updatedAt: Date.now() };
    if (returnToReview) delete next.handoffDraft;
    else { next.handoffDraft = { ...draft }; delete next.handoffDraft.offering; }
    return next;
  });
  if (!graph) throw new Error("This task graph is no longer stored.");
  return graph;
}

/** Refresh the heartbeat or publish the runner's full graph, but only while this token is the durable owner. */
export async function writeGraphOwner(store: KvStore, id: string, token: string, graph?: TaskGraph, now = Date.now()): Promise<void> {
  await updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    if (!live || live.owner?.token !== token) throw new Error("This pane no longer owns the graph.");
    return { ...(graph ?? live), ...(graph ? { updatedAt: now } : {}), owner: { token, heartbeatAt: now } };
  });
}

/** Drop the claim after work settles. If progress still says running, leave it for reconciliation. */
export async function releaseGraphOwner(store: KvStore, id: string, token: string): Promise<TaskGraph | undefined> {
  return updateKvAtomic<TaskGraph>(store, K_GRAPH(id), (live) => {
    if (!live || live.owner?.token !== token || live.nodes.some((n) => n.status === "running")) return undefined;
    const next = { ...live };
    delete next.owner;
    return next;
  });
}

export interface GraphRecovery {
  steps: { id: string; title: string; kind: "read" | "apply"; evidence: "done" | "error" | "stopped" | "unknown" | "no_start_record" }[];
}

/** A live owner still has the latest state. Otherwise we can inspect expiry or a settled but uncertain apply. */
export function canInspectGraphRecovery(graph: TaskGraph, now = Date.now()): boolean {
  if (graph.owner) return now - graph.owner.heartbeatAt > GRAPH_STALE_MS;
  return graph.nodes.some(uncertainApply);
}

/** Read exact worker records, without opening their text, rewriting the graph or assuming side effects landed. */
export async function inspectGraphRecovery(store: KvStore, id: string, now = Date.now()): Promise<GraphRecovery> {
  const graph = await store.get<TaskGraph>(K_GRAPH(id));
  if (!graph || !canInspectGraphRecovery(graph, now)) throw new Error("The plan changed or its pane is still reporting. Refresh the plan first.");
  const parent = graph.fromRunId ? await store.get<Run>(`run:${graph.fromRunId}`) : undefined;
  const steps: GraphRecovery["steps"] = [];
  for (const node of graph.nodes) {
    if (node.kind === "review") continue;
    let evidence: GraphRecovery["steps"][number]["evidence"] = "unknown";
    const job = parent?.id === graph.fromRunId ? parent?.childJobs?.find((j) => j.id === node.childJobId) : undefined;
    if (node.status === "pending" && !node.attempts && !node.childJobId && !node.runId) evidence = "no_start_record";
    if (job?.runId && job.runId === node.runId && parent && job.parentRunId === parent.id && job.endedAt !== undefined && job.state !== "running") {
      const worker = await store.get<Run>(`run:${job.runId}`);
      if (worker?.id === job.runId && worker.parentRunId === parent.id && worker.parentStepId === `graph:${id}:${node.id}` && worker.status === job.state) {
        evidence = job.state;
      }
    }
    steps.push({ id: node.id, title: node.title, kind: node.kind, evidence });
  }
  const current = await store.get<TaskGraph>(K_GRAPH(id));
  if (JSON.stringify(graph) !== JSON.stringify(current)) throw new Error("The plan changed during this check. Refresh and check again.");
  return { steps };
}

// ---------------------------------------------------------------- person's actions

/** Put a failed, stopped or interrupted node back in line. Completed nodes are never touched. */
export function canRetryNode(node: GraphNode): boolean {
  return !uncertainApply(node) && RETRYABLE.includes(node.status);
}

function isRetriedReadStatus(status: unknown): status is RetriedReadStatus {
  return RETRYABLE.some(candidate => candidate === status);
}

/** A pending retry still counts the previous attempt; the next reservation increments the count. */
export function earlierReadOutcomes(n: GraphNode): (RetriedReadStatus | null)[] {
  if (n.kind !== "read" || !Number.isInteger(n.attempts)) return [];
  const count = Math.min(MAX_NODE_ATTEMPTS - 1, n.attempts - (n.status === "pending" ? 0 : 1));
  if (count <= 0) return [];
  const saved = Array.isArray(n.priorReadOutcomes) ? n.priorReadOutcomes : [];
  return Array.from({ length: count }, (_, i) => isRetriedReadStatus(saved[i]) ? saved[i] : null);
}

export function retryNode(graph: TaskGraph, id: string): void {
  const n = nodeOf(graph, id);
  if (uncertainApply(n)) throw new Error("This apply step’s outcome is unknown. Check the workspace before planning any new work.");
  if (!canRetryNode(n)) throw new Error(`${n.title} is ${statusWord(n.status)}; only a failed, stopped or interrupted step can be retried.`);
  if (n.attempts >= MAX_NODE_ATTEMPTS) throw new Error(`${n.title} has been tried ${n.attempts} times already.`);
  if (n.kind === "read" && n.attempts > 0 && Number.isInteger(n.attempts) && isRetriedReadStatus(n.status)) {
    n.priorReadOutcomes = [...earlierReadOutcomes(n), n.status];
  }
  n.status = "pending";
  delete n.error;
  delete n.endedAt;
}

/** A person's decision on a review node that is waiting for one. Rejecting skips everything behind it. */
export function decide(graph: TaskGraph, id: string, decision: "approve" | "reject", now = Date.now()): void {
  const n = nodeOf(graph, id);
  if (n.kind !== "review") throw new Error(`${n.title} is not a review step.`);
  if (n.status !== "awaiting_decision") throw new Error(`${n.title} is not waiting for a decision (${statusWord(n.status)}).`);
  n.status = decision === "approve" ? "approved" : "rejected";
  n.decidedAt = now;
  if (decision === "reject") for (const m of graph.nodes) {
    if (m.status === "pending" && ancestors(graph.nodes, m.id).includes(id)) m.status = "skipped";
  }
}

function nodeOf(graph: TaskGraph, id: string): GraphNode {
  const n = graph.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`There is no step ${id} in this plan.`);
  return n;
}

// ---------------------------------------------------------------- scheduling

/** Pending nodes whose dependencies are all done or approved. */
export function readyNodes(graph: TaskGraph): GraphNode[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return graph.nodes.filter((n) => n.status === "pending" && n.dependsOn.every((d) => SETTLED.includes(byId.get(d)!.status)));
}

/** The actions a node may use: the project's own, never web, browser or network ones; read nodes only read. */
export function nodeActions(kind: Exclude<NodeKind, "review">, actions: readonly ActionInfo[]): string[] {
  const allowed: readonly string[] = kind === "read" ? ["none"] : ["none", "local"];
  return actions.filter((a) => allowed.includes(a.sideEffect) && !WEB_ACTION.test(a.id)).map((a) => a.id);
}

/**
 * The platform a node's run sees: only `allowed` actions are listed or invocable (a read action outside the project,
 * such as a web fetch, is neither), and nothing that reaches past the project is there at all: no background
 * processes, mail, cross-bot assignment or worktrees. The node's run cannot delegate either (`childDepth` at the limit).
 */
export function nodePlatform(base: AgentPlatform, allowed: readonly string[]): AgentPlatform {
  const ok = new Set(allowed);
  return Object.assign(Object.create(base) as AgentPlatform, {
    listTools: async () => (await base.listTools()).filter((a) => ok.has(a.id)),
    invoke: (action: string, ...rest: Parameters<AgentPlatform["invoke"]> extends [string, ...infer R] ? R : never) => {
      if (!ok.has(action)) return Promise.reject(new Error(`${action} is not available to this task-graph step.`));
      return base.invoke(action, ...rest);
    },
    bgStart: undefined,
    bgKill: undefined,
    mail: undefined,
    work: undefined,
    createWorktree: undefined,
    finishChildWorktree: undefined,
    // Bound to the base, as `runChildTurn` does for its own child platform: a platform that keeps its id counter or
    // clock on `this` would otherwise give each node its own copy (through the prototype), and two nodes running at
    // once the same run id, so one node's saves would overwrite the other's run.
    ...(base.newId ? { newId: base.newId.bind(base) } : {}),
    ...(base.now ? { now: base.now.bind(base) } : {}),
  });
}

export interface GraphHost {
  /** The real platform (it must offer async children, as the app's and the worker's do). */
  platform: AgentPlatform;
  runTurn: (p: AgentPlatform, input: TurnInput) => Promise<TurnResult>;
  /** The parent run's options: model, provider, scope, permission rules. Mode and actions are always narrowed here. */
  options: RunOptions;
  /**
   * The run that owns the graph's nodes: the chat turn that proposed the graph. Each node runs as one of its Prompt 12
   * child jobs (`Run.childJobs`), so the run's Child jobs card lists them and a restart marks them truthfully.
   */
  ownerRunId: string;
  signal?: AbortSignal;
  /** An owning UI can require compare-and-swap for every progress write. */
  persistGraph?: (graph: TaskGraph) => Promise<void>;
  /** The graph changed (saved); for a live view. */
  onChange?: (graph: TaskGraph) => void;
}

/** A child job's terminal state as a node status (the same words: done, stopped, error). */
const NODE_OF_JOB: Record<Exclude<ChildJob["state"], "running">, NodeStatus> = { done: "done", stopped: "stopped", error: "error" };

/**
 * Run everything that can run now: ready read/apply nodes in parallel (bounded), review nodes that become ready move to
 * `awaiting_decision` and stop there. Returns when nothing more can run without a person (or when stopped).
 */
export async function runGraph(host: GraphHost, graph: TaskGraph): Promise<TaskGraph> {
  if (graph.handoffDraft) throw new Error("Return this parked plan to local review before running it.");
  const kv = host.platform.store;
  const owner = await kv.get<Run>(`run:${host.ownerRunId}`);
  if (!owner) throw new Error("The chat turn that proposed this plan no longer exists.");
  if (owner.status === "running" || owner.status === "waiting") throw new Error("The chat turn is still running; run the plan when it has finished.");
  graph.fromRunId = owner.id;
  // Saves are serialized: parallel nodes finishing at once never race each other's write.
  let chain = Promise.resolve();
  const save = () => (chain = chain.then(async () => {
    await (host.persistGraph ? host.persistGraph(deepCopy(graph)) : saveGraph(kv, graph));
    host.onChange?.(graph);
  }));
  const saveOwner = () => (chain = chain.then(async () => {
    await kv.set(`run:${owner.id}`, owner);
    host.platform.emit({ type: "run", run: deepCopy(owner) });
  }));
  // Prompt 12's mailbox: admission limits, durable job records, cancel and settle. Depth 0: the graph sits at the
  // owner's level, so each node is a direct child and may not delegate further (childDepth 1 below).
  const jobs = new ChildJobs(host.platform, owner, owner.id, 0, saveOwner);
  const tools = await host.platform.listTools().catch(() => []);
  const guard = new RunGuard("ask");
  const results = new Map<string, TurnResult>();
  const errors = new Map<string, string>();
  const running = new Map<string, string>();

  // Own and save the attempt before handing it to a worker. After a crash, a reserved
  // step without an exact receipt remains unknown rather than looking safe to replay.
  const reserve = (n: GraphNode) => {
    n.status = "running";
    n.attempts += 1;
    n.startedAt = Date.now();
    delete n.childJobId;
    delete n.runId;
    delete n.endedAt;
    delete n.error;
    delete n.result;
    errors.delete(n.id);
  };

  const start = (n: GraphNode) => {
    const kind = n.kind as Exclude<NodeKind, "review">;
    const allowed = nodeActions(kind, tools);
    const spec: SubAgentSpec = {
      virtual: "delegate",
      action: "task_graph",
      title: n.title,
      text: nodePrompt(graph, n),
      stepInput: { graph: graph.id, node: n.id },
      mode: kind === "read" ? "read" : "ask",
      maxSteps: Math.min(25, host.options.maxSteps || 25),
      model: {},
      research: false,
      tokenBudget: 0,
      allowed,
      tag: "subagent_report",
      intro: `Task graph node ${n.id}.`,
      failure: "The step failed.",
    };
    const id = jobs.start(async (bind, life) => {
      const result = await runChildTurn({
        platform: nodePlatform(host.platform, allowed),
        runTurn: host.runTurn,
        options: { ...host.options, childDepth: 1, childRootRunId: owner.id },
        parentRunId: owner.id,
        guard,
        signal: life.signal,
        scope: host.options.scope,
        permissionRules: host.options.permissionRules,
        rootConversationId: owner.rootConversationId ?? owner.conversationId,
      }, spec, `graph:${graph.id}:${n.id}`, {
        onControl: (control) => life.own(() => control.cancel()),
        onStart: (r) => {
          // A delayed admission may arrive after Stop and a successful retry of this same node.
          if (life.signal.aborted) return;
          bind(r.id);
          n.runId = r.id;
          void save().catch(() => {}); // The owning chain still surfaces a failed progress write.
        },
      }).catch((e: unknown) => {
        errors.set(n.id, e instanceof Error ? e.message : String(e));
        throw e;
      });
      results.set(n.id, result);
      const failed = result.run.status !== "done";
      return { type: "tool_result", toolUseId: `graph:${n.id}`, content: result.text, ...(failed ? { isError: true } : {}) };
    });
    n.childJobId = id;
    running.set(n.id, id);
  };

  /** Copy each settled child job onto its node. */
  const collect = () => {
    for (const [nodeId, jobId] of running) {
      const job = jobs.list([jobId])[0];
      if (!job || job.state === "running") continue;
      const n = nodeOf(graph, nodeId);
      const result = results.get(nodeId);
      running.delete(nodeId);
      results.delete(nodeId);
      // A worker can finish its reply with changes still denied or not confirmed by the host.
      // That report does not settle the apply or unlock anything that relies on it.
      const unconfirmed = n.kind === "apply" && (job.state !== "done" || !result ||
        !!result.run.unresolved?.length || result.run.steps.some(step => step.unsettled));
      n.status = unconfirmed ? "outcome_unknown" : NODE_OF_JOB[job.state];
      n.runId = job.runId || n.runId;
      n.endedAt = job.endedAt ?? Date.now();
      if (n.status === "done") n.result = (result?.text ?? "").slice(0, MAX_RESULT_CHARS);
      else if (n.status === "outcome_unknown") n.error = UNKNOWN_APPLY;
      else if (n.status === "stopped") n.error = "Stopped before it finished. Retry it to run it again.";
      else n.error = line(result?.run.error ?? errors.get(nodeId) ?? result?.text, 500) || "The step failed.";
    }
  };

  try {
    for (;;) {
      if (host.signal?.aborted) break;
      let changed = false;
      const reserved: GraphNode[] = [];
      for (const n of readyNodes(graph)) {
        if (n.kind === "review") {
          n.status = "awaiting_decision";
          changed = true;
          continue;
        }
        if (running.size + reserved.length >= MAX_FANOUT_CONCURRENCY) break;
        if (!host.platform.asyncChildren) throw new Error("async delegation unavailable here, use mode wait");
        reserve(n);
        reserved.push(n);
        changed = true;
      }
      if (changed) await save();
      if (host.signal?.aborted) {
        for (const n of reserved) {
          n.status = "stopped";
          n.endedAt = Date.now();
          n.error = "Stopped before a worker started.";
        }
        if (reserved.length) await save();
        break;
      }
      for (const n of reserved) start(n);
      if (reserved.length) await save(); // Pair the durable reservation with the child job IDs.
      if (!running.size) break;
      await jobs.wait([...running.values()], 1000);
      collect();
      await save();
    }
  } finally {
    // Stopping the parent: cancel every running child (stop key, then a grace period); any still running after it is
    // recorded as stopped. An apply with a dispatched worker may already have changed the workspace.
    if (running.size) {
      await jobs.settle(true, host.signal);
      collect();
      await save();
    }
    await chain;
  }
  return graph;
}

function nodePrompt(graph: TaskGraph, n: GraphNode): string {
  const byId = new Map(graph.nodes.map((x) => [x.id, x]));
  const inputs = n.dependsOn.map((d) => byId.get(d)!).map((d) => d.kind === "review"
    ? `- ${d.title}: approved by a person.`
    : `- ${d.title}:\n${(d.result ?? "").slice(0, 2000)}`);
  const role = n.kind === "read"
    ? "This step is read-only: look, do not change anything."
    : "This step applies the change a person approved. Change only what the approved plan describes.";
  return [`Plan: ${graph.title}`, `Step: ${n.title}`, role, "", n.task, ...(inputs.length ? ["", "Results of the steps this one depends on:", ...inputs] : [])].join("\n");
}

// ---------------------------------------------------------------- plain-language view

export function statusWord(s: NodeStatus): string {
  return ({
    pending: "waiting", running: "running", done: "done", error: "failed", stopped: "stopped", interrupted: "interrupted", outcome_unknown: "outcome unknown",
    awaiting_decision: "needs your decision", approved: "approved", rejected: "rejected", skipped: "skipped",
  } as const)[s];
}

/** One sentence on why a node is where it is, naming its dependencies by title. */
export function describeNode(graph: TaskGraph, n: GraphNode): string {
  const byId = new Map(graph.nodes.map((x) => [x.id, x]));
  const deps = n.dependsOn.map((d) => byId.get(d)!);
  const names = (list: GraphNode[]) => list.map((d) => `“${d.title}”`).join(", ");
  switch (n.status) {
    case "pending": {
      const uncertain = deps.filter((d) => d.status !== "running" && uncertainApply(d));
      if (uncertain.length) return `Blocked by ${names(uncertain)}. Check the outcome before planning new work.`;
      const broken = deps.filter(canRetryNode);
      // The Team Board's words for task dependencies (Prompt 15): "Blocked by" unfinished work, "Waiting on" the rest.
      if (broken.length) return `Blocked by ${names(broken)} (${broken.map((d) => statusWord(d.status)).join(", ")}). Retry ${broken.length > 1 ? "them" : "it"} to continue.`;
      const decision = deps.filter((d) => d.kind === "review" && d.status !== "approved");
      if (decision.length) return `Waiting on your decision: ${names(decision)}.`;
      const open = deps.filter((d) => !SETTLED.includes(d.status));
      return open.length ? `Waiting on ${names(open)}.` : "Ready to run.";
    }
    case "running": return n.kind === "read" ? "Running (read-only)." : "Running; each change asks for permission.";
    case "done": return n.kind === "read" ? "Done. Verified by reading only; nothing was changed." : "Done. The approved change was applied.";
    case "error": return uncertainApply(n) ? UNKNOWN_APPLY : `Failed: ${(n.error ?? "unknown error").replace(/[.\s]+$/, "")}. Retry it; finished steps are kept.`;
    case "stopped": return uncertainApply(n) ? UNKNOWN_APPLY : "Stopped before it finished. Retry it to run it again.";
    case "interrupted": return uncertainApply(n) ? UNKNOWN_APPLY : n.error ?? "Interrupted. Retry it to run it again.";
    case "outcome_unknown": return UNKNOWN_APPLY;
    case "awaiting_decision": return `Needs your decision: ${n.task}`;
    case "approved": return "Approved by a person.";
    case "rejected": return "Rejected by a person; the steps behind it will not run.";
    case "skipped": return `Will not run: ${names(deps.filter((d) => d.status === "rejected" || d.status === "skipped")) || "a review it depends on"} was rejected.`;
  }
}

/** The steps a waiting node still waits on (its dependencies that are not done or approved); empty for any other node. */
export function waitsOn(graph: TaskGraph, n: GraphNode): GraphNode[] {
  if (n.status !== "pending") return [];
  const byId = new Map(graph.nodes.map((x) => [x.id, x]));
  return n.dependsOn.flatMap((d) => {
    const dep = byId.get(d);
    return dep && !SETTLED.includes(dep.status) ? [dep] : [];
  });
}

export interface GraphSummary {
  running: GraphNode[];
  blocked: GraphNode[];
  verified: GraphNode[];
  needsDecision: GraphNode[];
  /** Failed, stopped or interrupted: needs a retry. */
  needsRetry: GraphNode[];
}

/** What a teammate needs at a glance: what is running, blocked, verified, and waiting on them. */
export function summarizeGraph(graph: TaskGraph): GraphSummary {
  const ready = new Set(readyNodes(graph).map((n) => n.id));
  return {
    running: graph.nodes.filter((n) => n.status === "running"),
    blocked: graph.nodes.filter((n) => n.status === "pending" && !ready.has(n.id)),
    verified: graph.nodes.filter((n) => n.status === "done"),
    needsDecision: graph.nodes.filter((n) => n.status === "awaiting_decision"),
    needsRetry: graph.nodes.filter(canRetryNode),
  };
}

export type GraphProgressObservation = {
  status: "running" | "waiting-for-review" | "outcome-unknown" | "not-running";
  observedAt: number;
};

/** Project private graph state into a point-in-time status, without carrying graph data. */
export function observeGraphProgress(graph: TaskGraph, now = Date.now()): GraphProgressObservation {
  const active = !!graph.owner && graph.owner.heartbeatAt <= now && now - graph.owner.heartbeatAt <= GRAPH_STALE_MS;
  const uncertain = graph.nodes.some(n => uncertainApply(n) && (n.status !== "running" || !active));
  const status = uncertain ? "outcome-unknown"
    : active && graph.nodes.some(n => n.status === "running") ? "running"
      : graph.nodes.some(n => n.status === "awaiting_decision") ? "waiting-for-review" : "not-running";
  return { status, observedAt: now };
}

/** The graph as plain text, one line per node (for a report, a chat message or the model). */
export function graphLines(graph: TaskGraph): string {
  return [`Plan: ${graph.title}`, ...graph.nodes.map((n) => `- [${statusWord(n.status)}] ${n.title} (${n.kind === "read" ? "read-only" : n.kind === "review" ? "your review" : "applies a change"}): ${describeNode(graph, n)}`)].join("\n");
}
