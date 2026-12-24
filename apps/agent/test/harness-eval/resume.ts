import { expect } from "vitest";
import { runTurn } from "../../src/core/loop";
import { findInterruptedRuns, resumeRun } from "../../src/core/resume";
import { AgentStore, K, MemoryKv } from "../../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "../fake";
import { deferred, goal, seed, type Evaluation, type Scenario } from "./fixture";

// Copy durable storage at a real checkpoint, then let the old process settle against
// its original store. Recovery sees only bytes that existed at the simulated crash.
async function crash(e: Evaluation, phase: "intent" | "dispatched", mutation = false) {
  const entered = deferred(); const release = deferred();
  const p = new FakePlatform({ actions: [action("files.change.v1", mutation ? "local" : "none")],
    script: [[tool("work", "files__change__v1", { text: "work" }), done("tool_use")], [text("Done"), done()]],
    invoke: async () => { if (phase === "dispatched") { entered.resolve(); await release.promise; } return { status: "ok", output: "evidence" }; },
  });
  await seed(p, { goal: goal({ limits: { maxContinuations: 0 } }) });
  e.watch(p);
  let runId = "";
  const running = runTurn(p, { text: "Work", conversationId: "eval", options: opts({ model: "gpt-4o", tokenBudget: 100, costBudgetUsd: 10,
    hooks: phase === "intent" ? { beforeToolCall: async () => { entered.resolve(); await release.promise; } } : undefined,
  }), onRun: run => { runId = run.id; } });
  await entered.promise;
  const disk = new MemoryKv(); disk.data = structuredClone(p.store.data);
  release.resolve(); await running;
  const next = new FakePlatform({ actions: p.actions, script: [[text("Recovered"), done()]] }); next.store = disk; e.watch(next);
  const saved = await new AgentStore(disk).getRun(runId);
  if (!saved?.resume) throw new Error("Missing checkpoint");
  expect((await findInterruptedRuns(new AgentStore(disk), saved.resume.heartbeatAt + 30001)).map(r => r.id)).toEqual([runId]);
  return { p: next, runId };
}
export const scenarios: Scenario[] = [
  { name: "resume / intent replays without repeating model turn or accounting", run: async e => {
    const { p, runId } = await crash(e, "intent");
    const r = e.record(await resumeRun(p, runId));
    expect(p.invocations).toHaveLength(1); expect(p.requests).toHaveLength(1);
    expect(r.run.tokens).toEqual({ inputTokens: 20, outputTokens: 10 }); expect(r.conversation.goal?.usage.tokens).toBe(30);
    expect(r.run.cost?.usd).toBeCloseTo(0.00015, 10); expect(r.conversation.goal?.usage.usd).toBeCloseTo(0.00015, 10);
    expect(r.run.budget).toBe(100); expect(r.conversation.items.filter(i => i.kind === "user")).toHaveLength(1);
  } },
  { name: "resume / dispatched mutation asks before retry", run: async e => {
    const { p, runId } = await crash(e, "dispatched", true);
    p.answerWith(() => ({ status: "answered", choiceId: "skip" }));
    e.record(await resumeRun(p, runId));
    expect(p.asked).toHaveLength(1); expect(p.asked[0].q.choices?.map(c => c.id)).toEqual(["retry", "done", "skip"]);
    expect(p.invocations).toHaveLength(0); expect(JSON.stringify(p.requests[0].messages)).toContain("Outcome unknown");
  } },
  { name: "resume / dispatched read reruns without asking", run: async e => {
    const { p, runId } = await crash(e, "dispatched"); const r = e.record(await resumeRun(p, runId));
    expect(p.invocations).toHaveLength(1); expect(p.asked).toHaveLength(0); expect(p.requests).toHaveLength(1);
    expect(r.run.tokens).toEqual({ inputTokens: 20, outputTokens: 10 }); expect(r.conversation.goal?.usage.tokens).toBe(30);
    expect(r.run.cost?.usd).toBeCloseTo(0.00015, 10);
  } },
  { name: "resume / saved final finishes without another model call", run: async e => {
    const entered = deferred(); const release = deferred();
    const p = new FakePlatform({ script: [[text("Verified final answer"), done()]] }); e.watch(p);
    let runId = ""; let captured = false;
    const swap = p.store.compareExchange.bind(p.store);
    p.store.compareExchange = async (key, expected, replacement) => {
      const ok = await swap(key, expected, replacement);
      if (ok && !captured && key === K.run(runId)) {
        const saved = await new AgentStore(p.store).getRun(runId);
        if (saved?.resume?.turn && !saved.resume.pendingTools?.length) { captured = true; entered.resolve(); await release.promise; }
      }
      return ok;
    };
    const running = runTurn(p, { text: "Answer", options: opts({ model: "gpt-4o" }), onRun: r => { runId = r.id; } });
    await entered.promise; const disk = new MemoryKv(); disk.data = structuredClone(p.store.data); release.resolve(); await running;
    const next = new FakePlatform(); next.store = disk; e.watch(next);
    const saved = await new AgentStore(disk).getRun(runId); if (!saved?.resume) throw new Error("Missing saved turn");
    await findInterruptedRuns(new AgentStore(disk), saved.resume.heartbeatAt + 30001);
    const r = e.record(await resumeRun(next, runId));
    expect(next.requests).toHaveLength(0); expect(r.text).toBe("Verified final answer"); expect(r.run.status).toBe("done");
    expect(r.run.tokens).toEqual({ inputTokens: 10, outputTokens: 5 }); expect(r.run.cost?.usd).toBeCloseTo(0.000075, 10);
  } },
];
