// Easy steps on a cheaper model (core/easy-steps.ts): which model is picked, which steps move, that the chat's own model
// writes every reply, and what a run costs with and without it on a stand-in provider that keeps a cache per model.
import { describe, expect, it } from "vitest";
import { compactConversation } from "../src/core/compact";
import { easyModelFor, easyWords } from "../src/core/easy-steps";
import { runTurn } from "../src/core/loop";
import { CostLimit } from "../src/core/pricing";
import { easyOptions, readSettings } from "../src/core/settings";
import { AgentStore } from "../src/core/store";
import type { CompleteRequest, Conversation, ModelChunk, ModelInfo, RunOptions } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const m = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider: "anthropic", providerKind: "anthropic", contextWindow: 200_000, ...o });
// Set prices, so the picks do not move when the built-in table is corrected.
const modelPrices = {
  big: { input: 4, output: 20, cachedInput: 0.2 }, mid: { input: 2, output: 10, cachedInput: 0.1 }, "mid-1-old": { input: 2, output: 10, cachedInput: 0.1 },
  "mid-2-new": { input: 2, output: 10, cachedInput: 0.1 }, small: { input: 0.5, output: 2.5, cachedInput: 0.05 }, near: { input: 3, output: 12, cachedInput: 0.1 },
};
const MODELS = [m("big", { default: true }), m("mid"), m("small"), m("near")];
const pick = (o: Partial<Parameters<typeof easyModelFor>[0]> = {}) => easyModelFor({ models: MODELS, provider: "anthropic", model: "big", modelPrices, ...o })?.model;

describe("which model does the easy steps", () => {
  it("is one step down: the dearest at half the price or less, not the smallest there is", () => {
    expect(pick()).toBe("mid");
    expect(pick({ model: "mid" })).toBe("small");
    expect(pick({ model: "small" })).toBeUndefined();
  });
  it("is the host's default model's step down when the chat names none", () => expect(pick({ model: undefined, provider: undefined })).toBe("mid"));
  it("stays with the chat's AI service", () => {
    expect(pick({ models: [m("big"), m("mid", { provider: "other" }), m("small")] })).toBe("small");
    expect(pick({ models: [m("big"), m("mid", { provider: "other" })] })).toBeUndefined();
  });
  it("passes over what it cannot price, what reads too little and what is not for text", () => {
    expect(pick({ models: [m("big"), m("mystery")] })).toBeUndefined();
    expect(pick({ models: [m("mystery"), m("small")], model: "mystery" })).toBeUndefined();
    expect(pick({ models: [m("big"), m("mid", { contextWindow: 32_000 }), m("small", { contextWindow: undefined })] })).toBeUndefined();
    expect(easyModelFor({ models: [m("gpt-4o"), m("gpt-4o-mini-audio-preview")], provider: "anthropic", model: "gpt-4o" })).toBeUndefined();
  });
  it("never moves a program on this computer", () => {
    expect(pick({ models: [m("big", { provider: "acp_x", providerKind: "local_agent" }), m("mid", { provider: "acp_x" })], provider: "acp_x" })).toBeUndefined();
    expect(pick({ models: [m("big"), m("llama3", { providerKind: "ollama" })] })).toBeUndefined();
  });
  it("takes the newer of two at one price, and a small version of the same model first", () => {
    expect(pick({ models: [m("big"), m("mid-1-old"), m("mid-2-new")] })).toBe("mid-2-new");
    expect(easyModelFor({ models: [m("gpt-5"), m("o4-mini"), m("gpt-5-mini"), m("gpt-5-nano")], provider: "anthropic", model: "gpt-5", modelPrices: {
      "gpt-5": { input: 10, output: 40 }, "o4-mini": { input: 5, output: 20 }, "gpt-5-mini": { input: 1, output: 4 }, "gpt-5-nano": { input: 0.1, output: 1 } } })?.model).toBe("gpt-5-mini");
  });
  it("takes the newest of a line with Mini's own prices, not the older one that costs more", () => {
    const models = ["claude-opus-5-6", "claude-opus-4-8", "claude-sonnet-5-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001", "claude-haiku-5-5"].map((id) => m(id));
    const of = (model: string) => easyModelFor({ models, provider: "anthropic", model })?.model;
    expect(of("claude-opus-5-6")).toBe("claude-sonnet-5-6");
    expect(of("claude-opus-4-8")).toBe("claude-sonnet-5-6");
    expect(of("claude-sonnet-5-6")).toBe("claude-haiku-5-5");
    expect(of("claude-haiku-5-5")).toBeUndefined();
  });
  it("uses the one the person named, at any price, and none at all when that one is not there", () => {
    expect(pick({ choice: "near" })).toBe("near");
    expect(pick({ choice: "anthropic::small" })).toBe("small");
    expect(pick({ choice: "gone" })).toBeUndefined();
  });
  it("is on unless it is turned off, and off for a run nothing was said to", () => {
    expect(easyOptions(readSettings({}))).toEqual({ easySteps: {} });
    expect(easyOptions(readSettings({ easyModel: " x::y " }))).toEqual({ easySteps: { model: "x::y" } });
    expect(easyOptions(readSettings({ easySteps: false, easyModel: "y" }))).toEqual({});
  });
});

const long = (): Conversation["history"] => Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? "assistant" as const : "user" as const, content: [{ type: "text" as const, text: `${i} ${"word ".repeat(300)}` }] }));
const chat = (): Conversation => ({ id: "c", title: "Chat", createdAt: 0, updatedAt: 0, items: [], history: long() });
const withModels = (p: FakePlatform, models = MODELS) => Object.assign(p, { listModels: async () => models });
const o = (extra: Partial<RunOptions> = {}) => opts({ provider: "anthropic", model: "big", modelPrices, easySteps: {}, ...extra });
const modelsOf = (p: FakePlatform) => p.requests.map((r) => r.model);

describe("the summary", () => {
  const compact = (p: FakePlatform, writer: { model: string; contextWindow?: number } | undefined, conv = chat()) =>
    compactConversation(p, conv, { model: "big", window: 200_000, writer, now: 1, newId: (x) => x });
  it("is written by the cheaper model, and says so", async () => {
    const p = new FakePlatform({ script: [[text("Sum"), done()]] });
    expect(await compact(p, { model: "mid", contextWindow: 200_000 })).toMatchObject({ writer: "mid", summarized: true });
    expect(modelsOf(p)).toEqual(["mid"]);
  });
  for (const [why, first] of [["fails", [{ type: "error", message: "404 no such model" }]], ["says nothing", [done()]], ["is cut off", [text("Su"), done("max_tokens")]]] as [string, ModelChunk[]][])
    it(`is written by the chat's model when the cheaper one ${why}`, async () => {
      const p = new FakePlatform({ script: [first, [text("Whole"), done()]] }), conv = chat();
      const r = await compact(p, { model: "mid", contextWindow: 200_000 }, conv);
      expect(modelsOf(p)).toEqual(["mid", "big"]);
      expect(r?.writer).toBeUndefined();
      expect(JSON.stringify(conv.history)).toContain("Whole");
    });
  it("stays with the chat's model when the cheaper one would be shown less of the chat", async () => {
    const p = new FakePlatform({ script: [[text("Sum"), done()]] });
    await compact(p, { model: "mid", contextWindow: 100_000 });
    expect(modelsOf(p)).toEqual(["big"]);
  });
  it("does not go on to the dearer model when the money is spent", async () => {
    const p = new FakePlatform({ script: [() => { throw new CostLimit("cost_budget"); }] });
    await compact(p, { model: "mid", contextWindow: 200_000 }).catch(() => undefined);
    expect(modelsOf(p)).toEqual(["mid"]);
  });
});

const look = (extra: Record<string, unknown> = {}) => [tool("d", "delegate", { task: "Find the file", role: "explore", ...extra }), done("tool_use")];
describe("the steps of a run", () => {
  const go = async (script: FakePlatform["script"], extra: Partial<RunOptions> = {}, models = MODELS) => {
    const p = withModels(new FakePlatform({ script, actions: [action("files.read.v1"), action("notes.read.v1")] }), models);
    return { p, r: await runTurn(p, { text: "Go", options: o(extra) }) };
  };
  it("hands a look-up to the cheaper model and keeps every reply on the chat's", async () => {
    const { p, r } = await go([look(), [text("Found"), done()], [text("Answer"), done()]]);
    expect(modelsOf(p)).toEqual(["big", "mid", "big"]);
    expect(r.run.model).toBe("big");
    expect(r.run.steps.find((s) => s.subRunId)).toMatchObject({ model: "mid", input: { model: "mid" } });
    // 10 tokens in and 5 out at $2/$10 against $4/$20.
    expect(r.run.easy).toMatchObject({ model: "mid", steps: 1 });
    expect(r.run.easy?.usd).toBeCloseTo(70e-6, 9);
    expect(r.run.easy?.chatUsd).toBeCloseTo(140e-6, 9);
  });
  it("does it for look-ups that go at once, and shows each one's model", async () => {
    const one = (req: CompleteRequest): ModelChunk[] => [text(`Found by ${req.model}`), done()];
    const { p, r } = await go([[tool("d", "delegate_parallel", { tasks: [{ id: "a", task: "Find a", role: "explore" }, { id: "b", task: "Weigh b", role: "reviewer" }] }), done("tool_use")], one, one, [text("Answer"), done()]]);
    expect(modelsOf(p).slice(1, 3).sort()).toEqual(["big", "mid"]);
    expect(r.run.steps.find((s) => s.children)?.children?.map((c) => c.model)).toEqual(["mid", "big"]);
    expect(r.run.easy?.steps).toBe(1);
  });
  for (const [why, script, extra] of [
    ["turned off", look(), { easySteps: undefined }],
    ["the call names a model", look({ model: "near" }), {}],
    ["it is asked to think hard", look({ thinking: "hard" }), {}],
    ["the helper has to judge", [tool("d", "delegate", { task: "Check it", role: "reviewer" }), done("tool_use")], {}],
    ["the helper has no role", [tool("d", "delegate", { task: "Do it" }), done("tool_use")], {}],
  ] as [string, ModelChunk[], Partial<RunOptions>][])
    it(`leaves it alone when ${why}`, async () => {
      const { p, r } = await go([script, [text("Done"), done()], [text("Answer"), done()]], extra);
      expect(modelsOf(p)).not.toContain("mid");
      expect(r.run.easy).toBeUndefined();
    });
  it("does a look-up once more on the chat's model when the cheaper one fails, and counts both", async () => {
    const { p, r } = await go([look(), () => { throw new Error("401 not allowed on this model"); }, [text("Found"), done()], [text("Answer"), done()]]);
    expect(modelsOf(p)).toEqual(["big", "mid", "big", "big"]);
    expect(r.run.status).toBe("done");
    expect(r.run.easy).toBeUndefined();
  });
  it("runs as before when the host cannot say which models it has", async () => {
    const p = Object.assign(new FakePlatform({ script: [look(), [text("Found"), done()], [text("Answer"), done()]], actions: [action("files.read.v1")] }), { listModels: async () => { throw new Error("no"); } });
    await runTurn(p, { text: "Go", options: o() });
    expect(modelsOf(p)).toEqual(["big", "big", "big"]);
  });
  it("writes the summary in a run on the cheaper model and names it on the step", async () => {
    const p = withModels(new FakePlatform({ script: [[text("Sum"), done()], [text("Answer"), done()]] }));
    await new AgentStore(p.store).saveConversation({ ...chat(), history: long().map((x) => ({ ...x, content: [{ type: "text" as const, text: "word ".repeat(12_000) }] })) });
    const r = await runTurn(p, { text: "Go", conversationId: "c", options: o({ contextWindow: 200_000, memory: false }) });
    expect(modelsOf(p)).toEqual(["mid", "big"]);
    expect(r.run.steps.find((s) => s.action === "compact")).toMatchObject({ model: "mid", summary: expect.stringContaining("by mid") });
  });
});

it("says what moved and what it saved, as an estimate", () => {
  expect(easyWords({ model: "mid", steps: 1, usd: 0.03, chatUsd: 0.06 })).toBe("1 step on mid, about $0.03 less");
  expect(easyWords({ model: "mid", steps: 2, usd: 0.001, chatUsd: 0.002 })).toBe("2 steps on mid");
});

/**
 * A stand-in provider: four characters to a token, and what a model has read before (the same start of the same request)
 * comes from that model's own cache. Prices are Anthropic's list prices of Dec 24, 2026 for Opus 5.6, Sonnet 5.6 and Haiku
 * 5.5 up to 100,000 tokens. The figures are of this script, not of real chats.
 */
const LIST = { opus: { input: 4, output: 20, cachedInput: 0.2 }, sonnet: { input: 2, output: 10, cachedInput: 0.1 }, haiku: { input: 0.1, output: 0.5, cachedInput: 0.01 } };
function meter() {
  const seen = new Map<string, string[][]>();
  return (req: CompleteRequest, out: ModelChunk[], outTokens: number): ModelChunk[] => {
    const parts = [JSON.stringify(req.tools ?? []) + req.system, ...req.messages.map((x) => JSON.stringify(x))];
    const before = seen.get(req.model ?? "") ?? [];
    const same = Math.max(0, ...before.map((b) => { let n = 0; while (n < parts.length && parts[n] === b[n]) n++; return n; }));
    seen.set(req.model ?? "", [...before, parts]);
    const size = (l: string[]) => Math.ceil(l.reduce((n, x) => n + x.length, 0) / 4);
    return [...out, { type: "done", stopReason: out.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn", usage: { inputTokens: size(parts), cachedInputTokens: size(parts.slice(0, same)), outputTokens: outTokens } }];
  };
}
/** One long task: three look-ups of eight reads each, twelve reads of its own, and an answer. */
async function replay(easy: boolean, switchAfter = Infinity) {
  const read = meter(), left = new Map<string, number>();
  let own = 0;
  const p = withModels(new FakePlatform({ actions: [action("files.read.v1")], invoke: () => ({ status: "ok", output: "line of a file\n".repeat(400) }) }),
    [m("opus"), m("sonnet"), m("haiku")]);
  const usd: Record<string, number> = {};
  p.complete = async function* (req: CompleteRequest) {
    if (own >= switchAfter && !req.system.includes("fast scout")) req = { ...req, model: "sonnet" };
    const scout = req.system.includes("fast scout");
    let out: ModelChunk[], words = 150;
    if (scout) {
      const id = JSON.stringify(req.messages[0]), n = left.get(id) ?? 8;
      left.set(id, n - 1);
      out = n > 0 ? [tool(`r${n}`, "files__read__v1", { text: `${id.length}-${n}` })] : [text("Found it.")];
      if (n === 0) words = 400;
    } else {
      own++;
      out = own <= 3 ? [tool(`d${own}`, "delegate", { task: `Find part ${"x".repeat(own)}`, role: "explore" })] : own <= 15 ? [tool(`m${own}`, "files__read__v1", { text: `own ${own}` })] : [text("Answer")];
      if (own > 15) words = 900;
    }
    const chunks = read(req, out, words), u = (chunks.at(-1) as { usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number } }).usage, pr = LIST[req.model as keyof typeof LIST];
    // Cache writes cost a quarter more than reading fresh (5-minute cache).
    const cost = ((u.inputTokens - u.cachedInputTokens) * pr.input * 1.25 + u.cachedInputTokens * pr.cachedInput + u.outputTokens * pr.output) / 1e6;
    const key = scout ? "look-ups" : "own";
    usd[key] = (usd[key] ?? 0) + cost;
    yield* chunks;
  } as typeof p.complete;
  const r = await runTurn(p, { text: "Find out how it works", options: opts({ provider: "anthropic", model: "opus", modelPrices: LIST, maxSteps: 40, memory: false, ...(easy ? { easySteps: {} } : {}) }) });
  expect(r.run.status).toBe("done");
  return { run: r.run, usd, total: Object.values(usd).reduce((a, b) => a + b, 0) };
}

describe("what it costs on a stand-in provider", () => {
  it("halves the look-ups and leaves the rest as it was; changing the run's own model for its last step costs more, not less", async () => {
    // The answer alone on the other model: it has read nothing yet, so it pays for the whole chat again. (One step earlier is about even since
    // the tool list was cut to what a run finds, #1418.)
    const [before, after, early, late] = [await replay(false), await replay(true), await replay(false, 7), await replay(false, 15)];
    if (process.env.EVAL_REPORT) console.log(JSON.stringify({ before: before.usd, after: after.usd, early: early.usd, late: late.usd, totals: [before.total, after.total, early.total, late.total], easy: after.run.easy }, null, 1));
    expect(after.usd["look-ups"] / before.usd["look-ups"]).toBeCloseTo(0.5, 2);
    expect(after.usd.own).toBeCloseTo(before.usd.own, 6);
    expect(after.total).toBeLessThan(before.total);
    expect(late.usd.own).toBeGreaterThan(before.usd.own);
  });
});
