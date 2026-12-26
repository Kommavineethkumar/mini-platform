import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { prices, usageCost, costPlatform, CostLimit } from "../src/core/pricing";
import { GoalNotices, toolCause } from "../src/core/observability";
import { createGoal } from "../src/core/goal";
import { parseGoalCommand } from "../src/core/templates";
import { AgentStore } from "../src/core/store";
import { configuredHooks } from "../src/core/hook-config";
import { runTrace } from "../src/ui/trace-export";
import { chatTimeline } from "../src/ui/timeline";
import type { Conversation, Goal, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const modelPrices = { test: { input: 1, output: 1, cachedInput: 0.1 } };
const options = (extra: Partial<RunOptions> = {}) => opts({ model: "test", modelPrices, ...extra });
function goal(): Goal {
  const g = createGoal({ objective: "Ship", now: 0, newId: (p) => p });
  if ("error" in g) throw Error(g.error);
  return g.goal;
}
const conversation = (g = goal()): Conversation => ({ id: "c", title: "Chat", createdAt: 0, updatedAt: 0, items: [], history: [], goal: g, goalRevision: "v1" });

 describe("cost budgets", () => {
  it("merges prices, discounts cached input and estimates unknown models", () => {
    expect(prices('{"gpt-4o":{"output":12}}')["gpt-4o"]).toEqual({ input: 2.5, output: 12, cachedInput: 1.25 });
    expect(() => prices('{"bad":{"input":-1}}')).toThrow();
    expect(usageCost("test", { inputTokens: 100, outputTokens: 10, cachedInputTokens: 50 }, modelPrices).usd).toBeCloseTo(0.000065);
    expect(usageCost("toString", { inputTokens: 1, outputTokens: 1 }).unpriced).toBe(true);
    // No family matches: the Sonnet-class fallback, never free.
    expect(usageCost("unknown", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toEqual({ usd: 18, unpriced: true });
  });
  it("does not call the model when the input cannot fit", async () => {
    const p = new FakePlatform();
    const result = await runTurn(p, { text: "Go", options: options({ costBudgetUsd: 0.000001 }) });
    expect(p.requests).toHaveLength(0);
    expect(result.run.reason).toBe("cost_budget");
  });
  it("clamps output before calling and records actual spend", async () => {
    const p = new FakePlatform({ script: [[done()]] });
    const result = await runTurn(p, { text: "Go", options: options({ costBudgetUsd: 0.1, maxTokens: 200000 }) });
    expect(p.requests[0].maxTokens).toBeLessThan(100000);
    expect(p.requests[0].maxTokens).toBeGreaterThan(0);
    expect(result.run.cost?.usd).toBeCloseTo(0.000015);
  });
  it("marks runs priced from an estimate", async () => {
    const r = await runTurn(new FakePlatform({ script: [[done()]] }), { text: "Go", options: options({ model: "unknown" }) });
    expect(r.run.cost?.unpriced).toBe(true);
    expect(r.run.cost?.usd).toBeGreaterThan(0);
  });
  for (const asyncChildren of [false, true]) it(`folds child cost (async=${asyncChildren})`, async () => {
    const p = Object.assign(new FakePlatform({ script: [[tool("d", "delegate", { task: "Look", ...(asyncChildren ? { mode: "async" } : {}) }), done("tool_use")], [text("Child"), done()], [text("Parent"), done()], [done()]] }), { asyncChildren });
    const r = await runTurn(p, { text: "Go", options: options() });
    expect(r.run.cost?.usd).toBeCloseTo(p.requests.length * 0.000015);
    expect(r.run.steps.find(s => s.subRunId)).toBeDefined();
    if (asyncChildren) expect(r.run.steps.some(s => s.cause?.kind === "child")).toBe(true);
  });
  it("stops the goal at max_cost and notifies once", async () => {
    const p = new FakePlatform(); const g = goal(); g.limits.maxCostUsd = 0;
    await new AgentStore(p.store).saveConversation(conversation(g));
    const events: unknown[] = [];
    const r = await runTurn(p, { text: "Go", conversationId: "c", options: options({ hooks: { onEvent(event, payload) { if (event === "Notification") events.push(payload); } } }) });
    expect(p.requests).toHaveLength(0);
    expect(r.conversation.goal?.stopReason).toBe("max_cost");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "goal", status: "active", stopReason: "max_cost", objective: "Ship" });
  });
  it("reserves money across concurrent requests", async () => {
    const p = new FakePlatform({ script: [[done()], [done()]] });
    const r = (await runTurn(p, { text: "seed", options: options() })).run;
    const o = options({ costBudgetUsd: 0.003 });
    const wrapped = costPlatform(p, r, o);
    const request = { system: "", messages: [], model: "test", maxTokens: 900, stream: true as const };
    const first = wrapped.complete(request)[Symbol.asyncIterator]();
    await first.next();
    await expect(async () => { for await (const _ of wrapped.complete({ ...request, system: "x".repeat(600) })) { /* consume */ } }).rejects.toBeInstanceOf(CostLimit);
    await first.return?.();
    expect(o.costLedger?.reserved).toBeCloseTo(0);
  });
 });

describe("causes and exports", () => {
  it("captures scheduled and user causes in the loop", async () => {
    for (const kind of ["schedule", "user", "resume", "goal_criterion"] as const) {
      const r = await runTurn(new FakePlatform({ script: [[done()]] }), { text: "Go", options: options({ cause: { kind, ref: "origin" } }) });
      expect(r.run.steps[0].cause).toEqual({ kind, ref: "origin" });
    }
  });
  it("captures goal continuation and stall notification", async () => {
    const p = new FakePlatform({ script: [[text("Same"), done()], [text("Same"), done()]] });
    await new AgentStore(p.store).saveConversation(conversation());
    const events: unknown[] = [];
    const r = await runTurn(p, { text: "Go", conversationId: "c", options: options({ hooks: { onEvent(e, payload) { if (e === "Notification") events.push(payload); } } }) });
    expect(r.run.steps[1].cause?.kind).toBe("continuation");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ stopReason: "stalled" });
  });
  it("prefers the active plan to the current todo", () => {
    const c = conversation(); c.todo = [{ id: "t", text: "Todo", status: "in_progress" }];
    expect(toolCause(c)).toEqual({ kind: "todo", ref: "t", text: "Todo" });
    c.activePlan = { id: "p", title: "Plan", summary: "Work", status: "executing", createdAt: 0, steps: [{ id: "s", text: "Step", status: "in_progress" }] };
    expect(toolCause(c)).toEqual({ kind: "plan_step", ref: "s", text: "Step" });
  });
  it("records the configured blocking hook id even for virtual tools", async () => {
    const p = new FakePlatform({ script: [[tool("t", "delegate", { task: "Work" }), done("tool_use")], [done()]] });
    const hooks = configuredHooks([{ event: "PreToolUse", source: "user", spec: { id: "block", handler: { kind: "builtin", name: "deny" } } }], p, { mode: "full", task: "task" });
    const r = await runTurn(p, { text: "Go", options: options({ hooks }) });
    expect(r.run.steps.find(s => s.toolUseId === "t")).toMatchObject({ status: "denied", cause: { kind: "hook", ref: "block" } });
  });
  it("records rewritten tool causes and exports redacted JSONL with timeline chips", async () => {
    const p = new FakePlatform({ actions: [action("notes.read.v1")], script: [[tool("t", "notes__read__v1", { text: "a" }), done("tool_use")], [done()]] });
    const r = await runTurn(p, { text: "api_key=hidden Bearer abcdef", options: options({ hooks: { beforeToolCall: () => ({ input: { text: "secret=hidden" }, hookId: "rewrite" }) } }) });
    const step = r.run.steps.find(s => s.kind === "tool");
    expect(step?.cause).toMatchObject({ kind: "hook", ref: "rewrite" });
    if (step) step.output = { password: "hidden", nested: '{"api_key":"hidden"}' };
    const exported = runTrace(r.run);
    expect(exported).not.toContain("hidden"); expect(exported).not.toContain("abcdef");
    const rows = exported.trim().split("\n").map(line => JSON.parse(line));
    expect(rows[0]).toMatchObject({ type: "run", version: 1, cost: { usd: expect.any(Number) }, tokens: { inputTokens: expect.any(Number) } });
    expect(rows.find(row => row.type === "step" && row.cause?.kind === "hook")).toBeDefined();
    expect(chatTimeline(r.conversation, { [r.run.id]: r.run }).some(e => e.cause?.kind === "hook")).toBe(true);
  });
});

describe("goal criteria and transitions", () => {
  it("parses multiline criteria and creates initial unmet criteria", () => {
    const cmd = parseGoalCommand("/goal Ship it\n- Tests pass\n- Docs updated");
    expect(cmd).toEqual({ kind: "create", objective: "Ship it", criteria: ["Tests pass", "Docs updated"] });
    if (cmd?.kind !== "create") throw Error("parse");
    let id = 0;
    const result = createGoal({ ...cmd, now: 0, newId: () => String(++id) });
    expect(result).toMatchObject({ goal: { successCriteria: [{ text: "Tests pass", met: false }, { text: "Docs updated", met: false }] } });
  });
  it("emits one notice per complete, blocked or limit transition", () => {
    const g = goal(); const notices = new GoalNotices(g);
    expect(notices.next(g)).toBeUndefined();
    g.status = "blocked"; g.stopReason = "blocked";
    expect(notices.next(g)?.status).toBe("blocked"); expect(notices.next(g)).toBeUndefined();
    g.status = "active"; delete g.stopReason; notices.next(g);
    g.stopReason = "max_tokens";
    expect(notices.next(g)?.stopReason).toBe("max_tokens"); expect(notices.next(g)).toBeUndefined();
    g.status = "complete"; g.stopReason = "complete";
    expect(notices.next(g)?.status).toBe("complete"); expect(notices.next(g)).toBeUndefined();
    expect(new GoalNotices(g).next(g)).toBeUndefined();
  });
});

it("records the plan or todo active when a real tool starts", async () => {
  for (const kind of ["plan_step", "todo"] as const) {
    const p = new FakePlatform({ actions: [action("notes.read.v1")], script: [[tool("t", "notes__read__v1", {}), done("tool_use")], [done()]] });
    const c = conversation(); delete c.goal;
    if (kind === "todo") c.todo = [{ id: "item", text: "Read", status: "in_progress" }];
    else c.activePlan = { id: "plan", title: "Plan", summary: "Read", status: "executing", createdAt: 0, steps: [{ id: "item", text: "Read", status: "in_progress" }] };
    await new AgentStore(p.store).saveConversation(c);
    const r = await runTurn(p, { text: "Go", conversationId: "c", options: options() });
    expect(r.run.steps.find(s => s.toolUseId === "t")?.cause).toEqual({ kind, ref: "item", text: "Read" });
  }
});

for (const status of ["complete", "blocked"] as const) it(`notifies hooks and the island once when the goal becomes ${status}`, async () => {
  const p = new FakePlatform({ script: [[tool("g", status === "complete" ? "goal_complete" : "goal_update", status === "blocked" ? { status, blockedReason: "Need input" } : {}), done("tool_use")], [text("Finished"), done()]] });
  const g = goal(); g.successCriteria = [{ id: "criterion", text: "Done", met: true, evidence: "Verified" }];
  await new AgentStore(p.store).saveConversation(conversation(g));
  const events: unknown[] = [];
  await runTurn(p, { text: "Go", conversationId: "c", options: options({ hooks: { onEvent(event, payload) { if (event === "Notification") events.push(payload); } } }) });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ kind: "goal", status, stopReason: status });
  expect(p.events.filter(e => e.type === "island" && e.text.startsWith(`Goal ${status}:`))).toHaveLength(1);
});

it("retains goal spend across runs and stops the next request", async () => {
  const p = new FakePlatform({ script: [[done()]] });
  const g = goal(); g.limits.maxContinuations = 0;
  await new AgentStore(p.store).saveConversation(conversation(g));
  const first = await runTurn(p, { text: "Go", conversationId: "c", options: options() });
  expect(first.conversation.goal?.usage.usd).toBeCloseTo(0.000015);
  await new AgentStore(p.store).modifyConversation("c", c => { if (c.goal) c.goal.limits.maxCostUsd = 0.000015; });
  const second = await runTurn(p, { text: "Go", conversationId: "c", options: options() });
  expect(second.run.reason).toBe("max_cost");
  expect(p.requests).toHaveLength(1);
});

it("includes denials, compactions, continuations and task records in the redacted export", async () => {
  const r = (await runTurn(new FakePlatform({ script: [[done()]] }), { text: "Go", options: options() })).run;
  r.steps.push({ id: "compact", kind: "model", action: "compact", title: "Compaction", status: "ok", startedAt: 1, tokens: { inputTokens: 5, outputTokens: 2 } },
    { id: "denied", kind: "tool", title: "Blocked", status: "denied", error: "api_key=secret123", cause: { kind: "hook", ref: "deny" }, startedAt: 2 },
    { id: "continue", kind: "model", title: "Continue", status: "ok", cause: { kind: "continuation" }, startedAt: 3 });
  r.childJobs = [{ id: "job", parentRunId: r.id, runId: "child", state: "done", startedAt: 1, delivered: true }];
  r.bgTasks = [{ taskId: "bg", runId: r.id, command: "test", state: "exited", outputCursor: 1, tail: '{"OPENAI_API_KEY":"secret123"}' }];
  const output = runTrace(r);
  expect(output).not.toContain("secret123");
  const rows = output.trim().split("\n").map(line => JSON.parse(line));
  expect(rows.map(row => row.type)).toContain("child_job");
  expect(rows.map(row => row.type)).toContain("background_task");
  expect(rows.some(row => row.status === "denied")).toBe(true);
  expect(rows.some(row => row.action === "compact")).toBe(true);
  expect(rows.some(row => row.cause?.kind === "continuation")).toBe(true);
});

describe("cost limits on models without a configured price", () => {
  it("enforces a dollar limit with the family estimate or fallback", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    const r = await runTurn(p, { text: "go", options: opts({ costBudgetUsd: 1 }) });
    expect(p.requests).toHaveLength(1);
    expect(r.run.status).toBe("done");
    const tiny = new FakePlatform({ script: [[text("hi"), done()]] });
    const stopped = await runTurn(tiny, { text: "go", options: opts({ costBudgetUsd: 0.000001 }) });
    expect(tiny.requests).toHaveLength(0);
    expect(stopped.run.reason).toBe("cost_budget");
  });
  it("prices current model families", async () => {
    const { estimatedPrice } = await import("../src/core/pricing");
    expect(estimatedPrice("claude-opus-5-5")).toMatchObject({ input: 4, output: 20, cachedInput: 0.2 });
    expect(estimatedPrice("claude-opus-4-1")).toMatchObject({ input: 15, output: 75, cachedInput: 1.5 });
    expect(estimatedPrice("anthropic/claude-opus-4.5")).toMatchObject({ input: 5, output: 25 });
    expect(estimatedPrice("claude-sonnet-5-5")).toMatchObject({ input: 2, output: 10, cachedInput: 0.1 });
    expect(estimatedPrice("claude-sonnet-4-6")).toMatchObject({ input: 3, output: 15, cachedInput: expect.closeTo(0.3, 10) });
    expect(estimatedPrice("gpt-4o-mini-2024")).toMatchObject({ input: 0.15 });
    expect(estimatedPrice("mistral-nemo12b")).toMatchObject({ input: 0.4 });
    expect(estimatedPrice("gpt-6.1-sol")).toMatchObject({ input: 2, output: 10, cachedInput: 0.1 });
    expect(estimatedPrice("acme-internal-7b")).toMatchObject({ input: 3, output: 15 });
  });
  it("prices a long prompt at its higher rate, the cached part included", async () => {
    const { usageCost } = await import("../src/core/pricing");
    expect(usageCost("claude-haiku-5-5", { inputTokens: 100_000, outputTokens: 1000 }).usd).toBeCloseTo(0.0105, 8);
    expect(usageCost("claude-haiku-5-5", { inputTokens: 200_000, outputTokens: 1000 }).usd).toBeCloseTo(0.1025, 8);
    expect(usageCost("gpt-5.4", { inputTokens: 300_000, cachedInputTokens: 300_000, outputTokens: 0 }).usd).toBeCloseTo(0.15, 8);
  });
  it("matches the org gateway's family table in pricing.rs", async () => {
    const { readFileSync } = await import("node:fs");
    const { CACHE_READ, FAMILY_PRICES, FALLBACK_PRICE, LONG_PROMPT } = await import("../src/core/pricing");
    const rust = readFileSync(new URL("../../../crates/mini-portal/src/gateway_proxy/pricing.rs", import.meta.url), "utf8");
    const table = rust.slice(rust.indexOf("const TABLE"), rust.indexOf("];", rust.indexOf("const TABLE")));
    const rows = [...table.matchAll(/\("([^"]+)",\s*\(([\d_]+),\s*([\d_]+)\)\)/g)].map((m) => [m[1], Number(m[2].replace(/_/g, "")) / 1e6, Number(m[3].replace(/_/g, "")) / 1e6]);
    expect(rows).toEqual(FAMILY_PRICES.map((r) => [...r]));
    const part = (name: string) => rust.slice(rust.indexOf(`const ${name}`), rust.indexOf("];", rust.indexOf(`const ${name}`)));
    const num = (x: string) => (x === "u64::MAX" ? Number.POSITIVE_INFINITY : Number(x.replace(/_/g, "")));
    expect([...part("LONG_PROMPT").matchAll(/\("([^"]+)", ([\w:]+), (\d+), (\d+)\)/g)].map((m) => [m[1], num(m[2]), num(m[3]) / 10, num(m[4]) / 10])).toEqual(LONG_PROMPT.map((r) => [...r]));
    expect([...part("CACHE_READ").matchAll(/\("([^"]+)", \((\d+), (\d+)\)\)/g)].map((m) => [m[1], num(m[2]) / num(m[3])])).toEqual(CACHE_READ.map((r) => [...r]));
    const fb = /FALLBACK: Rate = \(([\d_]+),\s*([\d_]+)\)/.exec(rust)!;
    expect([Number(fb[1].replace(/_/g, "")) / 1e6, Number(fb[2].replace(/_/g, "")) / 1e6]).toEqual([...FALLBACK_PRICE]);
  });
  it("still runs unpriced models when no dollar limit is set", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    const r = await runTurn(p, { text: "go", options: opts() });
    expect(r.run.status).toBe("done");
  });
});

describe("cost on resume", () => {
  it("keeps a resumed run's earlier spend against its budget", async () => {
    const { costPlatform } = await import("../src/core/pricing");
    const run = { id: "r", cost: { usd: 0.9, unpriced: false } } as never;
    const opts = { costBudgetUsd: 1, modelPrices: { m: { input: 1_000_000, output: 1_000_000, cachedInput: 0 } } } as never;
    costPlatform(new FakePlatform() as never, run, opts);
    expect((run as { cost: { usd: number } }).cost.usd).toBe(0.9);
    expect((opts as { costLedger: { limit: number } }).costLedger.limit).toBeCloseTo(0.1);
  });
});

describe("cost enforcement (review fixes)", () => {
  it("charges the whole reservation when a stream ends without reporting usage", async () => {
    const p = new FakePlatform();
    (p as unknown as { complete: unknown }).complete = async function* () { yield { type: "text", text: "partial" }; throw new Error("network"); };
    const o = options({ costBudgetUsd: 1 });
    const run = { id: "r" } as never;
    const wrapped = costPlatform(p as never, run, o);
    await expect(async () => { for await (const _ of wrapped.complete({ system: "", messages: [], model: "test", maxTokens: 100, stream: true })) { /* consume */ } }).rejects.toThrow("network");
    expect(o.costLedger!.reserved).toBeCloseTo(0);
    expect(o.costLedger!.spent).toBeGreaterThan(0);
    expect((run as { cost: { usd: number } }).cost.usd).toBeCloseTo(o.costLedger!.spent);
  });
  it("bounds input by UTF-8 bytes, so dense text cannot slip under the limit", async () => {
    const p = new FakePlatform();
    const o = options({ costBudgetUsd: 0.002 });
    const wrapped = costPlatform(p as never, { id: "r" } as never, o);
    // 400 CJK characters are 1,200 UTF-8 bytes: with the overhead that is over 2,000 tokens at $1/M.
    await expect(async () => { for await (const _ of wrapped.complete({ system: "漢".repeat(400), messages: [], model: "test", maxTokens: 10, stream: true })) { /* consume */ } }).rejects.toBeInstanceOf(CostLimit);
  });
});
