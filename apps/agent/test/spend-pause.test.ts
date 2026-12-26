// The money a run may spend (core/pricing.ts, core/loop.ts): with somebody there it pauses and asks, once for the run and
// its helpers together; with nobody there it stops as before. The bound on a call counts what the provider counted already.
import { describe, expect, it } from "vitest";
import { createGoal } from "../src/core/goal";
import { runTurn } from "../src/core/loop";
import { costPlatform, onCostLimit } from "../src/core/pricing";
import { AgentStore } from "../src/core/store";
import type { BudgetQuestion, CompleteRequest, Run, RunOptions } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

// $1 for each token the model writes and nothing for what it reads, so the sums are whole numbers.
const modelPrices = { test: { input: 0, output: 1_000_000, cachedInput: 0 } };
const o = (extra: Partial<RunOptions> = {}) => opts({ model: "test", modelPrices, maxTokens: 10, ...extra });
function there(script: FakePlatform["script"], answers: ("continue" | "stop")[]) {
  const p = new FakePlatform({ script, actions: [action("files.read.v1"), action("notes.read.v1")] }), asked: BudgetQuestion[] = [], seen: (Run | undefined)[] = [];
  p.budgetAnswer = async (q) => {
    asked.push(q);
    seen.push(await new AgentStore(p.store).getRun(q.runId));
    return answers.shift() ?? "stop";
  };
  return { p, asked, seen };
}
const read = (id: string, out = 8) => [tool(id, "files__read__v1", { text: id }), done("tool_use", 5, out)];

describe("a run that reaches its spending limit", () => {
  it("pauses, asks, and goes on with another budget's worth", async () => {
    const { p, asked, seen } = there([read("a"), read("b"), [text("Done"), done("end_turn", 5, 4)]], ["continue"]);
    const r = await runTurn(p, { text: "Go", options: o({ costBudgetUsd: 20 }) });
    // $8 leaves $12: a call of 10 fits. $16 leaves $4: it does not.
    expect(asked).toEqual([{ runId: r.run.id, used: 16, limit: 20, money: { raised: 40 } }]);
    expect(seen[0]).toMatchObject({ status: "waiting", pause: { kind: "budget", money: true, used: 16, limit: 20 } });
    expect(r.run).toMatchObject({ status: "done", costBudgetUsd: 40 });
    expect(r.run.pause).toBeUndefined();
    expect(r.run.cost?.usd).toBe(20);
  });
  it("stops when the person says so, asks no second time, and says which limit it was", async () => {
    const { p, asked } = there([read("a"), read("b")], ["stop"]);
    const r = await runTurn(p, { text: "Go", options: o({ costBudgetUsd: 20 }) });
    expect(asked).toHaveLength(1);
    expect(p.requests).toHaveLength(2);
    expect(r.run).toMatchObject({ status: "stopped", reason: "cost_budget", costBudgetUsd: 20 });
  });
  it("gives the next step what it needs when that is more than the budget", async () => {
    const { p, asked } = there([[text("Done"), done("end_turn", 5, 4)]], ["continue"]);
    const r = await runTurn(p, { text: "Go", options: o({ costBudgetUsd: 2 }) });
    expect(asked).toMatchObject([{ used: 0, limit: 2, money: { raised: 10 } }]);
    expect(r.run.status).toBe("done");
  });
  it("asks once for helpers that go at once, and all of them go on", async () => {
    const helper = [text("Found"), done("end_turn", 5, 6)];
    const { p, asked } = there([
      [tool("d", "delegate_parallel", { tasks: [{ id: "a", task: "Find a" }, { id: "b", task: "Find b" }] }), done("tool_use", 5, 8)], helper, helper, [text("Done"), done("end_turn", 5, 4)],
    ], ["continue", "continue"]);
    const r = await runTurn(p, { text: "Go", options: o({ costBudgetUsd: 12 }) });
    expect(asked.every((q) => q.runId === r.run.id)).toBe(true);
    // $8 spent of $12: up to $24. The second helper waits for the first to end instead of asking again; the answer then asks once more.
    expect(asked.map((q) => [q.used, q.limit])).toEqual([[8, 12], [20, 24]]);
    expect(r.run.steps.find((s) => s.children)?.children?.map((c) => c.status)).toEqual(["done", "done"]);
    expect(r.run.cost?.usd).toBe(24);
  });
  it("stops with nobody there, and never asks about a limit of 0 or a goal's own", async () => {
    const alone = new FakePlatform({ script: [read("a"), read("b", 5)], actions: [action("files.read.v1")] });
    expect((await runTurn(alone, { text: "Go", options: o({ costBudgetUsd: 13 }) })).run).toMatchObject({ status: "stopped", reason: "cost_budget" });
    const zero = there([], ["continue"]);
    expect((await runTurn(zero.p, { text: "Go", options: o({ costBudgetUsd: 0 }) })).run.reason).toBe("cost_budget");
    expect(zero.asked).toHaveLength(0);
    const g = createGoal({ objective: "Ship", now: 0, newId: (x) => x }), aim = there([], ["continue"]);
    if ("error" in g) throw new Error(g.error);
    g.goal.limits.maxCostUsd = 0;
    await new AgentStore(aim.p.store).saveConversation({ id: "c", title: "Chat", createdAt: 0, updatedAt: 0, items: [], history: [], goal: g.goal, goalRevision: "v1" });
    expect((await runTurn(aim.p, { text: "Go", conversationId: "c", options: o({ costBudgetUsd: 50 }) })).run.reason).toBe("max_cost");
    expect(aim.asked).toHaveLength(0);
  });
  it("does not go past a goal's limit when the run's own is raised", async () => {
    const run = { id: "r" } as Run, x = o({ costBudgetUsd: 20 }), p = new FakePlatform({ script: [[done("end_turn", 5, 10)], [done("end_turn", 5, 10)], [done("end_turn", 5, 5)]] });
    const goal = { status: "active", limits: { maxCostUsd: 25 }, usage: { usd: 0 } } as never;
    const priced = costPlatform(p, run, x, goal);
    onCostLimit(x, async () => 20, goal);
    const call = async () => { for await (const _ of priced.complete({ system: "", messages: [], model: "test", maxTokens: 10, stream: true })) { /* read it all */ } };
    await call(); await call(); await call();
    expect(p.requests.map((r) => r.maxTokens)).toEqual([10, 10, 5]);
    await expect(call()).rejects.toMatchObject({ reason: "max_cost" });
  });
  it("keeps the limit it was raised to when the run is taken up again", () => {
    const run = { id: "r", cost: { usd: 25, unpriced: false }, costBudgetUsd: 40 } as Run, x = o({ costBudgetUsd: 20 });
    costPlatform(new FakePlatform(), run, x);
    expect(run.costBudgetUsd).toBe(40);
    expect(x.costLedger?.limit).toBe(15);
  });
  it("asks nothing once the run is over", async () => {
    const { p, asked } = there([[text("Done"), done("end_turn", 5, 10)]], ["continue"]), x = o({ costBudgetUsd: 10 });
    const r = await runTurn(p, { text: "Go", options: x });
    expect(r.run.status).toBe("done");
    expect(asked).toHaveLength(0);
  });
  it("stops, and starts no call, when the person stops the run while it asks", async () => {
    const stop = new AbortController(), p = new FakePlatform({ script: [read("a"), read("b")], actions: [action("files.read.v1")] });
    p.budgetAnswer = async () => { stop.abort(); return "continue"; };
    const r = await runTurn(p, { text: "Go", signal: stop.signal, options: o({ costBudgetUsd: 20 }) });
    expect(p.requests).toHaveLength(2);
    expect(r.run).toMatchObject({ status: "stopped", reason: "stopped" });
  });
});

describe("how much a call may cost at most", () => {
  const price = { "claude-x": { input: 1, output: 0, cachedInput: 1 }, other: { input: 1, output: 0, cachedInput: 1 } };
  const setup = (reported: number) => {
    const p = new FakePlatform({ script: [[done("end_turn", reported, 1)], [done("end_turn", reported, 1)]] }), x = opts({ modelPrices: price, costBudgetUsd: 1000 });
    const priced = costPlatform(p, { id: "r" } as Run, x);
    /** What is held for the call while it runs, in tokens. */
    const held = async (req: Partial<CompleteRequest>) => {
      const it = priced.complete({ system: "", messages: [], model: "claude-x", maxTokens: 1, stream: true, ...req })[Symbol.asyncIterator]();
      await it.next();
      const tokens = (x.costLedger?.reserved ?? 0) * 1e6;
      while (!(await it.next()).done) { /* read it all */ }
      return tokens;
    };
    return { held };
  };
  const words = (n: number) => ({ role: "user" as const, content: "word ".repeat(n) });
  it("takes the provider's own count for what it has seen, and a token a byte for the rest", async () => {
    const { held } = setup(2_600);
    expect(await held({ messages: [words(2_000)] })).toBeGreaterThan(10_000);
    const next = await held({ messages: [words(2_000), { role: "assistant", content: "ok" }] });
    // 2,600 counted, the new message and the allowance, at the price of a cache write.
    expect(next).toBeGreaterThan(2_600 * 1.25);
    expect(next).toBeLessThan((2_600 + 1_024 + 100) * 1.25);
  });
  it("counts again from where the request differs", async () => {
    const { held } = setup(2_600);
    await held({ messages: [words(2_000)] });
    expect(await held({ messages: [{ role: "user", content: "other ".repeat(2_000) }] })).toBeGreaterThan(12_000 * 1.25);
  });
  it("does not take an image's data for text on Claude, and still does where its size in tokens is not known", async () => {
    const messages = [{ role: "user" as const, content: [{ type: "image" as const, mediaType: "image/png", data: "A".repeat(400_000) }] }];
    expect(await setup(10).held({ messages })).toBeLessThan(8_000);
    expect(await setup(10).held({ messages })).toBeGreaterThan(4_784);
    expect(await setup(10).held({ messages, model: "other" })).toBeGreaterThan(400_000);
  });
});
