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
// its job and of its own durable run, and its terminal status uses the job's words (done, stopped, error). On load (`loadGraph`) a node saved as `running` (its owner died) becomes
// `interrupted`: truthful and recoverable. `retryNode` puts a failed, stopped or interrupted node back to `pending`
// without touching completed nodes; `runGraph` never reruns a `done` node. Stopping the graph (its signal) stops every
// running child run and leaves each node `stopped` (retryable) or untouched (`pending`, still waiting).
import { ChildJobs } from "./child-jobs";
import { RunGuard, WEB_ACTION } from "./guard";
import { MAX_FANOUT_CONCURRENCY, runChildTurn, type SubAgentSpec } from "./subagents";
import type { ActionInfo, AgentPlatform, ChildJob, KvStore, Run, RunOptions } from "./types";
import type { TurnInput, TurnResult } from "./loop";

export const MAX_GRAPH_NODES = 8;
export const MAX_NODE_ATTEMPTS = 3;
export const K_GRAPH = (id: string) => `task-graph:${id}`;

export type NodeKind = "read" | "review" | "apply";
export type NodeStatus =
  /** Not started; waiting for its dependencies (or for the graph to be run). */
  | "pending"
  | "running"
  | "done"
  /** The run failed (a child job's `error`); can be retried. */
  | "error"
  /** Stopped by a person while running; can be retried. */
  | "stopped"
  /** Was running when its owner went away (restart, crash); can be retried. */
  | "interrupted"
  /** A review node whose dependencies are met: waiting for a person. */
  | "awaiting_decision"
  | "approved"
  | "rejected"
  /** Will not run: a review it depends on was rejected. */
  | "skipped";

export interface GraphNode {
  id: string;
  title: string;
  kind: NodeKind;
  /** What the node's agent is told (read/apply), or what the person is asked to decide (review). */
  task: string;
  dependsOn: string[];
  status: NodeStatus;
  attempts: number;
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
}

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

/** Load a graph. A node saved as `running` belongs to an owner that is gone: it is `interrupted`, never `running`. */
export async function loadGraph(store: KvStore, id: string): Promise<TaskGraph | undefined> {
  const g = await store.get<TaskGraph>(K_GRAPH(id));
  if (!g) return undefined;
  let changed = false;
  for (const n of g.nodes) if (n.status === "running") {
    n.status = "interrupted";
    n.error = "The app stopped while this was running. Retry it to run it again.";
    changed = true;
  }
  if (changed) await store.set(K_GRAPH(id), g);
  return g;
}

// ---------------------------------------------------------------- person's actions

/** Put a failed, stopped or interrupted node back in line. Completed nodes are never touched. */
export function retryNode(graph: TaskGraph, id: string): void {
  const n = nodeOf(graph, id);
  if (!RETRYABLE.includes(n.status)) throw new Error(`${n.title} is ${statusWord(n.status)}; only a failed, stopped or interrupted step can be retried.`);
  if (n.attempts >= MAX_NODE_ATTEMPTS) throw new Error(`${n.title} has been tried ${n.attempts} times already.`);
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
  const kv = host.platform.store;
  const owner = await kv.get<Run>(`run:${host.ownerRunId}`);
  if (!owner) throw new Error("The chat turn that proposed this plan no longer exists.");
  if (owner.status === "running" || owner.status === "waiting") throw new Error("The chat turn is still running; run the plan when it has finished.");
  graph.fromRunId = owner.id;
  // Saves are serialized: parallel nodes finishing at once never race each other's write.
  let chain = Promise.resolve();
  const save = () => (chain = chain.then(async () => {
    await saveGraph(kv, graph);
    host.onChange?.(graph);
  }));
  const saveOwner = () => (chain = chain.then(async () => {
    await kv.set(`run:${owner.id}`, owner);
    host.platform.emit({ type: "run", run: structuredClone(owner) });
  }));
  // Prompt 12's mailbox: admission limits, durable job records, cancel and settle. Depth 0: the graph sits at the
  // owner's level, so each node is a direct child and may not delegate further (childDepth 1 below).
  const jobs = new ChildJobs(host.platform, owner, owner.id, 0, saveOwner);
  const tools = await host.platform.listTools().catch(() => []);
  const guard = new RunGuard("ask");
  const results = new Map<string, TurnResult>();
  const errors = new Map<string, string>();
  const running = new Map<string, string>();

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
        onStart: (r) => {
          bind(r.id);
          n.runId = r.id;
          void save();
        },
      }).catch((e: unknown) => {
        errors.set(n.id, e instanceof Error ? e.message : String(e));
        throw e;
      });
      results.set(n.id, result);
      const failed = result.run.status === "error";
      return { type: "tool_result", toolUseId: `graph:${n.id}`, content: result.text, ...(failed ? { isError: true } : {}) };
    });
    n.status = "running";
    n.attempts += 1;
    n.childJobId = id;
    n.startedAt = Date.now();
    delete n.endedAt;
    delete n.runId;
    delete n.error;
    delete n.result;
    errors.delete(n.id);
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
      n.status = NODE_OF_JOB[job.state];
      n.runId = job.runId || n.runId;
      n.endedAt = job.endedAt ?? Date.now();
      if (n.status === "done") n.result = (result?.text ?? "").slice(0, MAX_RESULT_CHARS);
      else if (n.status === "stopped") n.error = "Stopped before it finished. Retry it to run it again.";
      else n.error = line(result?.run.error ?? errors.get(nodeId) ?? result?.text, 500) || "The step failed.";
    }
  };

  try {
    for (;;) {
      if (host.signal?.aborted) break;
      let changed = false;
      for (const n of readyNodes(graph)) {
        if (n.kind === "review") {
          n.status = "awaiting_decision";
          changed = true;
          continue;
        }
        if (running.size >= MAX_FANOUT_CONCURRENCY) break;
        start(n);
        changed = true;
      }
      if (changed) await save();
      if (!running.size) break;
      await jobs.wait([...running.values()], 1000);
      collect();
      await save();
    }
  } finally {
    // Stopping the parent: cancel every running child (stop key, then a grace period); any still running after it is
    // recorded as stopped. Each node ends `stopped` (retryable) or keeps its own status.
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
    pending: "waiting", running: "running", done: "done", error: "failed", stopped: "stopped", interrupted: "interrupted",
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
      const broken = deps.filter((d) => RETRYABLE.includes(d.status));
      // The Team Board's words for task dependencies (Prompt 15): "Blocked by" unfinished work, "Waiting on" the rest.
      if (broken.length) return `Blocked by ${names(broken)} (${broken.map((d) => statusWord(d.status)).join(", ")}). Retry ${broken.length > 1 ? "them" : "it"} to continue.`;
      const decision = deps.filter((d) => d.kind === "review" && d.status !== "approved");
      if (decision.length) return `Waiting on your decision: ${names(decision)}.`;
      const open = deps.filter((d) => !SETTLED.includes(d.status));
      return open.length ? `Waiting on ${names(open)}.` : "Ready to run.";
    }
    case "running": return n.kind === "read" ? "Running (read-only)." : "Running; each change asks for permission.";
    case "done": return n.kind === "read" ? "Done. Verified by reading only; nothing was changed." : "Done. The approved change was applied.";
    case "error": return `Failed: ${n.error ?? "unknown error"}. Retry it; finished steps are kept.`;
    case "stopped": return "Stopped before it finished. Retry it to run it again.";
    case "interrupted": return n.error ?? "Interrupted. Retry it to run it again.";
    case "awaiting_decision": return `Needs your decision: ${n.task}`;
    case "approved": return "Approved by a person.";
    case "rejected": return "Rejected by a person; the steps behind it will not run.";
    case "skipped": return `Will not run: ${names(deps.filter((d) => d.status === "rejected" || d.status === "skipped")) || "a review it depends on"} was rejected.`;
  }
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
    needsRetry: graph.nodes.filter((n) => RETRYABLE.includes(n.status)),
  };
}

/** The graph as plain text, one line per node (for a report, a chat message or the model). */
export function graphLines(graph: TaskGraph): string {
  return [`Plan: ${graph.title}`, ...graph.nodes.map((n) => `- [${statusWord(n.status)}] ${n.title} (${n.kind === "read" ? "read-only" : n.kind === "review" ? "your review" : "applies a change"}): ${describeNode(graph, n)}`)].join("\n");
}
