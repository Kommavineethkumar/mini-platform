import { expect, it, vi } from "vitest";
import { ChildJobs } from "../src/core/child-jobs";
import { isolatedChildPlatform } from "../src/core/child-worktree";
import { ChildControl } from "../src/core/child-control";
import { RunGuard } from "../src/core/guard";
import { runTurn } from "../src/core/loop";
import type { ContentBlock, ModelMessage, Run } from "../src/core/types";
import { FakePlatform, opts, text, tool, done } from "./fake";

const report = (): ContentBlock => ({ type: "tool_result", toolUseId: "t", content: "finished" });
function fixture() {
  const p = Object.assign(new FakePlatform(), { asyncChildren: true });
  const run = { id: "parent", childJobs: [] } as unknown as Run;
  return { p, run, jobs: new ChildJobs(p, run, Math.random().toString(), 0, async () => {}) };
}
function platform() {
  return Object.assign(new FakePlatform(), {
    createWorktree: vi.fn(async () => ({ path: "/repo/.mini/worktrees/child", repo: "/repo", workspaceFolder: "/repo", branch: "child" })),
    bgStart: vi.fn(async (_input: { command: string; cwd?: string }) => ({ taskId: "bg" })),
    runHookCommand: vi.fn(async (_input: { command: string; stdin: string; timeoutMs: number; cwd?: string }) => ({})),
  });
}
it("confines background commands, hooks and nested worktree creation", async () => {
  const p = platform(); const { platform: child } = await isolatedChildPlatform(p, { isolation: "worktree" });
  await child.bgStart!({ command: "touch" });
  expect(p.bgStart.mock.calls[0][0].cwd).toBe("/repo/.mini/worktrees/child");
  await expect(child.bgStart!({ command: "touch", cwd: "/repo" })).rejects.toThrow("outside");
  await child.runHookCommand!({ command: "pwd", stdin: "", timeoutMs: 10 });
  expect(p.runHookCommand.mock.calls[0][0].cwd).toBe("/repo/.mini/worktrees/child");
  await expect(child.createWorktree!({ branch: "escape" })).rejects.toThrow();
});
it("writes editor and files paths using their workspace-relative contracts", async () => {
  const p = platform(); const writes = new Map<string, string>();
  p.invoke = async (action, input) => {
    if (!input || typeof input !== "object" || !("path" in input) || typeof input.path !== "string") throw new Error("path required");
    // Editor strips a leading slash; Files rejects it. Both prepend the workspace.
    if (action.startsWith("files.") && input.path.startsWith("/")) throw new Error("absolute path");
    writes.set(`/repo/${input.path.replace(/^\/+/, "")}`, String("content" in input ? input.content : ""));
    return { status: "ok", output: {}, invocation: "test" };
  };
  const { platform: child } = await isolatedChildPlatform(p, { isolation: "worktree" });
  await child.invoke("editor.write.v1", { path: "src/a.ts", content: "editor" }, "task");
  await child.invoke("files.write.v1", { path: "src/b.ts", content: "files" }, "task");
  expect(writes.get("/repo/.mini/worktrees/child/src/a.ts")).toBe("editor");
  expect(writes.get("/repo/.mini/worktrees/child/src/b.ts")).toBe("files");
  await child.invoke("files.list.v1", {}, "task");
  expect(writes.has("/repo/.mini/worktrees/child")).toBe(true);
});
it("releases four blocked slots after grace and fences late completions", async () => {
  vi.useFakeTimers();
  try {
    const h = fixture(); let release!: (r: ContentBlock) => void;
    const blocked = new Promise<ContentBlock>((r) => { release = r; });
    const controls: ChildControl[] = [];
    for (let i = 0; i < 4; i++) h.jobs.start(async (bind, lifetime) => {
      const control = new ChildControl(h.p.store); control.bind(`run-${i}`); controls.push(control);
      lifetime.own(() => control.cancel()); bind(`run-${i}`); return blocked;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(controls).toHaveLength(4);
    const settled = h.jobs.settle(true);
    await vi.advanceTimersByTimeAsync(31_000); await settled;
    expect(controls.every((control) => control.signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(() => h.jobs.start(async () => report())).not.toThrow();
    await vi.advanceTimersByTimeAsync(1);
    release(report()); await h.jobs.wait();
    expect(h.jobs.list().slice(0, 4).every((j) => j.state === "stopped" && !j.resultRef)).toBe(true);
    const next = new Promise<ContentBlock>(() => {});
    for (let i = 0; i < 4; i++) h.jobs.start(async (bind) => { bind(`next-${i}`); return next; });
    expect(() => h.jobs.start(async () => report())).toThrow("At most 4");
    const cleanup = h.jobs.settle(true); await vi.advanceTimersByTimeAsync(31_000); await cleanup;
  } finally { vi.useRealTimers(); }
});
it("recovers a report committed before mailbox acknowledgement exactly once", async () => {
  const h = fixture(); h.jobs.start(async () => report()); await h.jobs.wait();
  await h.p.store.set("saved-run", structuredClone(h.run));
  const notices = await h.jobs.notices();
  expect(h.jobs.list()[0].delivered).toBe(false);
  const history: ModelMessage[] = notices.map((content) => ({ role: "user", content }));
  await h.p.store.set("saved-history", history);
  const savedHistory = (await h.p.store.get<ModelMessage[]>("saved-history"))!;
  const pending = (await h.p.store.get<Run>("saved-run"))!;
  const recovered = new ChildJobs(h.p, pending, "recovered", 0, async () => {});
  expect(await recovered.notices(savedHistory)).toEqual([]);
  expect(recovered.list()[0].delivered).toBe(true);
  expect(await recovered.notices(savedHistory)).toEqual([]);
});
it("consumes agent_send in the child's next model request", async () => {
  const { p, jobs } = fixture();
  let release!: (value: ContentBlock) => void;
  const blocked = new Promise<ContentBlock>((resolve) => { release = resolve; });
  const jobId = jobs.start(async (bind) => { bind("child"); return blocked; });
  await Promise.resolve();
  const control = new ChildControl(p.store); control.bind("child");
  let calls = 0;
  p.complete = async function* (req) {
    this.requests.push(structuredClone(req));
    if (++calls === 1) {
      await jobs.execute({ id: "send", name: "agent_send", input: { id: jobId, text: "inspect the retry branch" } });
      yield tool("t", "todo", { items: [] }); yield done("tool_use");
    } else { yield text("finished"); yield done(); }
  };
  try {
    await runTurn(p, { text: "child task", options: opts({ control, parent: { runId: "parent", stepId: "step", guard: new RunGuard("full") } }) });
    expect(JSON.stringify(p.requests[1].messages)).toContain("inspect the retry branch");
  } finally { control.dispose(); release(report()); await jobs.wait(); }
});

it("rejects symlinks, traversal and absolute escapes before dispatch", async () => {
  const p = Object.assign(platform(), { statPath: vi.fn(async (path: string) => ({ kind: path.endsWith("/link") ? "symlink" : "dir" })) });
  const { platform: child } = await isolatedChildPlatform(p, { isolation: "worktree" });
  for (const path of ["../parent", "/repo/parent", "link/secret"]) {
    await expect(child.invoke("editor.write.v1", { path, content: "x" }, "task")).rejects.toThrow();
    await expect(child.bgStart!({ command: "pwd", cwd: path })).rejects.toThrow();
  }
  expect(p.invocations).toHaveLength(0);
  expect(p.bgStart).not.toHaveBeenCalled();
});

it.each([
  { repo: "/w/proj", workspaceFolder: "/w", path: "/w/proj/.mini/worktrees/child", prefix: "proj/.mini/worktrees/child" },
  { repo: "/w", workspaceFolder: "/w/sub", path: "/w/sub/child", prefix: "child" },
  { repo: "/w", workspaceFolder: "/", path: "/w/child", prefix: "w/child" },
])("uses the workspace folder for editor/files paths: $workspaceFolder, $repo", async (wt) => {
  const p = Object.assign(platform(), {
    createWorktree: async () => ({ ...wt, branch: "child" }),
    statPath: vi.fn(async (_path: string) => ({ kind: "dir" })),
  });
  const { platform: child } = await isolatedChildPlatform(p, { isolation: "worktree" });
  await child.invoke("editor.write.v1", { path: "src/a.ts", content: "x" }, "task");
  await child.invoke("files.move.v1", { source: `${wt.path}/a`, destination: `${wt.prefix}/b` }, "task");
  expect(p.invocations[0].input).toEqual({ path: `${wt.prefix}/src/a.ts`, content: "x" });
  expect(p.invocations[1].input).toMatchObject({ source: `${wt.prefix}/a`, destination: `${wt.prefix}/b` });
  expect(p.statPath).toHaveBeenCalledWith(`${wt.path}/src/a.ts`);
});

it.each([
  { repo: "/w", workspaceFolder: "/w/sub", path: "/w/.mini/worktrees/child", error: "outside the workspace" },
  { repo: "/w", workspaceFolder: "/w/sub", path: "/w/submarine/child", error: "outside the workspace" },
  { repo: "/w", path: "/w/.mini/worktrees/child", error: "Workspace folder is unknown" },
])("refuses unreachable editor/files actions and confines processes: $path", async (wt) => {
  const p = Object.assign(new FakePlatform(), {
    createWorktree: async () => ({ ...wt, branch: "child" }),
    bgStart: vi.fn(async (_input: { command: string; cwd?: string }) => ({ taskId: "bg" })),
  });
  const { platform: child } = await isolatedChildPlatform(p, { isolation: "worktree" });
  for (const action of ["editor.write.v1", "files.write.v1", "files.list.v1"]) {
    await expect(child.invoke(action, { path: "a" }, "task")).rejects.toThrow(wt.error);
  }
  expect(p.invocations).toHaveLength(0);
  await child.invoke("shell.command.v1", { command: "pwd" }, "task");
  expect(p.invocations[0].input).toEqual({ command: "pwd", cwd: wt.path });
  await child.bgStart!({ command: "pwd" });
  expect(p.bgStart.mock.calls[0][0].cwd).toBe(wt.path);
  await expect(child.bgStart!({ command: "pwd", cwd: wt.repo })).rejects.toThrow("outside");
});

it("polls and stops without setInterval, which the worker runtime does not have", async () => {
  vi.useFakeTimers();
  const missing = ["setInterval", "clearInterval"] as const;
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = missing.map((k) => g[k]);
  try {
    for (const k of missing) delete g[k];
    const control = new ChildControl(new FakePlatform().store);
    const poll = vi.spyOn(control, "poll");
    control.bind("child");
    await vi.advanceTimersByTimeAsync(1600);
    expect(poll.mock.calls.length).toBeGreaterThanOrEqual(2);
    control.cancel();
    const seen = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(poll.mock.calls.length).toBe(seen);
  } finally {
    missing.forEach((k, i) => { g[k] = saved[i]; });
    vi.useRealTimers();
  }
});

it("keeps one poll chain when bind runs again while a poll is in flight", async () => {
  vi.useFakeTimers();
  try {
    const control = new ChildControl(new FakePlatform().store);
    let release = () => {};
    const poll = vi.spyOn(control, "poll")
      .mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }))
      .mockResolvedValue(undefined);
    control.bind("child");
    await vi.advanceTimersByTimeAsync(500);
    expect(poll).toHaveBeenCalledTimes(1);
    control.bind("child-again");
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    const seen = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(poll.mock.calls.length - seen).toBe(4);
    control.cancel();
  } finally {
    vi.useRealTimers();
  }
});
