import { expect } from "vitest";
import { pollBg } from "../../src/core/bg-tasks";
import { AgentStore } from "../../src/core/store";
import type { ModelChunk } from "../../src/core/types";
import { FakePlatform, done, text, tool } from "../fake";
import { deferred, toolResult, type Scenario } from "./fixture";

export const scenarios: Scenario[] = [
  { name: "children / parent progresses, final waits, report delivered once", run: async e => {
    const release = deferred<ModelChunk[]>(); const progressed = deferred();
    const p = Object.assign(new FakePlatform(), { asyncChildren: true });
    let parentCalls = 0;
    p.complete = async function* (req) {
      this.requests.push(req);
      if (req.messages.some(m => m.role === "user" && m.content === "child task")) {
        for (const c of await release.promise) yield c;
      } else if (++parentCalls === 1) { yield tool("d", "delegate", { task: "child task", mode: "async" }); yield done("tool_use"); }
      else if (parentCalls === 2) { progressed.resolve(); yield text("Parent progress"); yield done(); }
      else { expect(JSON.stringify(req.messages)).toContain("child evidence"); yield text("All finished"); yield done(); }
    };
    let finished = false;
    const running = e.run(p).then(r => { finished = true; return r; });
    try {
      await progressed.promise; expect(finished).toBe(false);
      expect(p.events.some(ev => ev.type === "run" && !ev.run.parentRunId && ev.run.status === "done")).toBe(false);
    } finally { release.resolve([text("child evidence"), done()]); }
    const r = await running;
    expect(r.run.status).toBe("done"); expect(r.run.childJobs).toHaveLength(1);
    expect(r.run.childJobs?.[0]).toMatchObject({ state: "done", delivered: true });
    expect(r.conversation.history.filter(m => m.role === "user" && JSON.stringify(m.content).includes("child evidence"))).toHaveLength(1);
    expect(parentCalls).toBe(3);
  } },
  { name: "children / cancellation stops named child", run: async e => {
    const release = deferred<ModelChunk[]>();
    const p = Object.assign(new FakePlatform(), { asyncChildren: true });
    let parentCalls = 0;
    p.complete = async function* (req, signal?: AbortSignal) {
      this.requests.push(req);
      if (req.messages.some(m => m.role === "user" && m.content === "child task")) {
        if (!signal?.aborted) await new Promise<void>(resolve => signal?.addEventListener("abort", () => resolve(), { once: true }));
        yield done();
      } else if (++parentCalls === 1) { yield tool("d", "delegate", { task: "child task", mode: "async" }); yield done("tool_use"); }
      else if (parentCalls === 2) {
        const ev = [...this.events].reverse().find(ev => ev.type === "run" && !ev.run.parentRunId && ev.run.childJobs?.length);
        if (ev?.type !== "run" || !ev.run.childJobs?.[0]) throw new Error("Missing child");
        yield tool("cancel", "agent_cancel", { id: ev.run.childJobs[0].id }); yield done("tool_use");
      } else { release.resolve([done()]); yield text("Cancelled"); yield done(); }
    };
    const r = await e.run(p); expect(r.run.childJobs?.[0]).toMatchObject({ state: "stopped", delivered: true });
  } },
  { name: "children / fifth concurrent child rejected", run: async e => {
    const release = deferred<ModelChunk[]>();
    const p = Object.assign(new FakePlatform(), { asyncChildren: true });
    let parentCalls = 0;
    p.complete = async function* (req) {
      this.requests.push(req);
      if (req.messages.some(m => m.role === "user" && typeof m.content === "string" && m.content.startsWith("child-"))) {
        for (const c of await release.promise) yield c;
      } else if (++parentCalls <= 5) { yield tool(`d${parentCalls}`, "delegate", { task: `child-${parentCalls}`, mode: "async" }); yield done("tool_use"); }
      else {
        if (parentCalls === 6) { expect(toolResult(req, "d5")).toMatchObject({ isError: true, content: expect.stringContaining("At most 4") }); release.resolve([text("Child done"), done()]); }
        yield text("Parent done"); yield done();
      }
    };
    const r = await e.run(p); expect(r.run.childJobs).toHaveLength(4);
    expect(r.run.childJobs?.every(c => c.state === "done" && c.delivered)).toBe(true);
    expect(p.requests.filter(req => req.messages.some(m => typeof m.content === "string" && m.content.startsWith("child-")))).toHaveLength(4);
  } },
  { name: "background / start output wait kill", run: async e => {
    let state: "running" | "killed" = "running"; const operations: string[] = [];
    const p = Object.assign(new FakePlatform({ script: [
      [tool("start", "bash_background", { command: "worker" }), done("tool_use")],
      req => { expect(toolResult(req, "start")).toMatchObject({ content: expect.stringContaining("bg-1") }); return [tool("output", "task_output", { taskId: "bg-1" }), done("tool_use")]; },
      req => { expect(toolResult(req, "output")).toMatchObject({ content: expect.stringContaining("running") }); return [tool("wait", "task_wait", { taskId: "bg-1", timeoutMs: 0 }), done("tool_use")]; },
      req => { expect(toolResult(req, "wait")).toMatchObject({ content: expect.stringContaining("running") }); return [tool("kill", "task_kill", { taskId: "bg-1" }), done("tool_use")]; },
      req => { expect(toolResult(req, "kill")).toMatchObject({ content: expect.stringContaining("killed") }); return [text("Stopped worker"), done()]; },
    ] }), {
      bgStart: async () => { operations.push("start"); return { taskId: "bg-1" }; },
      bgStatus: async () => ({ state, startedAt: 1 }),
      bgRead: async (_id: string, cursor = 0) => ({ data: cursor ? "" : "progress", cursor: 8, truncatedBefore: false }),
      bgKill: async () => { operations.push("kill"); state = "killed"; },
    });
    const r = await e.run(p); expect(r.run.status).toBe("done"); expect(operations).toEqual(["start", "kill"]);
    expect(r.run.bgTasks?.[0]).toMatchObject({ state: "killed", tail: "progress" });
  } },
  { name: "background / persisted task lost after host reload", run: async e => {
    const p = Object.assign(new FakePlatform({ script: [[tool("start", "bash_background", { command: "worker" }), done("tool_use")], [text("Started"), done()], [text("Started, and it keeps running"), done()]] }), {
      bgStart: async () => ({ taskId: "bg-lost" }), bgStatus: async () => ({ state: "running" as const, startedAt: 1 }),
      bgRead: async () => ({ data: "", cursor: 0, truncatedBefore: false }),
    });
    const r = await e.run(p);
    const reloaded = new FakePlatform(); reloaded.store = p.store;
    const saved = await new AgentStore(reloaded.store).getRun(r.run.id); if (!saved) throw new Error("Missing persisted run");
    expect(await pollBg(reloaded, saved)).toEqual([expect.stringContaining("lost")]);
    expect(saved.bgTasks?.[0].state).toBe("lost"); expect(await pollBg(reloaded, saved)).toEqual([]);
  } },
];
