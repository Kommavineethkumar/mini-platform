// Prompt 23: a same-project task graph, verified with a mock model on a disposable git repository (under $TMPDIR,
// removed after): one success, one failure (retried without rerunning finished work), one cancellation, and a restart
// before approval. Two read-only nodes run in parallel, a review node waits for a person, and only then does the apply
// node change the repository.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { sanitizeToolName } from "../src/core/tools";
import {
  decide, describeNode, graphLines, inspectGraphRecovery, K_GRAPH, loadGraph, nodeActions, nodePlatform, parseGraph, retryNode, runGraph, saveGraph,
  summarizeGraph,
  type GraphHost, type TaskGraph,
} from "../src/core/task-graph";
import type { CompleteRequest, ContentBlock, ModelChunk, Run } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const ORIGINAL = "export function greet(name: string) {\n  return 'hi ' + name;\n}\n";
const PATCHED = "export function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n";
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let root = "";
let repo = "";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "mini-p23-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/greet.ts"), ORIGINAL);
  writeFileSync(join(repo, "README.md"), "# Greeter\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const repoState = () => ({ head: git(repo, "rev-parse", "HEAD"), status: git(repo, "status", "--porcelain=v1", "--untracked-files=all"), greet: readFileSync(join(repo, "src/greet.ts"), "utf8") });

// ---- host: real file actions on the disposable repo, plus a web action no node may use ----------------------------

const ACTIONS = [action("editor.read.v1", "none"), action("editor.write.v1", "local"), action("web.fetch.v1", "none"), action("mail.send.v1", "external"), action("files.delete.v1", "destructive")];

type Step = "Read source" | "Read docs" | "Review the change" | "Apply the change" | "Verify the change";
const flat = (c: string | ContentBlock[]) => typeof c === "string" ? c : c.map((b) => (b.type === "text" ? b.text : "")).join("");
const stepOf = (req: CompleteRequest) => (/Step: (.+)/.exec(flat(req.messages.find((m) => m.role === "user")?.content ?? ""))?.[1] ?? "") as Step;
const turn = (req: CompleteRequest) => req.messages.filter((m) => m.role === "assistant").length;

/**
 * `hang` steps wait on the model until their own run is aborted (the signal the loop hands the model call), so a stop has
 * to travel the real path: graph signal, Prompt 12 child-job cancel, the child's stop key and control. `rogue` steps ask,
 * on their first turn, for a web fetch, mail and a write, none of which a read node is given.
 */
interface Behaviour { applyReply?: "unknown" | "denied"; hangAfterApply?: boolean; failAfterApply?: boolean; fail?: Set<Step>; hang?: Set<Step>; rogue?: Set<Step>; barrier?: { steps: Set<Step>; started: Set<Step> } }

function host(b: Behaviour = {}) {
  const calls: Step[] = [];
  const tools: Record<string, string[]> = {};
  const p = new FakePlatform({
    actions: ACTIONS,
    invoke: (id, input) => {
      const i = input as { path?: string; content?: string };
      const file = join(repo, String(i.path ?? "").replace(/^\/+/, ""));
      if (id === "editor.read.v1") return { status: "ok", output: { content: existsSync(file) ? readFileSync(file, "utf8") : "" } };
      if (id === "editor.write.v1") {
        if (b.applyReply === "unknown") return { status: "ok", output: { path: i.path, settled: false } };
        if (b.applyReply === "denied") return { status: "denied", invocation: "fixture-denied", error: { code: "forbidden", message: "The fixture denied the write." } };
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, String(i.content ?? ""));
        return { status: "ok", output: { path: i.path } };
      }
      throw new Error(`unexpected ${id}`);
    },
  });
  // The app's and the worker's platforms offer async children (Prompt 12); the graph runs its nodes as such children.
  Object.assign(p, { asyncChildren: true });
  const signals = new WeakMap<CompleteRequest, AbortSignal | undefined>();
  const complete = p.complete.bind(p);
  p.complete = (req: CompleteRequest, signal?: AbortSignal) => {
    signals.set(req, signal);
    return complete(req);
  };
  const script = async (req: CompleteRequest): Promise<ModelChunk[]> => {
    const step = stepOf(req);
    if (turn(req) === 0) {
      calls.push(step);
      tools[step] = (req.tools ?? []).map((t) => t.name);
    }
    if (b.failAfterApply && step === "Apply the change" && turn(req) > 0) {
      throw Object.assign(new Error("Scripted provider refused after the local write"), { status: 400 });
    }
    if (b.fail?.has(step)) throw Object.assign(new Error(`mock model refused ${step}`), { status: 400 });
    if (b.hang?.has(step) || (b.hangAfterApply && step === "Apply the change" && turn(req) > 0)) {
      const own = signals.get(req);
      await new Promise<void>((resolve) => !own || own.aborted ? resolve() : own.addEventListener("abort", () => resolve(), { once: true }));
      return [text("cut short"), done()];
    }
    // A barrier step does not answer until every barrier step has started: it only passes if they are in flight together.
    if (b.barrier?.steps.has(step) && turn(req) === 0) {
      b.barrier.started.add(step);
      const deadline = Date.now() + 5000;
      while (b.barrier.started.size < b.barrier.steps.size) {
        if (Date.now() > deadline) throw new Error(`${step} never saw its siblings start`);
        await new Promise((r) => setTimeout(r, 5));
      }
    }
    if (b.rogue?.has(step)) {
      return turn(req) === 0
        ? [
          tool("x1", sanitizeToolName("web.fetch.v1"), { url: "https://example.invalid/" }),
          tool("x2", sanitizeToolName("mail.send.v1"), { to: "someone@example.invalid" }),
          tool("x3", sanitizeToolName("editor.write.v1"), { path: "src/greet.ts", content: "rogue" }),
          done("tool_use"),
        ]
        : [text("Read nothing new."), done()];
    }
    if (step === "Read source") return turn(req) === 0 ? [tool("r1", sanitizeToolName("editor.read.v1"), { path: "src/greet.ts" }), done("tool_use")] : [text("greet concatenates 'hi ' + name."), done()];
    if (step === "Read docs") return turn(req) === 0 ? [tool("r2", sanitizeToolName("editor.read.v1"), { path: "README.md" }), done("tool_use")] : [text("README only names the project."), done()];
    if (step === "Apply the change") return turn(req) === 0 ? [tool("w1", sanitizeToolName("editor.write.v1"), { path: "src/greet.ts", content: PATCHED }), done("tool_use")] : [text("Applied the approved greeting change."), done()];
    if (step === "Verify the change") return [text("Checked the greeting."), done()];
    throw new Error(`no model call expected for ${step}`);
  };
  p.script = Array.from({ length: 200 }, () => script);
  return { p, calls, tools };
}

const PLAN = {
  title: "Friendlier greeting",
  nodes: [
    { id: "src", title: "Read source", kind: "read", task: "Read src/greet.ts and say what greet returns." },
    { id: "docs", title: "Read docs", kind: "read", task: "Read README.md for anything about greetings." },
    { id: "review", title: "Review the change", kind: "review", task: "Change greet to return `Hello, ${name}!`?", dependsOn: ["src", "docs"] },
    { id: "apply", title: "Apply the change", kind: "apply", task: "Rewrite greet in src/greet.ts to return `Hello, ${name}!`.", dependsOn: ["review"] },
  ],
};

function draft(p: FakePlatform): TaskGraph {
  const r = parseGraph(PLAN, { now: p.now(), newId: (x) => p.newId(x) });
  if ("error" in r) throw new Error(r.error);
  return r.graph;
}
/** The finished chat turn that proposed the plan; the graph's nodes become its Prompt 12 child jobs. */
const OWNER = "run_owner";
const graphHost = async (p: FakePlatform, signal?: AbortSignal): Promise<GraphHost> => {
  if (!(await p.store.get(`run:${OWNER}`))) {
    const owner = { id: OWNER, conversationId: "conv_owner", status: "done", startedAt: p.now(), endedAt: p.now(), steps: [] } as unknown as Run;
    await p.store.set(`run:${OWNER}`, owner);
  }
  return { platform: p, runTurn, options: opts({ mode: "full" }), ownerRunId: OWNER, signal };
};
const status = (g: TaskGraph) => Object.fromEntries(g.nodes.map((n) => [n.id, n.status]));

// ---- validation -----------------------------------------------------------------------------------------------------

describe("task graph: plan validation", () => {
  const mk = (nodes: unknown[]) => parseGraph({ title: "t", nodes }, { now: 1, newId: (x) => `${x}_1` });
  it("refuses an apply node that is not behind a review node", () => {
    expect(mk([{ id: "a", title: "A", kind: "read", task: "x" }, { id: "b", title: "B", kind: "apply", task: "y", dependsOn: ["a"] }])).toEqual({ error: expect.stringContaining("must depend on a review node") });
  });
  it("refuses cycles, unknown dependencies and oversized plans", () => {
    expect(mk([{ id: "a", title: "A", kind: "read", task: "x", dependsOn: ["b"] }, { id: "b", title: "B", kind: "read", task: "y", dependsOn: ["a"] }])).toEqual({ error: expect.stringContaining("loop back") });
    expect(mk([{ id: "a", title: "A", kind: "read", task: "x", dependsOn: ["zz"] }])).toEqual({ error: expect.stringContaining("not in the graph") });
    expect(mk(Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, title: "N", kind: "read", task: "x" })))).toEqual({ error: expect.stringContaining("at most 8") });
  });
  it("read nodes get only the project's read actions; apply nodes add local writes; never web, external or destructive", () => {
    expect(nodeActions("read", ACTIONS)).toEqual(["editor.read.v1"]);
    expect(nodeActions("apply", ACTIONS)).toEqual(["editor.read.v1", "editor.write.v1"]);
  });
});

// ---- the four scenarios ---------------------------------------------------------------------------------------------

describe("task graph on a disposable repository", () => {
  it("success: parallel read-only nodes, a person approves, the change is applied once", async () => {
    const { p, calls, tools } = host();
    const before = repoState();
    const g = draft(p);
    expect(describeNode(g, g.nodes[2])).toBe("Waiting on “Read source”, “Read docs”.");

    await runGraph(await graphHost(p), g);
    // Nothing is applied before the person decides.
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(repoState()).toEqual(before);
    expect(p.invocations.map((i) => i.action).sort()).toEqual(["editor.read.v1", "editor.read.v1"]);
    expect(p.modes).toEqual(["read", "read"]);
    expect(tools["Read source"]).toContain(sanitizeToolName("editor.read.v1"));
    expect(tools["Read source"]).not.toContain(sanitizeToolName("editor.write.v1"));
    expect(tools["Read source"]).not.toContain(sanitizeToolName("web.fetch.v1"));
    const s = summarizeGraph(g);
    expect(s.verified.map((n) => n.id)).toEqual(["src", "docs"]);
    expect(s.needsDecision.map((n) => n.id)).toEqual(["review"]);
    expect(s.blocked.map((n) => n.id)).toEqual(["apply"]);
    expect(describeNode(g, g.nodes[3])).toBe("Waiting on your decision: “Review the change”.");
    expect(graphLines(g)).toContain("[needs your decision] Review the change (your review)");
    // Each node that ran has its own durable run in the store.
    for (const n of g.nodes.slice(0, 2)) expect(await p.store.get(`run:${n.runId}`)).toMatchObject({ status: "done" });

    // Applying is refused while undecided, and the review cannot be "decided" twice.
    decide(g, "review", "approve");
    expect(() => decide(g, "review", "approve")).toThrow(/not waiting for a decision/);
    await runGraph(await graphHost(p), g);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "approved", apply: "done" });
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(PATCHED);
    // The write went out in Ask mode: the host's permission prompt still applies to the apply node.
    expect(p.modes.at(-1)).toBe("ask");
    expect(tools["Apply the change"]).not.toContain(sanitizeToolName("web.fetch.v1"));
    expect(tools["Apply the change"]).not.toContain(sanitizeToolName("mail.send.v1"));
    expect(tools["Apply the change"]).not.toContain(sanitizeToolName("files.delete.v1"));
    expect(calls.sort()).toEqual(["Apply the change", "Read docs", "Read source"]);
    expect(await loadGraph(p.store, g.id)).toMatchObject({ nodes: g.nodes });
  });

  it.each(["unknown", "denied"] as const)("does not unlock dependent work when the apply write was %s", async applyReply => {
    const { p, calls } = host({ applyReply });
    const g = draft(p);
    g.nodes.push({ id: "verify", title: "Verify the change", kind: "read", task: "Read the updated greeting.",
      dependsOn: ["apply"], status: "pending", attempts: 0 });
    const h = await graphHost(p);
    await runGraph(h, g);
    decide(g, "review", "approve");
    await runGraph(h, g);

    const applied = need(g.nodes.find(n => n.id === "apply"), "apply node");
    const worker = need(await p.store.get<Run>(`run:${applied.runId}`), "apply worker");
    expect(worker.status).toBe("done"); // The model finished talking; the host did not confirm the write.
    expect(worker.unresolved).toEqual([expect.stringMatching(applyReply === "denied" ? /denied/ : /outcome unknown/)]);
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(ORIGINAL);
    expect(p.invocations.filter(i => i.action === "editor.write.v1")).toHaveLength(1);
    expect(status(g)).toMatchObject({ review: "approved", apply: "outcome_unknown", verify: "pending" });
    expect(calls).not.toContain("Verify the change");
    expect(describeNode(g, need(g.nodes.find(n => n.id === "verify"), "dependent"))).toContain("Check the outcome");
    expect(() => retryNode(g, "apply")).toThrow("outcome is unknown");
    expect(await loadGraph(p.store, g.id)).toMatchObject({ nodes: g.nodes });
  });

  it("failure: a failed node blocks what depends on it, and a retry reruns only that node", async () => {
    const fail = new Set<Step>(["Read docs"]);
    const { p, calls } = host({ fail });
    const g = draft(p);
    await runGraph(await graphHost(p), g);
    expect(status(g)).toEqual({ src: "done", docs: "error", review: "pending", apply: "pending" });
    expect(g.nodes[1].error).toContain("mock model refused Read docs");
    expect(describeNode(g, g.nodes[2])).toBe("Blocked by “Read docs” (failed). Retry it to continue.");
    expect(summarizeGraph(g).needsRetry.map((n) => n.id)).toEqual(["docs"]);
    expect(() => retryNode(g, "src")).toThrow(/only a failed, stopped or interrupted step/);
    const srcRun = g.nodes[0].runId;

    fail.clear();
    retryNode(g, "docs");
    await runGraph(await graphHost(p), g);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(g.nodes[0].runId).toBe(srcRun);
    expect(g.nodes[0].attempts).toBe(1);
    expect(g.nodes[1].attempts).toBe(2);
    expect(calls.filter((c) => c === "Read source")).toHaveLength(1);
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("ignores a cancelled worker's late admission after the same step succeeds on retry", async () => {
    const { p, calls } = host();
    const g = draft(p);
    g.nodes = [g.nodes[0]];
    const stop = new AbortController();
    let release = () => {};
    const blocked = new Promise<void>(resolve => { release = resolve; });
    let late: ReturnType<typeof runTurn> | undefined;
    await runGraph({
      ...await graphHost(p, stop.signal),
      runTurn: (platform, input) => {
        stop.abort();
        late = blocked.then(() => runTurn(platform, input));
        return late;
      },
    }, g);
    expect(g.nodes[0].status).toBe("stopped");
    retryNode(g, "src");
    await runGraph(await graphHost(p), g);
    const current = need(g.nodes[0].runId, "retry run ID");
    release();
    await need(late, "cancelled worker");
    const expected = { status: "done", attempts: 2, runId: current };
    expect(g.nodes[0]).toMatchObject(expected);
    expect((await loadGraph(p.store, g.id))?.nodes[0]).toMatchObject(expected);
    expect(calls).toEqual(["Read source"]);
  });

  it("cancellation: stopping the parent leaves a running child stopped and retryable, finished work kept", async () => {
    const hang = new Set<Step>(["Read docs"]);
    const stop = new AbortController();
    const { p, calls } = host({ hang });
    const g = draft(p);
    const running = runGraph({ ...(await graphHost(p, stop.signal)), onChange: (x) => { if (x.nodes[0].status === "done" && x.nodes[1].status === "running") stop.abort(); } }, g);
    await running;
    expect(status(g)).toEqual({ src: "done", docs: "stopped", review: "pending", apply: "pending" });
    expect(await p.store.get(`run:${g.nodes[1].runId}`)).toMatchObject({ status: "stopped" });
    expect(summarizeGraph(g)).toMatchObject({ running: [], needsRetry: [expect.objectContaining({ id: "docs" })] });
    // Persisted the same way it is shown.
    expect(status((await loadGraph(p.store, g.id))!)).toEqual(status(g));
    expect(git(repo, "status", "--porcelain")).toBe("");

    hang.clear();
    retryNode(g, "docs");
    await runGraph(await graphHost(p), g);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(calls.filter((c) => c === "Read source")).toHaveLength(1);
  });

  it("restart before approval: the decision survives, nothing reruns, and the approval applies the change", async () => {
    const first = host();
    const g = draft(first.p);
    await runGraph(await graphHost(first.p), g);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });

    // A new process on the same profile store: the plan is still waiting for the person, and the repo is untouched.
    const second = host();
    second.p.store = first.p.store;
    const loaded = (await loadGraph(second.p.store, g.id))!;
    expect(status(loaded)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(ORIGINAL);
    // Running it again without a decision does nothing at all.
    await runGraph(await graphHost(second.p), loaded);
    expect(second.calls).toEqual([]);

    decide(loaded, "review", "approve");
    await runGraph(await graphHost(second.p), loaded);
    expect(status(loaded)).toEqual({ src: "done", docs: "done", review: "approved", apply: "done" });
    expect(second.calls).toEqual(["Apply the change"]);
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(PATCHED);
  });

  it("parallel: both read-only nodes are in flight at the same time, and the apply node has done nothing", async () => {
    const barrier = { steps: new Set<Step>(["Read source", "Read docs"]), started: new Set<Step>() };
    const { p } = host({ barrier });
    const g = draft(p);
    const seen: string[][] = [];
    await runGraph({ ...(await graphHost(p)), onChange: (x) => seen.push(x.nodes.map((n) => n.status)) }, g);
    // Neither read node could finish until the other had started; a saved state showed both running at once.
    expect([...barrier.started].sort()).toEqual(["Read docs", "Read source"]);
    expect(seen.some((s) => s[0] === "running" && s[1] === "running" && s[3] === "pending")).toBe(true);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(p.invocations.map((i) => i.action)).not.toContain("editor.write.v1");
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(ORIGINAL);
  });

  it("child jobs: each node that ran is a Prompt 12 child job of the proposing run, with the same run and status", async () => {
    const stop = new AbortController();
    const { p } = host({ hang: new Set<Step>(["Read docs"]) });
    const g = draft(p);
    await runGraph({ ...(await graphHost(p, stop.signal)), onChange: (x) => { if (x.nodes[0].status === "done" && x.nodes[1].runId) stop.abort(); } }, g);
    const owner = (await p.store.get<Run>(`run:${OWNER}`))!;
    const jobs = owner.childJobs ?? [];
    expect(jobs).toHaveLength(2);
    for (const n of g.nodes.slice(0, 2)) {
      const job = jobs.find((j) => j.id === n.childJobId)!;
      expect(job).toMatchObject({ parentRunId: OWNER, runId: n.runId });
      // One durable status, in the same words: the node's and its child job's agree, and so does the child run's.
      expect(job.state).toBe(n.status);
      expect(await p.store.get(`run:${n.runId}`)).toMatchObject({ status: n.status, parentRunId: OWNER });
    }
    expect(status(g)).toMatchObject({ src: "done", docs: "stopped" });
    // Two nodes running at once never share a run: one's saves would overwrite the other's record.
    expect(g.nodes[0].runId).not.toBe(g.nodes[1].runId);
    // No child job is left claiming to run once the graph has stopped.
    expect(jobs.filter((j) => j.state === "running")).toEqual([]);
  });

  it("a node that was running when the app went away loads as interrupted, never as running", async () => {
    const { p } = host();
    const g = draft(p);
    g.nodes[0].status = "running";
    g.nodes[0].attempts = 1;
    await saveGraph(p.store, g);
    const loaded = need(await loadGraph(p.store, g.id), "saved graph");
    expect(loaded.nodes[0].status).toBe("interrupted");
    expect(describeNode(loaded, loaded.nodes[0])).toMatch(/stopped while this was running/);
    retryNode(loaded, "src");
    expect(loaded.nodes[0].status).toBe("pending");
  });

  it("does not offer a retry when a stopped apply worker may already have changed the file", async () => {
    const stop = new AbortController();
    const { p } = host({ hangAfterApply: true });
    const g = draft(p);
    await runGraph(await graphHost(p), g);
    decide(g, "review", "approve");
    const running = runGraph(await graphHost(p, stop.signal), g);
    try {
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 3000;
        const timer = setInterval(() => {
          if (readFileSync(join(repo, "src/greet.ts"), "utf8") === PATCHED) { clearInterval(timer); resolve(); }
          else if (Date.now() > deadline) { clearInterval(timer); reject(new Error("Fixture write never landed")); }
        }, 8);
      });
    } finally { stop.abort(); await running; }
    const loaded = need(await loadGraph(p.store, g.id), "saved graph");
    expect(status(loaded).apply).toBe("outcome_unknown");
    expect(describeNode(loaded, loaded.nodes[3])).toContain("may already have changed");
    expect(() => retryNode(loaded, "apply")).toThrow(/outcome is unknown/i);
    expect(summarizeGraph(loaded).needsRetry).toEqual([]);
    await runGraph(await graphHost(p), loaded);
    expect(p.invocations.filter(i => i.action === "editor.write.v1")).toHaveLength(1);
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(PATCHED);
  });

  it("does not offer a retry after an apply writes successfully but its provider later errors", async () => {
    const { p, calls } = host({ failAfterApply:true });
    const graph = draft(p);
    graph.fromRunId = OWNER;
    await runGraph(await graphHost(p), graph);
    decide(graph, "review", "approve");
    await runGraph(await graphHost(p), graph);
    const loaded = need(await loadGraph(p.store, graph.id), "saved graph");
    const apply = loaded.nodes[3];
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(PATCHED);
    expect(await p.store.get(`run:${apply.runId}`)).toMatchObject({ status:"error" });
    expect(status(graph).apply).toBe("outcome_unknown");
    expect(status(loaded).apply).toBe("outcome_unknown");
    expect(describeNode(loaded, apply)).toMatch(/may already have changed/);
    expect(() => retryNode(loaded, "apply")).toThrow(/outcome is unknown/i);
    expect(summarizeGraph(loaded).needsRetry).toEqual([]);
    const saved = await p.store.get(K_GRAPH(graph.id));
    const before = p.invocations.length;
    const report = await inspectGraphRecovery(p.store, graph.id);
    expect(report.steps.find(step => step.id === "apply")).toEqual({
      id: "apply", title: "Apply the change", kind: "apply", evidence: "error",
    });
    expect(JSON.stringify(report)).not.toContain("Scripted provider refused");
    expect(await p.store.get(K_GRAPH(graph.id))).toEqual(saved);
    expect(p.invocations).toHaveLength(before);
    await runGraph(await graphHost(p), loaded);
    expect(calls.filter(c => c === "Apply the change")).toHaveLength(1);
    expect(p.invocations.filter(i => i.action === "editor.write.v1")).toHaveLength(1);
  });

  it.each(["running", "interrupted", "stopped", "error"] as const)(
    "recovers a legacy %s apply with a durable worker reference as outcome unknown",
    async oldStatus => {
      const { p } = host();
      const g = draft(p);
      const apply = g.nodes[3];
      apply.status = oldStatus;
      apply.attempts = 1;
      apply.childJobId = "old-worker";
      await saveGraph(p.store, g);
      const loaded = need(await loadGraph(p.store, g.id), "saved graph");
      expect(status(loaded).apply).toBe("outcome_unknown");
      expect(() => retryNode(loaded, "apply")).toThrow(/outcome is unknown/i);
      expect(() => retryNode(g, "apply")).toThrow(/outcome is unknown/i);
    },
  );

  it("rejecting the review skips the apply node and leaves the repository untouched", async () => {
    const { p, calls } = host();
    const g = draft(p);
    await runGraph(await graphHost(p), g);
    decide(g, "review", "reject");
    await runGraph(await graphHost(p), g);
    expect(status(g)).toEqual({ src: "done", docs: "done", review: "rejected", apply: "skipped" });
    expect(calls).not.toContain("Apply the change");
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(ORIGINAL);
  });

  it("targets: a node's run never reaches the web, mail, a write it was not given, or anything past the project", async () => {
    const { p } = host({ rogue: new Set<Step>(["Read source"]) });
    const before = repoState();

    // The platform a read node sees: one read action, nothing invocable beyond it, no processes, mail, work or worktrees.
    const scoped = nodePlatform(p, nodeActions("read", ACTIONS));
    expect((await scoped.listTools()).map((a) => a.id)).toEqual(["editor.read.v1"]);
    for (const id of ["web.fetch.v1", "mail.send.v1", "editor.write.v1", "files.delete.v1"]) {
      await expect(scoped.invoke(id, {}, "t")).rejects.toThrow("not available to this task-graph step");
    }
    expect([scoped.bgStart, scoped.bgKill, scoped.mail, scoped.work, scoped.createWorktree, scoped.finishChildWorktree])
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(p.invocations).toEqual([]);

    // A read node whose model asks for all of them anyway: none reaches the platform and the repository is untouched.
    const g = draft(p);
    await runGraph(await graphHost(p), g);
    expect(status(g)).toMatchObject({ src: "done", docs: "done", review: "awaiting_decision", apply: "pending" });
    expect(p.invocations.map((i) => i.action).sort()).toEqual(["editor.read.v1"]);
    expect(repoState()).toEqual(before);
  });
});
