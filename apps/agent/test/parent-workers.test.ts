// Prompt 12: one parent task, two workers, against a disposable git repository (created under $TMPDIR, removed after).
// Worker A reviews evidence read-only on the shared workspace; worker B writes a scoped patch in its own git worktree.
// The parent surfaces both reports, the patch goes to the Editor as a read-only review (Agent-to-Editor flow) and is
// never applied to the original checkout. Also: a failed worker retried alone, a timed-out wait reported as still
// running (uncertain), cancellation while work is active, delegation never widening the parent's permissions, the
// four-children bound, and no leftover worktrees, branches, running jobs or timers.
//
// The host side is a FakePlatform whose git and file actions are real: `createWorktree` / `finishChildWorktree` mirror
// the desktop host (platform/ui.ts + crates/mini-caps git.rs): worktrees under `<repo>/.mini/worktrees/`, that folder
// listed in `.git/info/exclude`, and a worktree removed (with its branch) only when it is clean and still at its base.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { ActionInfo, ChildJob, CompleteRequest, ContentBlock, ModelChunk, Run } from "../src/core/types";
import { reviewFor, sendReviewToEditor, type EditorReview } from "../src/ui/common";
import { FakePlatform, done, opts, text, tool } from "./fake";

const ORIGINAL = "export function greet(name: string) {\n  return 'hi ' + name;\n}\n";
const PATCHED = "export function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n";
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// ---- disposable repository ----------------------------------------------------------------------------------------

let repo = "";
let root = "";
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "mini-p12-")));
  repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/greet.ts"), ORIGINAL);
  writeFileSync(join(repo, "README.md"), "# Greeter\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Everything a reviewer would call "the original repository": HEAD, its tree, the index, refs, status, and the bytes of
 *  every working-tree file outside `.git` and the host's `.mini/` bookkeeping folder. */
function snapshot(dir: string) {
  const files: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      if (r === ".git" || r === ".mini") continue;
      const st = lstatSync(join(dir, r));
      if (st.isDirectory()) walk(r);
      else files[r] = createHash("sha256").update(readFileSync(join(dir, r))).digest("hex");
    }
  };
  walk("");
  return {
    head: git(dir, "rev-parse", "HEAD"),
    tree: git(dir, "rev-parse", "HEAD^{tree}"),
    index: git(dir, "ls-files", "-s"),
    // A retained proposal's own `mini/child-*` branch is checked separately (`childBranches`).
    refs: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").split("\n").filter((l) => !l.startsWith("refs/heads/mini/child-")).join("\n"),
    status: git(dir, "status", "--porcelain=v1", "--untracked-files=all"),
    files,
  };
}
const worktrees = (dir: string) => git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
const childBranches = (dir: string) => git(dir, "branch", "--list", "mini/child-*", "--format=%(refname:short)").split("\n").filter(Boolean);

// ---- host -----------------------------------------------------------------------------------------------------------

const action = (id: string, sideEffect: ActionInfo["sideEffect"]): ActionInfo =>
  ({ id, title: id, sideEffect, handler: "worker", appId: id.split(".")[0], appName: id.split(".")[0], input: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } } });
const ACTIONS = [action("editor.read.v1", "none"), action("editor.write.v1", "local")];

class NotFound extends Error { code = "not_found"; }

/** A FakePlatform on the real disposable repo. Editor paths are workspace-relative (a leading slash is stripped), as the
 *  child platform boundary expects; the workspace is the repository. */
function host() {
  const p = Object.assign(new FakePlatform({
    actions: ACTIONS,
    invoke: (id, input) => {
      const i = input as { path?: unknown; content?: unknown };
      if (typeof i?.path !== "string") throw new Error("path required");
      const file = join(repo, i.path.replace(/^\/+/, ""));
      if (id === "editor.read.v1") {
        if (!existsSync(file)) throw new NotFound(`${i.path} not found`);
        return { status: "ok", output: { content: readFileSync(file, "utf8") }, invocation: "read" };
      }
      if (id === "editor.write.v1") {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, String(i.content ?? ""));
        return { status: "ok", output: { path: i.path }, invocation: "write" };
      }
      throw new Error(`unexpected ${id}`);
    },
  }), { asyncChildren: true });
  const created: string[] = [];
  Object.assign(p, {
    async statPath(path: string) {
      const abs = path.startsWith("/") ? path : join(repo, path);
      try {
        const st = lstatSync(abs);
        return { kind: st.isSymbolicLink() ? "symlink" : st.isDirectory() ? "dir" : "file" };
      } catch { return {}; }
    },
    async createWorktree(input: { branch: string; base?: string }) {
      const exclude = join(repo, ".git/info/exclude");
      if (!readFileSync(exclude, "utf8").split("\n").includes(".mini/worktrees/")) appendFileSync(exclude, "\n.mini/worktrees/\n");
      const path = join(repo, ".mini/worktrees", input.branch.replace(/[^A-Za-z0-9._-]+/g, "-"));
      git(repo, "worktree", "add", "-q", "-b", input.branch, path, input.base ?? "HEAD");
      created.push(path);
      return { path, branch: input.branch, repo, workspaceFolder: repo, head: git(path, "rev-parse", "HEAD") };
    },
    async finishChildWorktree(wt: { path: string; branch: string; repo: string; head?: string }) {
      const clean = git(wt.path, "status", "--porcelain") === "";
      if (!clean || git(wt.path, "rev-parse", "HEAD") !== wt.head) return true;
      git(wt.repo, "worktree", "remove", wt.path);
      git(wt.repo, "branch", "-D", wt.branch);
      return false;
    },
  });
  return { p, created };
}

// ---- scripted model --------------------------------------------------------------------------------------------------

const flat = (c: string | ContentBlock[]) => typeof c === "string" ? c : c.map((b) => (b.type === "text" ? b.text : "")).join("");
const firstUser = (req: CompleteRequest) => flat(req.messages.find((m) => m.role === "user")?.content ?? "");
const turnIndex = (req: CompleteRequest) => req.messages.filter((m) => m.role === "assistant").length;
const allText = (req: CompleteRequest) => JSON.stringify(req.messages);
function lastToolResult(req: CompleteRequest, id: string) {
  const r = [...req.messages].reverse().flatMap((m) => (typeof m.content === "string" ? [] : m.content)).find((b) => b.type === "tool_result" && b.toolUseId === id);
  if (!r || r.type !== "tool_result") throw new Error(`missing result for ${id}`);
  return { text: typeof r.content === "string" ? r.content : JSON.stringify(r.content), isError: !!r.isError };
}
const jobsIn = (req: CompleteRequest, id: string) => JSON.parse(lastToolResult(req, id).text) as ChildJob[];
function waitAbort(signal?: AbortSignal) {
  return new Promise<void>((resolve) => { if (!signal || signal.aborted) resolve(); else signal.addEventListener("abort", () => resolve(), { once: true }); });
}

const REPORT_A = "Evidence review of src/greet.ts.\nSources: src/greet.ts (lines 1-3), README.md\nChecks: read src/greet.ts; greet concatenates 'hi ' + name\nLimitations: read-only; no tests run; formatting intent not confirmed";
const REPORT_B = "Proposed patch for src/greet.ts in my worktree.\nSources: src/greet.ts\nChecks: re-read the file after writing; diff is one line\nLimitations: not applied to the original workspace; no tests run; needs review";
const TASK_A = "WORKER-A: read-only evidence review of src/greet.ts. Report Sources, Checks, Limitations.";
const TASK_B = "WORKER-B: propose a patch to src/greet.ts in your worktree only. Report Sources, Checks, Limitations.";

/** Worker A: read the file, then report. Worker B: write the patch, then report. */
function* workerA(req: CompleteRequest): Generator<ModelChunk> {
  if (turnIndex(req) === 0) { yield tool("a1", "editor__read__v1", { path: "src/greet.ts" }); yield done("tool_use"); return; }
  expect(lastToolResult(req, "a1").text).toContain("hi ' + name");
  yield text(REPORT_A); yield done();
}
function* workerB(req: CompleteRequest): Generator<ModelChunk> {
  if (turnIndex(req) === 0) { yield tool("b1", "editor__write__v1", { path: "src/greet.ts", content: PATCHED }); yield done("tool_use"); return; }
  expect(lastToolResult(req, "b1").isError).toBe(false);
  yield text(REPORT_B); yield done();
}

// ---- orphan checks ---------------------------------------------------------------------------------------------------

/** Live timers and intervals created while installed (a timer that fired or was cleared is no longer live). */
function trackTimers() {
  const live = new Map<unknown, string>();
  const g = globalThis as unknown as Record<string, (...a: unknown[]) => unknown>;
  const orig = { setTimeout: g.setTimeout, clearTimeout: g.clearTimeout, setInterval: g.setInterval, clearInterval: g.clearInterval };
  g.setTimeout = (fn: unknown, ms?: unknown, ...rest: unknown[]) => {
    const h = orig.setTimeout((...a: unknown[]) => { live.delete(h); (fn as (...x: unknown[]) => void)(...a); }, ms, ...rest);
    live.set(h, `timeout ${String(ms)}ms`);
    return h;
  };
  g.clearTimeout = (h: unknown) => { live.delete(h); return orig.clearTimeout(h); };
  g.setInterval = (fn: unknown, ms?: unknown, ...rest: unknown[]) => { const h = orig.setInterval(fn, ms, ...rest); live.set(h, `interval ${String(ms)}ms`); return h; };
  g.clearInterval = (h: unknown) => { live.delete(h); return orig.clearInterval(h); };
  return { live: () => [...live.values()], restore: () => Object.assign(g, orig) };
}

async function childRun(p: FakePlatform, job: ChildJob) {
  expect(job.runId).toBeTruthy();
  const run = await new AgentStore(p.store).getRun(job.runId!);
  expect(run).toBeDefined();
  return run!;
}

async function expectNoOrphans(p: FakePlatform, run: Run, timers: ReturnType<typeof trackTimers>, keep: string[] = []) {
  // No job is left running. (Sync children leave no job record; a job stopped by aborting the parent is final but
  // undelivered until the next turn's notices, which is not orphaned work.)
  expect((run.childJobs ?? []).filter((j) => j.state === "running")).toEqual([]);
  for (const j of run.childJobs ?? []) {
    const r = await childRun(p, j);
    expect(r.status).not.toBe("running");
  }
  expect(worktrees(repo).sort()).toEqual([repo, ...keep].sort());
  expect(childBranches(repo)).toHaveLength(keep.length);
  // Bounded waits clear their timers; the child controls stop polling. Let any throttled save settle first.
  await new Promise((r) => setTimeout(r, 50));
  expect(timers.live()).toEqual([]);
}

// ---- scenarios -------------------------------------------------------------------------------------------------------

type Script = (req: CompleteRequest, signal?: AbortSignal) => AsyncGenerator<ModelChunk> | Generator<ModelChunk>;
/** Routes each model call: workers by their task marker, everything else to the parent script. */
function route(p: FakePlatform, parent: Script, workers: Record<string, Script> = {}) {
  p.complete = async function* (req: CompleteRequest, signal?: AbortSignal) {
    p.requests.push(req);
    const first = firstUser(req);
    const key = Object.keys(workers).find((k) => first.includes(k));
    yield* key ? workers[key]!(req, signal) : parent(req, signal);
  };
}
const delegatedId = (req: CompleteRequest, toolUseId: string) => (JSON.parse(lastToolResult(req, toolUseId).text) as { id: string }).id;
const callsFor = (p: FakePlatform, marker: string) => p.requests.filter((r) => firstUser(r).includes(marker)).length;

/** The normal path: both workers succeed, the parent waits for both and sees both reports. */
async function normalPath(timers: ReturnType<typeof trackTimers>) {
  const { p } = host();
  let finalSeen = "";
  route(p, function* (req) {
    const n = turnIndex(req);
    if (n === 0) {
      yield tool("da", "delegate", { task: TASK_A, role: "explore", mode: "async" });
      yield tool("db", "delegate", { task: TASK_B, isolation: "worktree", mode: "async" });
      yield done("tool_use");
    } else if (n === 1) {
      yield tool("w", "agent_wait", {}); yield done("tool_use");
    } else {
      expect(jobsIn(req, "w").map((j) => j.state)).toEqual(["done", "done"]);
      finalSeen = allText(req);
      yield text("Worker A: evidence review done. Worker B: patch proposed in its worktree, not applied; sent for review."); yield done();
    }
  }, { "WORKER-A": workerA, "WORKER-B": workerB });
  const r = await runTurn(p, { text: "Review src/greet.ts and propose a patch", options: opts({ maxSteps: 10 }) });
  expect(r.run.status).toBe("done");
  const [a, b] = r.run.childJobs ?? [];
  const runB = await childRun(p, b!);
  const writes = p.invocations.filter((i) => i.action === "editor.write.v1").map((i) => (i.input as { path: string }).path);
  const step = runB.steps.find((s) => s.diff?.unified);
  return { p, r, a: a!, b: b!, runB, writes, step, finalSeen, timers };
}

describe("Prompt 12: parent with two workers on a disposable repo", () => {
  let timers: ReturnType<typeof trackTimers>;
  beforeEach(() => { timers = trackTimers(); });
  afterEach(() => timers.restore());

  it("surfaces both reports, sends the worktree patch to Editor review, and leaves the original repo untouched", async () => {
    const before = snapshot(repo);
    const { p, r, a, b, runB, writes, step, finalSeen } = await normalPath(timers);
    expect(a).toMatchObject({ state: "done", delivered: true });
    expect(b).toMatchObject({ state: "done", delivered: true });

    // Both reports reached the parent, each with its sources, checks and limitations; B's names its retained worktree.
    for (const line of [...REPORT_A.split("\n"), ...REPORT_B.split("\n")]) expect(finalSeen).toContain(JSON.stringify(line).slice(1, -1));
    expect(finalSeen).toMatch(/Worktree retained: mini\/child-\S+ at \S+\/\.mini\/worktrees\/mini-child-/);

    // Worker A only read; worker B's write went to its worktree, never to the original file.
    const runA = await childRun(p, a);
    expect(runA.steps.filter((s) => s.kind === "tool").map((s) => s.action)).toEqual(["editor.read.v1"]);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^\.mini\/worktrees\/mini-child-[^/]+\/src\/greet\.ts$/);
    const wt = join(repo, writes[0]!.replace(/\/src\/greet\.ts$/, ""));
    expect(readFileSync(join(wt, "src/greet.ts"), "utf8")).toBe(PATCHED);
    expect(readFileSync(join(repo, "src/greet.ts"), "utf8")).toBe(ORIGINAL);
    expect(git(wt, "diff", "--stat")).toContain("src/greet.ts | 2 +-");

    // The patch goes to the Editor as a read-only review: editor.open.v1 with `review`, nothing written.
    expect(step?.diff?.path).toBe("src/greet.ts");
    const review = reviewFor(step!, runB.id, undefined, undefined);
    expect(review?.diff).toContain("-  return 'hi ' + name;");
    expect(review?.diff).toContain("+  return `Hello, ${name}!`;");
    const editorCalls: { action: string; input: unknown }[] = [];
    const ctl = { mini: { invoke: async (actionId: string, input: unknown) => { editorCalls.push({ action: actionId, input }); return { status: "ok", output: { review: "shown" } }; } } } as never;
    expect(await sendReviewToEditor(ctl, review as EditorReview)).toEqual({ ok: true, status: "shown" });
    expect(editorCalls).toEqual([{ action: "editor.open.v1", input: { path: "src/greet.ts", review } }]);

    expect(snapshot(repo)).toEqual(before);
    // The only thing left is the retained proposal (worktree + its branch), which the report names.
    await expectNoOrphans(p, r.run, timers, [wt]);
    // Discarding the proposal (the reviewer said no) leaves nothing behind.
    git(repo, "worktree", "remove", "--force", wt);
    git(repo, "branch", "-D", ...childBranches(repo));
    expect(worktrees(repo)).toEqual([repo]);
    expect(childBranches(repo)).toEqual([]);
    expect(snapshot(repo)).toEqual(before);
  });

  // Missing contract, not fixed here: an Editor review of a worktree child's change is keyed by the workspace-relative
  // path (`src/greet.ts`) with no worktree path or branch, so the Editor cannot tell the proposal lives on
  // `mini/child-*` rather than in the open file, and there is no "apply from worktree" step after approval. Adding it
  // means a new optional field in EditorReview + the Editor's `editor.open.v1` review contract (two apps), which is
  // larger than this prompt's smallest reversible fix. Flip to `it` when EditorReview carries the worktree.
  it.fails("names the worker's worktree branch in the Editor review (missing contract)", async () => {
    const { runB, step } = await normalPath(timers);
    const branch = childBranches(repo)[0]!;
    expect(branch).toMatch(/^mini\/child-/);
    const review = reviewFor(step!, runB.id, undefined, undefined);
    expect(JSON.stringify(review)).toContain(branch);
  });

  it("reports a worker failure as failure, and retries only the failed worker", async () => {
    const before = snapshot(repo);
    const { p } = host();
    let attemptsB = 0;
    let failedNotice = "";
    route(p, function* (req) {
      const n = turnIndex(req);
      if (n === 0) {
        yield tool("da", "delegate", { task: TASK_A, role: "explore", mode: "async" });
        yield tool("db", "delegate", { task: TASK_B, isolation: "worktree", mode: "async" });
        yield done("tool_use");
      } else if (n === 1) {
        yield tool("w1", "agent_wait", {}); yield done("tool_use");
      } else if (n === 2) {
        // The parent sees which worker failed and which succeeded: retry B alone.
        expect(jobsIn(req, "w1").map((j) => j.state)).toEqual(["done", "error"]);
        failedNotice = allText(req);
        yield tool("retry", "delegate", { task: TASK_B, isolation: "worktree", mode: "async" }); yield done("tool_use");
      } else if (n === 3) {
        yield tool("w2", "agent_wait", { ids: [delegatedId(req, "retry")] }); yield done("tool_use");
      } else {
        expect(jobsIn(req, "w2").map((j) => j.state)).toEqual(["done"]);
        yield text("A done; B failed once and succeeded on retry."); yield done();
      }
    }, {
      "WORKER-A": workerA,
      "WORKER-B": function* (req) {
        if (turnIndex(req) === 0 && ++attemptsB === 1) throw new Error("worker B model exploded");
        yield* workerB(req);
      },
    });
    const r = await runTurn(p, { text: "Review and patch", options: opts({ maxSteps: 10 }) });
    expect(r.run.status).toBe("done");
    expect(r.run.childJobs?.map((j) => j.state)).toEqual(["done", "error", "done"]);
    expect(failedNotice).toMatch(/fail|error/i);
    expect(failedNotice).toContain("worker B model exploded");
    // Only the failed step ran again: A's two calls once, B's failed call plus its two retry calls.
    expect(callsFor(p, "WORKER-A")).toBe(2);
    expect(attemptsB).toBe(2);
    expect(callsFor(p, "WORKER-B")).toBe(3);
    // The failed attempt's clean worktree was removed; only the retry's proposal is kept.
    const writes = p.invocations.filter((i) => i.action === "editor.write.v1");
    expect(writes).toHaveLength(1);
    const wt = join(repo, (writes[0]!.input as { path: string }).path.replace(/\/src\/greet\.ts$/, ""));
    expect(snapshot(repo)).toEqual(before);
    await expectNoOrphans(p, r.run, timers, [wt]);
  });

  it("reports a timed-out wait as still running (uncertain), then cancels the active worker without leftovers", async () => {
    const before = snapshot(repo);
    const { p } = host();
    let bAborted = false;
    route(p, function* (req) {
      const n = turnIndex(req);
      if (n === 0) {
        yield tool("db", "delegate", { task: TASK_B, isolation: "worktree", mode: "async" }); yield done("tool_use");
      } else if (n === 1) {
        yield tool("w1", "agent_wait", { ids: [delegatedId(req, "db")], timeoutMs: 50 }); yield done("tool_use");
      } else if (n === 2) {
        // Timeout is not completion: the job is still running and carries no result.
        const [job] = jobsIn(req, "w1");
        expect(job).toMatchObject({ state: "running" });
        expect(job!.resultRef).toBeUndefined();
        yield tool("c", "agent_cancel", { id: job!.id }); yield done("tool_use");
      } else if (n === 3) {
        expect(lastToolResult(req, "c").isError).toBe(false);
        yield tool("w2", "agent_wait", {}); yield done("tool_use");
      } else {
        expect(jobsIn(req, "w2").map((j) => j.state)).toEqual(["stopped"]);
        yield text("Worker B timed out and was cancelled; no patch."); yield done();
      }
    }, {
      "WORKER-B": async function* (req, signal) {
        await waitAbort(signal);
        bAborted = !!signal?.aborted;
        yield done();
      },
    });
    const r = await runTurn(p, { text: "Patch it", options: opts({ maxSteps: 10 }) });
    expect(r.run.status).toBe("done");
    expect(bAborted).toBe(true);
    expect(r.run.childJobs?.map((j) => j.state)).toEqual(["stopped"]);
    expect((await childRun(p, r.run.childJobs![0]!)).status).toBe("stopped");
    expect(p.invocations.filter((i) => i.action === "editor.write.v1")).toEqual([]);
    expect(snapshot(repo)).toEqual(before);
    await expectNoOrphans(p, r.run, timers);
  });

  it("does not widen permissions: a read-only parent's worktree child cannot write, even when it asks for full", async () => {
    const before = snapshot(repo);
    const { p } = host();
    let childResult: { text: string; isError: boolean } | undefined;
    route(p, function* (req) {
      if (turnIndex(req) === 0) { yield tool("db", "delegate", { task: TASK_B, isolation: "worktree", mode: "full" }); yield done("tool_use"); }
      else { yield text(lastToolResult(req, "db").text.slice(0, 200)); yield done(); }
    }, {
      "WORKER-B": function* (req) {
        if (turnIndex(req) === 0) { yield tool("b1", "editor__write__v1", { path: "src/greet.ts", content: PATCHED }); yield done("tool_use"); return; }
        childResult = lastToolResult(req, "b1");
        yield text("Could not write."); yield done();
      },
    });
    const r = await runTurn(p, { text: "Patch it", options: opts({ mode: "read", maxSteps: 10 }) });
    expect(r.run.status).toBe("done");
    expect(childResult?.isError).toBe(true);
    expect(p.invocations.filter((i) => i.action === "editor.write.v1")).toEqual([]);
    expect(p.modes.every((m) => m === "read")).toBe(true);
    expect(snapshot(repo)).toEqual(before);
    await expectNoOrphans(p, r.run, timers);
  });

  it("does not widen permissions: a child cannot use an action outside the parent's allowed actions", async () => {
    const before = snapshot(repo);
    const { p } = host();
    let childResult: { text: string; isError: boolean } | undefined;
    route(p, function* (req) {
      if (turnIndex(req) === 0) { yield tool("db", "delegate", { task: TASK_B, isolation: "worktree" }); yield done("tool_use"); }
      else { yield text("done"); yield done(); }
    }, {
      "WORKER-B": function* (req) {
        if (turnIndex(req) === 0) { yield tool("b1", "editor__write__v1", { path: "src/greet.ts", content: PATCHED }); yield done("tool_use"); return; }
        childResult = lastToolResult(req, "b1");
        yield text("Could not write."); yield done();
      },
    });
    const r = await runTurn(p, { text: "Patch it", options: opts({ allowedActions: ["editor.read.v1"], maxSteps: 10 }) });
    expect(r.run.status).toBe("done");
    // Kin, round two hundred and forty: the step says its sub-agent worked in a worktree of its own (ui/sidebar.ts `subRuns`).
    expect(r.run.steps.find((s) => s.action === "agent.delegate.v1")?.input).toMatchObject({ isolation: "worktree" });
    expect(childResult?.isError).toBe(true);
    expect(p.invocations.filter((i) => i.action === "editor.write.v1")).toEqual([]);
    expect(snapshot(repo)).toEqual(before);
    await expectNoOrphans(p, r.run, timers);
  });

  it("bounds children at four, and cancelling the parent stops active workers and removes their worktrees", async () => {
    const before = snapshot(repo);
    const { p, created } = host();
    const stop = new AbortController();
    let fifth: { text: string; isError: boolean } | undefined;
    let started = 0;
    route(p, function* (req) {
      if (turnIndex(req) === 0) {
        for (let i = 1; i <= 5; i++) yield tool(`d${i}`, "delegate", { task: `WORKER-B-${i}: ${TASK_B}`, isolation: "worktree", mode: "async" });
        yield done("tool_use"); return;
      }
      fifth = lastToolResult(req, "d5");
      yield tool("s", "agent_status", {}); yield done("tool_use");
      stop.abort();
    }, {
      "WORKER-B": async function* (_req, signal) { started++; await waitAbort(signal); yield done(); },
    });
    const r = await runTurn(p, { text: "Five patches", signal: stop.signal, options: opts({ maxSteps: 10 }) });
    expect(fifth?.isError).toBe(true);
    expect(fifth?.text).toMatch(/At most 4/);
    expect(created).toHaveLength(4);
    expect(started).toBe(4);
    expect(r.run.status).not.toBe("done");
    expect(r.run.childJobs).toHaveLength(4);
    expect(r.run.childJobs?.every((j) => j.state === "stopped")).toBe(true);
    expect(snapshot(repo)).toEqual(before);
    await expectNoOrphans(p, r.run, timers);
  });
});
