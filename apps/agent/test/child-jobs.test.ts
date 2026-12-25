import { describe, expect, it, vi } from "vitest";
import { ChildControl } from "../src/core/child-control";
import { ChildJobs } from "../src/core/child-jobs";
import { isolatedChildPlatform, resolveChildInput } from "../src/core/child-worktree";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { MemoryKv } from "../src/core/store";
import { VIRTUAL_TOOLS } from "../src/core/virtual";
import type { AgentPlatform, ContentBlock, Run } from "../src/core/types";
import { done, FakePlatform, opts, text, tool } from "./fake";

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; }
const report = (content = "report"): ContentBlock => ({ type: "tool_result", toolUseId: "t", content });
function jobs(depth = 0, root = Math.random().toString()) {
  const p = Object.assign(new FakePlatform(), { asyncChildren: true });
  const run = { id: "parent", childJobs: [] } as unknown as Run;
  const save = vi.fn(async () => {});
  return { p, run, save, jobs: new ChildJobs(p, run, root, depth, save) };
}

/** The child wrote and emitted its terminal trace; a later lookup of just that record is unavailable. */
function hideTerminalChildTrace(p: FakePlatform, status: "done" | "stopped") {
  let trace: string | undefined;
  const emit = p.emit.bind(p);
  p.emit = ev => {
    if (ev.type === "run" && ev.run.parentRunId && ev.run.status === status) trace = `run:${ev.run.id}`;
    emit(ev);
  };
  const read = p.store.get.bind(p.store);
  p.store.get = async <T,>(key: string): Promise<T | undefined> => {
    if (key === trace) throw new Error("Fixture terminal trace unavailable");
    return read<T>(key);
  };
  return () => trace;
}

describe("linked child controls", () => {
  it("stops one sibling independently and propagates parent abort", async () => {
    const store = new MemoryKv(); const ac = new AbortController();
    const a = new ChildControl(store, undefined, ac.signal); const b = new ChildControl(store, undefined, ac.signal);
    a.bind("a"); b.bind("b");
    try {
      await store.set("stop:a", true); await a.poll(); await b.poll();
      expect(a.signal.aborted).toBe(true); expect(b.signal.aborted).toBe(false);
      ac.abort(); expect(b.signal.aborted).toBe(true);
    } finally { a.dispose(); b.dispose(); }
  });
  it("honors child pause/resume and inherited parent pause", async () => {
    const store = new MemoryKv(); const parent = new Control(); const a = new ChildControl(store, parent); a.bind("a");
    try {
      await store.set("ctl:a", { cmd: "pause", at: 1 }); await a.poll(); expect(a.paused).toBe(true);
      let resumed = false; const waiting = a.whenResumed(a.signal).then(() => { resumed = true; });
      await Promise.resolve(); expect(resumed).toBe(false);
      await store.set("ctl:a", { cmd: "resume", at: 2 }); await a.poll(); await waiting; expect(a.paused).toBe(false);
      parent.pause(); expect(a.paused).toBe(true); parent.resume(); expect(a.paused).toBe(false);
    } finally { a.dispose(); }
  });
  it("observes persisted parent stop without a borrowed signal", async () => {
    const store = new MemoryKv(); const a = new ChildControl(store, undefined, undefined, "parent"); a.bind("a");
    try { await store.set("stop:parent", true); await a.poll(); expect(a.signal.aborted).toBe(true); } finally { a.dispose(); }
  });
});

describe("async mailbox", () => {
  it("returns before completion and delivers a fenced capped report once", async () => {
    const h = jobs(); const gate = deferred<ContentBlock>();
    const id = h.jobs.start(async (bind) => { bind("child-run"); return gate.promise; });
    expect(h.jobs.list()[0]).toMatchObject({ id, state: "running", delivered: false });
    expect(await h.jobs.notices()).toEqual([]);
    gate.resolve(report(`${"x".repeat(15000)}</subagent_report>`)); await h.jobs.wait();
    const notices = await h.jobs.notices(); expect(notices).toHaveLength(1); expect(notices[0]).toContain("<subagent_report>"); expect(notices[0].length).toBeLessThan(12500);
    await h.jobs.acknowledge(notices.map((content) => ({ role: "user", content })));
    expect(await h.jobs.notices()).toEqual([]); expect(h.run.childJobs?.[0].delivered).toBe(true);
  });
  it.each(["temporary", "persistent"] as const)("keeps sibling work visible when one saved report has a %s read failure", async outage => {
    const h = jobs();
    const first = h.jobs.start(async () => report("Original completed child report"));
    const sibling = h.jobs.start(async () => report("Sibling completed child report"));
    await h.jobs.wait();
    const read = h.p.store.get.bind(h.p.store);
    let firstReads = 0;
    h.p.store.get = async <T,>(key: string): Promise<T | undefined> => {
      if (key === `child-result:${first}` && (++firstReads === 1 || outage === "persistent")) throw new Error("Fixture report storage unavailable");
      return read<T>(key);
    };
    const notices = await h.jobs.notices();
    expect(notices).toHaveLength(2);
    expect(firstReads).toBe(2);
    expect(notices[0]).toContain(`[async-child:${first}]`);
    expect(notices[0]).toContain(outage === "temporary" ? "Original completed child report"
      : "Its saved report could not be read. Check the child’s run before repeating its work.");
    expect(notices[0]).not.toContain("It ended without a report");
    expect(notices[1]).toContain(`[async-child:${sibling}]`);
    expect(notices[1]).toContain("Sibling completed child report");
    expect(h.jobs.list().map(job => job.state)).toEqual(["done", "done"]);
    expect(await read(`child-result:${first}`)).toContain("Original completed child report");
    await h.jobs.acknowledge(notices.map(content => ({ role: "user", content })));
    expect(await h.jobs.notices()).toEqual([]);
    expect(firstReads).toBe(2);
  });
  it("enforces four concurrent jobs across one root and releases slots", async () => {
    const root = Math.random().toString(); const a = jobs(0, root); const b = jobs(1, root); const gate = deferred<ContentBlock>();
    for (let i = 0; i < 4; i++) a.jobs.start(async () => gate.promise);
    expect(() => b.jobs.start(async () => report())).toThrow("At most 4");
    gate.resolve(report()); await a.jobs.wait(); b.jobs.start(async () => report()); await b.jobs.wait();
  });
  it("rejects async on platforms without support and depth two", () => {
    const h = jobs(2); expect(() => h.jobs.start(async () => report())).toThrow("depth limit");
    h.p.asyncChildren = false; expect(() => h.jobs.start(async () => report())).toThrow("async delegation unavailable here, use mode wait");
  });
  it("cancels and steers only the named child", async () => {
    const h = jobs(); const gate = deferred<ContentBlock>();
    const a = h.jobs.start(async (bind) => { bind("a"); return gate.promise; });
    h.jobs.start(async (bind) => { bind("b"); return gate.promise; });
    await h.jobs.send(a, "do this next"); await h.jobs.cancel(a);
    expect(await h.p.store.get("stop:a")).toBe(true); expect(await h.p.store.get("stop:b")).toBeUndefined();
    expect(await h.p.store.get("ctl:a")).toMatchObject({ text: "do this next" });
    gate.resolve(report()); await h.jobs.wait();
  });
  it("cancels during admission without starting work after a late save or stopping a sibling", async () => {
    vi.useFakeTimers();
    const h = jobs(), admission = deferred<void>();
    try {
      h.save.mockImplementationOnce(() => admission.promise);
      const start = vi.fn(async () => report());
      const id = h.jobs.start(start);
      const other = h.jobs.start(async (bind) => { bind("sibling"); return report("sibling ok"); });
      const cancel = h.jobs.cancel(id);
      await vi.advanceTimersByTimeAsync(30_001);
      await cancel;
      admission.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(start).not.toHaveBeenCalled();
      expect(h.jobs.list([id])[0]).toMatchObject({ state: "stopped", runId: "" });
      expect(h.jobs.list([other])[0].state).toBe("done");
      expect(await h.p.store.get("stop:sibling")).toBeUndefined();
    } finally { admission.resolve(); vi.useRealTimers(); }
  });

  it("wakes pending waiters on cancellation before binding and ignores a late report", async () => {
    vi.useFakeTimers();
    const h = jobs(), blocked = deferred<void>();
    try {
      const abort = vi.fn();
      const id = h.jobs.start(async (bind, lifetime) => {
        lifetime.signal.addEventListener("abort", abort);
        await blocked.promise;
        bind("too-late");
        return report("late result");
      });
      await vi.advanceTimersByTimeAsync(0);
      const wake = vi.fn();
      const wait = h.jobs.wait([id]).then(wake);
      const cancel = h.jobs.cancel(id);
      await vi.advanceTimersByTimeAsync(1);
      expect(abort).toHaveBeenCalledTimes(1);
      expect(wake).toHaveBeenCalledTimes(1);
      await Promise.all([cancel, wait]);
      blocked.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.jobs.list([id])[0]).toMatchObject({ state: "stopped", runId: "" });
      expect(await h.p.store.get(`child-result:${id}`)).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally { blocked.resolve(); vi.useRealTimers(); }
  });

  it("stops pending admissions as one batch even if a child cleanup fails", async () => {
    const h = jobs(), blocked = deferred<ContentBlock>();
    const cleanup = vi.fn();
    try {
      for (let i = 0; i < 4; i++) h.jobs.start(async (_bind, lifetime) => {
        lifetime.own(() => { throw new Error("lost worker"); });
        lifetime.own(cleanup);
        return blocked.promise;
      });
      await Promise.resolve();
      h.save.mockClear();
      await h.jobs.settle(true);
      expect(h.save).toHaveBeenCalledTimes(1);
      expect(cleanup).toHaveBeenCalledTimes(4);
      expect(h.jobs.list().every(job => job.state === "stopped" && job.endedAt !== undefined)).toBe(true);
      for (let i = 0; i < 4; i++) h.jobs.start(async () => report());
      await h.jobs.wait();
    } finally { blocked.resolve(report()); }
  });

  it("settles every child before allowing completion", async () => {
    const h = jobs(); const gate = deferred<ContentBlock>(); h.jobs.start(async () => gate.promise);
    let finished = false; const wait = h.jobs.settle(false).then(() => { finished = true; });
    await Promise.resolve(); expect(finished).toBe(false); gate.resolve(report()); await wait;
    expect(h.jobs.list().every((j) => j.state !== "running")).toBe(true);
  });
  it.each(["agent_wait", "agent_status"])("%s only returns the requested children for either selector", async (name) => {
    const h = jobs(), gate = deferred<ContentBlock>();
    const id = h.jobs.start(async () => report("ready"));
    h.jobs.start(async () => gate.promise);
    try {
      await h.jobs.wait([id]);
      for (const input of [{ id }, { ids: [id] }]) {
        const reply = await h.jobs.execute({ id: "query", name, input: { ...input, timeoutMs: 0 } });
        expect(reply).toMatchObject({ type: "tool_result", content: JSON.stringify(h.jobs.list([id])) });
      }
    } finally { gate.resolve(report()); await h.jobs.wait(); }
  });
  it("registers all mailbox tools as virtual tools", () => {
    for (const name of ["agent_status", "agent_cancel", "agent_send", "agent_wait"]) expect(VIRTUAL_TOOLS.has(name)).toBe(true);
  });
});

describe("worktree children", () => {
  it("creates distinct worktrees with the requested base and resolves paths centrally", async () => {
    const p = Object.assign(new FakePlatform(), { createWorktree: vi.fn(async (i: { branch: string; base?: string }) => ({ path: `/repo/${i.branch}`, branch: i.branch, repo: "/repo", workspaceFolder: "/repo", head: "base" })) });
    const a = await isolatedChildPlatform(p, { isolation: "worktree", base: "topic" }); const b = await isolatedChildPlatform(p, { isolation: "worktree", base: "main" });
    expect(a.worktree?.path).not.toBe(b.worktree?.path); expect(p.createWorktree.mock.calls.map(([i]) => i.base)).toEqual(["topic", "main"]);
    await a.platform.invoke("editor.read.v1", { path: "src/a.ts" }, "task");
    await b.platform.invoke("shell.command.v1", { command: "pwd" }, "task");
    expect(p.invocations[0].input).toEqual({ path: `${a.worktree?.path.slice("/repo/".length)}/src/a.ts` }); expect(p.invocations[1].input).toMatchObject({ cwd: b.worktree?.path });
    expect(await a.finish()).toContain(a.worktree!.path);
  });
  it("fails without falling back when creation fails or returns no path", async () => {
    const p = Object.assign(new FakePlatform(), { createWorktree: async () => { throw new Error("missing worktree"); } });
    await expect(isolatedChildPlatform(p, { isolation: "worktree" })).rejects.toThrow("missing worktree"); expect(p.invocations).toHaveLength(0);
    await expect(isolatedChildPlatform(new FakePlatform(), { isolation: "worktree" })).rejects.toThrow("unavailable");
  });
  it("rejects paths escaping the child checkout", () => {
    expect(() => resolveChildInput("editor.read.v1", { path: "../main/a" }, "/repo/child")).toThrow("outside");
    expect(() => resolveChildInput("editor.read.v1", { path: "/repo/main/a" }, "/repo/child")).toThrow("outside");
  });
  it("runs the cleanup and omits retained metadata when unchanged", async () => {
    const finishChildWorktree = vi.fn(async () => false);
    const p: AgentPlatform = Object.assign(new FakePlatform(), { createWorktree: async () => ({ path: "/child", branch: "mini/child", repo: "/repo" }), finishChildWorktree });
    const child = await isolatedChildPlatform(p, { isolation: "worktree" }); expect(await child.finish()).toBe(""); expect(finishChildWorktree).toHaveBeenCalledOnce();
  });
});

it.each(["normal", "one unavailable read", "terminal trace unavailable"] as const)("parent progresses during an async child and processes its report before done: %s", async outage => {
  const childGate = deferred<import("../src/core/types").ModelChunk[]>();
  const parentProgress = deferred<void>();
  const p = Object.assign(new FakePlatform(), { asyncChildren: true });
  let reportReads = 0;
  const read = p.store.get.bind(p.store);
  p.store.get = async <T,>(key: string): Promise<T | undefined> => {
    if (key.startsWith("child-result:") && ++reportReads === 1 && outage === "one unavailable read") throw new Error("Fixture cannot read the child result yet");
    return read<T>(key);
  };
  const unavailableTrace = outage === "terminal trace unavailable" ? hideTerminalChildTrace(p, "done") : undefined;
  let parentCalls = 0;
  p.complete = async function* (req) {
    this.requests.push(req);
    if (JSON.stringify(req.messages).includes('"child task"') && !JSON.stringify(req.messages).includes('"parent task"')) {
      for (const chunk of await childGate.promise) yield chunk;
      return;
    }
    parentCalls++;
    if (parentCalls === 1) { yield tool("d", "delegate", { task: "child task", mode: "async" }); yield done("tool_use"); }
    else if (parentCalls === 2) { parentProgress.resolve(); yield text("parent progress"); yield done(); }
    else { expect(JSON.stringify(req.messages)).toContain("child report"); yield text("all finished"); yield done(); }
  };
  const running = runTurn(p, { text: "parent task", options: opts() });
  await parentProgress.promise;
  expect(p.events.filter((e) => e.type === "run" && !e.run.parentRunId).every((e) => e.type !== "run" || e.run.status !== "done")).toBe(true);
  childGate.resolve([text("child report"), done()]); const result = await running;
  expect(result.run.status).toBe("done"); expect(result.run.childJobs).toHaveLength(1); expect(result.run.childJobs?.[0]).toMatchObject({ state: "done", delivered: true });
  expect(result.text).toContain("parent progress");
  expect(reportReads).toBe(outage === "one unavailable read" ? 2 : 1);
  if (unavailableTrace) expect(unavailableTrace()).toBe(`run:${result.run.childJobs?.[0]?.runId}`);
});

it("does not offer delegation past depth two", async () => {
  const p = new FakePlatform({ script: [[text("leaf"), done()]] });
  await runTurn(p, { text: "leaf task", options: opts({ childDepth: 2 }) });
  expect(p.requests[0].tools?.map((t) => t.name)).not.toContain("delegate");
});

it("applies the permission gate to every mailbox tool", async () => {
  const names = ["agent_status", "agent_cancel", "agent_send", "agent_wait"];
  const p = new FakePlatform({ script: [[...names.map((name) => tool(name, name, { id: "absent", text: "steer" })), done("tool_use")], [text("denied"), done()]] });
  const seen: string[] = [];
  await runTurn(p, { text: "try tools", options: opts({ hooks: { beforeToolCall: (call) => { seen.push(call.action); return { decision: "deny", reason: "test gate" }; } } }) });
  expect(seen.sort()).toEqual(["agent.cancel.v1", "agent.send.v1", "agent.status.v1", "agent.wait.v1"]);
  expect(JSON.stringify(p.requests[1].messages)).toContain("test gate");
});

it("rejects async mode explicitly in the worker runtime", async () => {
  const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "child", mode: "async" }), done("tool_use")], [text("unavailable"), done()]] });
  await runTurn(p, { text: "parent", options: opts({ origin: "worker" }) });
  expect(JSON.stringify(p.requests[1].messages)).toContain("async delegation unavailable here, use mode wait");
  expect(p.requests).toHaveLength(2);
});

it.each(["normal", "terminal trace unavailable"] as const)("cancels a live async child and records its stopped state before parent done: %s", async outage => {
  const p = Object.assign(new FakePlatform(), { asyncChildren: true });
  const unavailableTrace = outage === "terminal trace unavailable" ? hideTerminalChildTrace(p, "stopped") : undefined;
  let parentCalls = 0;
  p.complete = async function* (req, signal?: AbortSignal) {
    this.requests.push(req);
    if (JSON.stringify(req.messages).includes('"child task"') && !JSON.stringify(req.messages).includes('"parent task"')) {
      if (!signal?.aborted) await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      yield done(); return;
    }
    if (++parentCalls === 1) { yield tool("d", "delegate", { task: "child task", mode: "async" }); yield done("tool_use"); }
    else if (parentCalls === 2) {
      const parentEvent = [...this.events].reverse().find((e) => e.type === "run" && !e.run.parentRunId && e.run.childJobs?.length);
      if (parentEvent?.type !== "run") throw new Error("Missing persisted job");
      yield tool("c", "agent_cancel", { id: parentEvent.run.childJobs![0].id }); yield done("tool_use");
    } else { yield text("finished"); yield done(); }
  };
  const result = await runTurn(p, { text: "parent task", options: opts() });
  expect(result.run.status).toBe("done"); expect(result.run.childJobs?.[0].state).toBe("stopped");
  expect(result.run.childJobs?.[0].delivered).toBe(true);
  if (unavailableTrace) expect(unavailableTrace()).toBe(`run:${result.run.childJobs?.[0]?.runId}`);
});

it("cancels outstanding children when the run's limit expires", async () => {
  const h = jobs();
  h.jobs.start(async (bind) => { bind("limited"); while (!(await h.p.store.get("stop:limited"))) await new Promise((r) => setTimeout(r, 5)); return report(); });
  await h.jobs.settle(false, undefined, async () => false);
  expect(await h.p.store.get("stop:limited")).toBe(true);
  expect(h.jobs.list()[0].state).not.toBe("running");
});

it("keeps completion private until the report has been persisted", async () => {
  const h = jobs(); const written = deferred<void>(); const release = deferred<void>();
  const originalSet = h.p.store.set.bind(h.p.store);
  h.p.store.set = async (key, value) => {
    if (key.startsWith("child-result:")) { written.resolve(); await release.promise; }
    await originalSet(key, value);
  };
  h.jobs.start(async () => report("durable report")); await written.promise;
  expect(h.jobs.list()[0].state).toBe("running"); expect(await h.jobs.notices()).toEqual([]);
  release.resolve(); await h.jobs.wait(); const notices = await h.jobs.notices(); expect(notices).toHaveLength(1);
  await h.jobs.acknowledge(notices.map((content) => ({ role: "user", content })));
  expect(await h.jobs.notices()).toEqual([]);
});

it("inherits persisted parent pause/resume in worker delegates", async () => {
  const store = new MemoryKv(); const child = new ChildControl(store, undefined, undefined, "parent"); child.bind("child");
  try {
    await store.set("ctl:parent", { cmd: "pause", at: 1 }); await child.poll(); expect(child.paused).toBe(true);
    await store.set("ctl:child", { cmd: "resume", at: 2 }); await child.poll(); expect(child.paused).toBe(true);
    await store.set("ctl:parent", { cmd: "resume", at: 3 }); await child.poll(); expect(child.paused).toBe(false);
  } finally { child.dispose(); }
});

describe("ChildJobs.settle (integration review)", () => {
  it("lets a long child finish instead of cancelling it after a fixed deadline", async () => {
    vi.useFakeTimers();
    try {
      const { ChildJobs } = await import("../src/core/child-jobs");
      const store = new Map<string, unknown>();
      const p = { asyncChildren: true, store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } } } as never;
      const run = { id: "parent" } as never;
      const jobs = new ChildJobs(p, run, "root-long", 0, async () => {});
      let finish!: () => void;
      jobs.start(async (bind) => { bind("child-run"); await new Promise<void>((r) => { finish = r; }); return { type: "tool_result", toolUseId: "t", content: "long report" }; });
      const settled = jobs.settle(false);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(store.get("stop:child-run")).toBeUndefined();
      finish();
      await vi.advanceTimersByTimeAsync(2_000);
      await settled;
      expect(jobs.list()[0].state).toBe("done");
    } finally { vi.useRealTimers(); }
  });

  it("cancels running children and records them stopped after the grace period when stopping", async () => {
    vi.useFakeTimers();
    try {
      const { ChildJobs } = await import("../src/core/child-jobs");
      const { K } = await import("../src/core/store");
      const store = new Map<string, unknown>();
      const p = { asyncChildren: true, store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } } } as never;
      const jobs = new ChildJobs(p, { id: "parent" } as never, "root-stop", 0, async () => {});
      jobs.start(async (bind) => { bind("stuck-run"); await new Promise(() => {}); return { type: "tool_result", toolUseId: "t", content: "" }; });
      await vi.advanceTimersByTimeAsync(0);
      expect(jobs.list()[0].runId).toBe("stuck-run");
      const settled = jobs.settle(true);
      await vi.advanceTimersByTimeAsync(31_000);
      await settled;
      expect(store.get(K.stop("stuck-run"))).toBe(true);
      expect(jobs.list()[0].state).toBe("stopped");
    } finally { vi.useRealTimers(); }
  });
});

describe("children without a report", () => {
  it("delivers a child stopped without a report once, so the parent does not loop", async () => {
    const { ChildJobs } = await import("../src/core/child-jobs");
    const store = new Map<string, unknown>();
    const p = { asyncChildren: true, store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } } } as never;
    const run = { id: "parent", childJobs: [{ id: "c1", parentRunId: "parent", runId: "r1", state: "stopped", startedAt: 1, endedAt: 2, delivered: false }] } as never;
    const jobs = new ChildJobs(p, run, "root-noreport", 0, async () => {});
    const first = await jobs.notices();
    expect(first).toHaveLength(1);
    expect(first[0]).toContain("without a report");
    await jobs.acknowledge(first.map((content) => ({ role: "user", content })));
    expect(await jobs.notices()).toHaveLength(0);
  });
});
