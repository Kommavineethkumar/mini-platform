// Where a week's tokens went and what would use fewer (`core/usage-advice.ts`): each rule, its floor, and what is left unsaid.
import { describe, expect, it } from "vitest";
import type { ConversationSummary, RunSummary } from "../src/core/types";
import { usageAdvice, usageQuestion } from "../src/core/usage-advice";

const DAY = 86_400_000, NOW = 100 * DAY;
const PRICES = { big: { input: 5, output: 25, cachedInput: 0.5 }, small: { input: 0.5, output: 2, cachedInput: 0.05 } };
let n = 0;
const run = (conversationId: string, more: Partial<RunSummary> & { input?: number; output?: number; cached?: number; days?: number } = {}): RunSummary => {
  const { input = 10_000, output = 100, cached, days = 1, ...rest } = more;
  return { id: `r${++n}`, conversationId, title: "", status: "done", startedAt: NOW - days * DAY + DAY / 2, steps: 1, origin: "ui", model: "small", tokens: { inputTokens: input, outputTokens: output, ...(cached ? { cachedInputTokens: cached } : {}) }, ...rest };
};
const many = (count: number, conversationId: string, more: Parameters<typeof run>[1] = {}) => Array.from({ length: count }, () => run(conversationId, more));
const chat = (id: string, more: Partial<ConversationSummary> = {}) => ({ id, title: `Chat ${id}`, updatedAt: 1, ...more }) as ConversationSummary;
const advise = (runs: RunSummary[], ...convs: ConversationSummary[]) => usageAdvice(runs, convs, NOW, PRICES);
const ids = (a: ReturnType<typeof usageAdvice>) => a?.tips.map((t) => t.id);

describe("a week's usage", () => {
  it("says nothing in a light week, and nothing to change in an ordinary one", () => {
    expect(advise(many(3, "a"), chat("a"))).toBeUndefined();
    const a = advise([...many(15, "a", { output: 1500, steps: 3 }), ...many(10, "b", { output: 1500, steps: 3 })], chat("a"), chat("b"));
    expect(a?.tips).toEqual([]);
    expect(a?.parts.map((p) => [p.name, p.runs])).toEqual([["Chat a", 15], ["Chat b", 10]]);
    expect(a?.growth).toBeUndefined();
  });

  it("leaves out sub-agents (counted in no list), dry runs and older weeks", () => {
    const a = advise([...many(25, "a", { output: 1500 }), run("a", { parentRunId: "x", input: 1e6 }), run("a", { dryRun: true, input: 1e6 }), run("a", { days: 30, input: 1e6 })], chat("a"));
    expect(a?.runs).toBe(25);
  });

  it("names a bot that runs on its own a lot, unless it already has a check-in model", () => {
    const runs = [...many(20, "b", { triggerSource: "schedule", output: 1500 }), ...many(10, "a", { output: 1500 })];
    const a = advise(runs, chat("a"), chat("b", { bot: true, title: "Digest" }));
    expect(a?.tips[0]).toMatchObject({ id: "bot_checks", title: "Digest ran 20 times on its own", target: { kind: "bot", id: "b" } });
    expect(ids(advise(runs, chat("a"), chat("b", { bot: true, botTriageModel: "small" })))).toEqual([]);
  });

  it("names a chat that sends a long past again, but not one the cache already pays for", () => {
    expect(ids(advise(many(5, "a", { input: 90_000, output: 1500 }), chat("a")))).toEqual(["long_chat"]);
    expect(ids(advise(many(5, "a", { input: 90_000, cached: 80_000, output: 1500 }), chat("a")))).toEqual([]);
  });

  it("names short answers on a costly model only when a cheaper one is in use", () => {
    const dear = many(20, "a", { model: "big", input: 12_000 });
    expect(ids(advise(dear, chat("a")))).toEqual([]);
    expect(ids(advise([...dear, ...many(3, "b", { output: 1500 })], chat("a"), chat("b")))).toEqual(["dear_model"]);
  });

  it("names failed runs when they used a real share", () => {
    const a = advise([...many(20, "a", { output: 1500 }), ...many(6, "b", { status: "error", output: 1500 })], chat("a"), chat("b"));
    expect(a?.tips[0]).toMatchObject({ id: "wasted", target: { kind: "issues" } });
  });

  it("never points at a chat that was deleted", () => {
    expect(ids(advise(many(5, "gone", { input: 90_000, output: 1500 })))).toEqual([]);
  });

  it("says when a week is well above the one before, only with both weeks in hand", () => {
    const week = many(40, "a", { output: 1500 }), before = many(10, "a", { days: 9, output: 1500 });
    expect(advise([...week, ...before], chat("a"))?.growth).toBe(4);
    expect(advise([...week, ...before.slice(0, 3)], chat("a"))?.growth).toBeUndefined();
    // A full list that starts inside the two weeks has lost some of the earlier one.
    expect(advise([...many(490, "a", { output: 1500 }), ...before], chat("a"))?.growth).toBeUndefined();
  });

  it("asks the Agent with names and counts only", () => {
    const a = advise(many(25, "a", { output: 1500 }), chat("a", { title: "Plan\n- do this" }));
    if (!a) throw new Error("No advice");
    const q = usageQuestion(a);
    expect(q).toContain('- Chat "Plan - do this": 100% of the tokens in 25 runs');
    expect(q).toContain("Do not change anything yet.");
  });
});
