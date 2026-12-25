// A model that is busy, over its limit, out of credit, gone or not reached (core/backup-model.ts and the retries in core/loop.ts),
// on a stand-in service that fails in each way: what the run does, where the chat goes, what it costs and what is said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupFor, forgetTroubles, moveCost, otherModels, troubleOf } from "../src/core/backup-model";
import { Control } from "../src/core/control";
import { runTurn as startTurn } from "../src/core/loop";
import type { CompleteRequest, ModelChunk, ModelInfo, ModelTrouble, Run, RunOptions } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool } from "./fake";

const M = (id: string, provider: string, o: Partial<ModelInfo> = {}): ModelInfo => ({ id, provider, providerKind: provider, contextWindow: 200_000, ...o });
const MODELS = [
  M("claude-opus-5-6", "anthropic", { name: "Claude Opus 5.6", default: true }), M("claude-sonnet-5-6", "anthropic", { name: "Claude Sonnet 5.6" }), M("claude-sonnet-4-6", "anthropic"),
  M("gpt-6", "openai", { name: "GPT-6" }), M("gpt-4o-mini-tts", "openai"), M("small", "openai", { contextWindow: 3_000 }),
  M("qwen4", "ollama", { local: true }), M("codex", "acp_codex", { providerKind: "local_agent" }),
];
/** How the host reports what a service answered (crates/mini-caps/src/model/mod.rs). */
const refusal = (message: string, detail: Record<string, unknown> = {}) => Object.assign(new Error(message), { code: "upstream_error", detail: { provider: "x", attempts: 4, ...detail } });
const FAILS = {
  overloaded: () => refusal("Overloaded", { status: 529, code: "overloaded_error" }),
  minute: () => refusal("This request would exceed your organisation's rate limit", { status: 429, code: "rate_limit_error", retryAfterMs: 2_000 }),
  hour: () => refusal("Rate limit reached", { status: 429, attempts: 1, retryAfterMs: 3_600_000 }),
  cap: () => refusal("You have reached your specified API usage limits.", { status: 400, attempts: 1, code: "invalid_request_error", outOfCredit: true }),
  credit: () => refusal("You exceeded your current quota", { status: 429, attempts: 1, code: "insufficient_quota" }),
  gone: () => refusal("The model `x` does not exist or you do not have access to it.", { status: 404, attempts: 1, code: "model_not_found" }),
  offline: () => refusal("could not reach the anthropic provider `anthropic`: io: Connection refused", { status: undefined, unreachable: true }),
  key: () => refusal("invalid x-api-key", { status: 401, attempts: 1, code: "authentication_error" }),
  wrong: () => refusal("messages: at least one message is required", { status: 400, attempts: 1, code: "invalid_request_error" }),
} satisfies Record<string, () => Error>;

/** A service whose models answer, or fail, as `how` says: by model, then by the calls that model has had. */
class StandIn extends FakePlatform {
  models: ModelInfo[] | undefined = MODELS;
  private had = new Map<string, number>();
  constructor(private how: Record<string, (n: number, req: CompleteRequest) => ModelChunk[] | Error>, o: ConstructorParameters<typeof FakePlatform>[0] = {}) { super(o); }
  listModels = async () => { if (!this.models) throw new Error("no list"); return this.models; };
  async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const n = (this.had.get(req.model!) ?? 0) + 1;
    this.had.set(req.model!, n);
    const out = this.how[req.model!]?.(n, req) ?? new Error(`no answer for ${req.model}`);
    if (out instanceof Error) throw out;
    yield* out;
  }
  get calls() { return this.requests.map((r) => r.model); }
}
const says = (t = "Fine."): ModelChunk[] => [text(t), done("end_turn", 100, 10)];
const o = (x: Partial<RunOptions> = {}) => opts({ provider: "anthropic", model: "claude-opus-5-6", contextWindow: 200_000, ...x });
const notices = (r: Run) => r.segments.flatMap((s) => (s.type === "notice" ? [s.text] : []));
const BACKUP = "openai::gpt-6";
/** A turn with its waits passing at once. */
const runTurn: typeof startTurn = async (...a) => {
  let over = false;
  const turn = startTurn(...a).finally(() => { over = true; });
  while (!over) await vi.advanceTimersByTimeAsync(250);
  return turn;
};
beforeEach(() => { forgetTroubles(); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("what is wrong with a model", () => {
  it.each<[keyof typeof FAILS, ModelTrouble | undefined]>([["overloaded", "busy"], ["minute", "limit"], ["hour", "limit"], ["cap", "spent"], ["credit", "spent"], ["gone", "gone"], ["offline", "down"], ["key", "key"], ["wrong", undefined]])("%s is %s", (f, t) => {
    expect(troubleOf(FAILS[f]())).toBe(t);
  });
  it("knows a missing model in Claude's own words, which say only its name", () => {
    expect(troubleOf(refusal("model: claude-x", { status: 404, attempts: 1, code: "not_found_error" }))).toBe("gone");
  });
  it("reads it from the words when the host gives no detail", () => {
    expect(troubleOf(new Error("overloaded"))).toBe("busy");
    expect(troubleOf(new Error("Your credit balance is too low to access the API."))).toBe("spent");
    expect(troubleOf(new Error("The model `gpt-9` does not exist"))).toBe("gone");
    expect(troubleOf(new Error("This model's maximum context length is 8192 tokens"))).toBeUndefined();
  });
});

describe("with a backup model the person chose", () => {
  it.each<keyof typeof FAILS>(["overloaded", "minute", "hour", "cap", "credit", "gone", "offline"])("goes on with it when the model is: %s", async (f) => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS[f](), "gpt-6": () => says() });
    const { run } = await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(run.status).toBe("done");
    expect(p.calls).toEqual(["claude-opus-5-6", "gpt-6"]);
    expect(p.requests[1].provider).toBe("openai");
    expect(run.attempts?.at(-1)).toMatchObject({ model: "gpt-6", fallback: true });
    expect(notices(run)).toEqual([expect.stringMatching(/^Claude Opus 5\.6 .+, so your backup model, GPT-6, goes on\./)]);
  });
  it.each<keyof typeof FAILS>(["key", "wrong"])("does not, when it would hide what the person has to put right: %s", async (f) => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS[f](), "gpt-6": () => says() });
    const { run } = await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(run.status).toBe("error");
    expect(new Set(p.calls)).toEqual(new Set(["claude-opus-5-6"]));
  });
  it("asks the host for short waits, and only while there is a backup to turn to", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS.overloaded(), "gpt-6": () => says() });
    await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(p.requests.map((r) => [r.tellWaits, r.maxWaitMs])).toEqual([[true, 8_000], [true, undefined]]);
  });
  it("stays on it to the end of the run, and goes back to the chat's own model once that has rested", async () => {
    const p = new StandIn({ "claude-opus-5-6": (n) => (n === 1 ? FAILS.overloaded() : says()), "gpt-6": (n) => (n < 3 ? [tool(`t${n}`, "files__read__v1", { path: "a" }), done("tool_use")] : says()) }, { actions: [action("files.read.v1")] });
    const one = await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(p.calls).toEqual(["claude-opus-5-6", "gpt-6", "gpt-6", "gpt-6"]);
    // The next message does not find out all over again.
    const two = await runTurn(p, { conversationId: one.conversation.id, text: "And?", options: o({ fallbackModel: BACKUP }) });
    expect(p.calls.slice(4)).toEqual(["gpt-6"]);
    expect(notices(two.run)[0]).toContain("Claude Opus 5.6 is busy");
    vi.advanceTimersByTime(4 * 60_000);
    await runTurn(p, { conversationId: one.conversation.id, text: "Now?", options: o({ fallbackModel: BACKUP }) });
    expect(p.calls.slice(5)).toEqual(["claude-opus-5-6"]);
  });
  it("gives a helper the same backup, and one that starts later begins on the model in use", async () => {
    const p = new StandIn({ "claude-opus-5-6": (n) => (n === 1 ? [tool("d", "delegate", { task: "Look up the opening hours", role: "explore" }), done("tool_use")] : FAILS.overloaded()), "gpt-6": () => says("Nine to five.") }, { actions: [action("files.read.v1")] });
    const { run } = await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(run.status).toBe("done");
    // The helper finds out once; the run itself then starts its next step there, after one try of its own model.
    expect(p.calls).toEqual(["claude-opus-5-6", "claude-opus-5-6", "gpt-6", "claude-opus-5-6", "gpt-6"]);
  });
});

describe("where a chat may go by itself", () => {
  const at = (choice: string, from: string, x: Partial<Parameters<typeof backupFor>[0]> = {}) => { const [provider, model] = from.split("::"); const r = backupFor({ choice, models: MODELS, from: { provider, model }, ...x }); return "refused" in r ? r.refused : r.model.id; };
  it("never from the person's own computer to a service", () => {
    expect(at(BACKUP, "ollama::qwen4")).toBe("private");
    expect(at("qwen4", "anthropic::claude-opus-5-6")).toBe("qwen4");
  });
  it("never out of the organisation's gateway", () => {
    const models = [M("a", "org", { gateway: true }), M("b", "org", { gateway: true }), M("c", "openai")];
    const f = (choice: string) => { const r = backupFor({ choice, models, from: { provider: "org", model: "a" } }); return "refused" in r ? r.refused : r.model.id; };
    expect([f("c"), f("b")]).toEqual(["org", "b"]);
  });
  it("never to a coding agent, to the model that failed, to one that is not there, or to the account that has no credit", () => {
    const own = "anthropic::claude-opus-5-6";
    expect([at("codex", own), at(own, own), at("gone", own), at("claude-sonnet-5-6", own, { trouble: "spent" }), at("claude-sonnet-5-6", own, { trouble: "busy" })]).toEqual(["agent", "same", "missing", "service", "claude-sonnet-5-6"]);
  });
  it("does not guess between two services with a model of that name", () => {
    const models = [M("a", "one"), M("same", "two"), M("same", "three")];
    expect(backupFor({ choice: "same", models, from: { provider: "one", model: "a" } })).toEqual({ refused: "missing" });
    expect(backupFor({ choice: "same", models: [...models, M("same", "one")], from: { provider: "one", model: "a" } })).toMatchObject({ model: { provider: "one" } });
  });
  it("sends nothing out when a private chat's model fails, and keeps why", async () => {
    const p = new StandIn({ qwen4: () => FAILS.offline(), "gpt-6": () => says() });
    const { run } = await runTurn(p, { text: "My diary", options: o({ provider: "ollama", model: "qwen4", fallbackModel: BACKUP }) });
    expect(run.status).toBe("error");
    expect(new Set(p.calls)).toEqual(new Set(["qwen4"]));
    expect(run.attempts?.at(-1)).toMatchObject({ trouble: "down", notUsed: { model: "GPT-6", why: "private" } });
  });
  it("sends nothing out when the host cannot say which models there are", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS.cap(), "gpt-6": () => says() });
    p.models = undefined;
    const { run } = await runTurn(p, { text: "Hi", options: o({ fallbackModel: BACKUP }) });
    expect(run.status).toBe("error");
    expect(p.calls).toEqual(["claude-opus-5-6"]);
  });
  it("without a backup never asks another model", async () => {
    for (const f of Object.values(FAILS)) {
      forgetTroubles();
      const p = new StandIn({ "claude-opus-5-6": () => f(), "gpt-6": () => says(), "claude-sonnet-5-6": () => says(), qwen4: () => says() });
      const { run } = await runTurn(p, { text: "Hi", options: o() });
      expect(run.status).toBe("error");
      expect(new Set(p.calls)).toEqual(new Set(["claude-opus-5-6"]));
    }
  });
});

describe("what it costs", () => {
  it("counts reading the whole chat again, with nothing in the new model's cache", () => {
    // 100,000 tokens: $4 a million written to Claude's cache at 1.25 times, against a twentieth of $4 from the cache it has.
    expect(moveCost({ tokens: 100_000, to: MODELS[0], from: "claude-opus-5-6" })).toEqual({ usd: expect.closeTo(0.5), kept: expect.closeTo(0.02) });
    expect(moveCost({ tokens: 100_000, to: MODELS[3] })?.usd).toBeCloseTo(0.2);
    expect(moveCost({ tokens: 100_000, to: MODELS[6] })?.usd).toBe(0);
    expect(moveCost({ tokens: 100_000, to: M("mystery", "openai") })).toBeUndefined();
  });
  it("says it in the thread, and keeps it with the run", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS.overloaded(), "gpt-6": () => says() });
    const { run } = await runTurn(p, { text: "word ".repeat(80_000), options: o({ fallbackModel: BACKUP, autoCompact: false }) });
    const { tokens, usd } = run.attempts!.at(-1)!.reread!;
    expect(tokens).toBeGreaterThan(80_000);
    expect(usd).toBeCloseTo((tokens * 2) / 1e6);
    expect(notices(run)[0]).toContain(`It reads the chat from the start, about $${usd!.toFixed(2)}.`);
  });
  it("counts nothing for calls that were refused, so an outage does not use up the spending limit", async () => {
    const p = new StandIn({ "claude-opus-5-6": (n) => (n === 1 ? [tool("t", "files__read__v1", { path: "a" }), done("tool_use", 1000, 10)] : n < 12 ? FAILS.overloaded() : says()) }, { actions: [action("files.read.v1")] });
    const { run } = await runTurn(p, { text: "Hi", options: o({ costBudgetUsd: 0.5 }) });
    expect(run.status).toBe("done");
    expect(p.calls).toHaveLength(12);
    expect(run.cost!.usd).toBeCloseTo((1100 * 4 + 20 * 20) / 1e6);
  });
  it("still counts one that fell silent: it may have been answered", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => Object.assign(new Error("The model stream timed out"), { code: "model_idle_timeout" }) });
    const { run } = await runTurn(p, { text: "Hi", options: o() });
    expect(run.cost!.usd).toBeGreaterThan(0);
  });
  it("holds the backup to the run's spending limit, and asks before it goes over", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => FAILS.overloaded(), "gpt-6": () => says() });
    const asked: number[] = [];
    p.budgetAnswer = async () => { asked.push(1); return "stop"; };
    const { run } = await runTurn(p, { text: "word ".repeat(20_000), options: o({ fallbackModel: BACKUP, costBudgetUsd: 0.6, modelPrices: { "claude-opus-5-6": { input: 1, output: 1, cachedInput: 0.1 }, "gpt-6": { input: 20, output: 80, cachedInput: 2 } } }) });
    expect(run).toMatchObject({ status: "stopped", reason: "cost_budget" });
    expect(asked).toHaveLength(1);
    expect(p.calls).toEqual(["claude-opus-5-6"]);
  });
  it("summarises a chat that is too long for the backup before it goes there", async () => {
    const p = new StandIn({ "claude-opus-5-6": (n) => (n < 9 ? says(`Answer ${n}. ${"word ".repeat(1_500)}`) : FAILS.overloaded()), gpt: () => says("Short.") });
    p.models = [MODELS[0], M("gpt", "openai", { contextWindow: 12_000 })];
    let id: string | undefined;
    for (let i = 0; i < 8; i++) id = (await runTurn(p, { conversationId: id, text: `Question ${i}`, options: o() })).conversation.id;
    const { run, conversation } = await runTurn(p, { conversationId: id, text: "And now?", options: o({ fallbackModel: "openai::gpt" }) });
    expect(run.status).toBe("done");
    expect(run.steps.find((s) => s.action === "compact")?.status).toBe("ok");
    expect(JSON.stringify(p.requests.at(-1)!.messages).length / 4).toBeLessThan(12_000);
    expect(conversation.context?.window).toBe(12_000);
  });
});

describe("while it waits", () => {
  it("keeps on the run what it waits for and until when, and takes it off once there is an answer", async () => {
    const p = new StandIn({ "claude-opus-5-6": () => [{ type: "waiting", reason: "rate_limit", waitMs: 6_000, attempt: 2 }, ...says()] });
    const seen: (Run["modelWait"])[] = [], emit = p.emit.bind(p);
    p.emit = (e) => { if (e.type === "run") seen.push(e.run.modelWait && { ...e.run.modelWait }); emit(e); };
    const { run } = await runTurn(p, { text: "Hi", options: o() });
    expect(seen.find(Boolean)).toMatchObject({ model: "claude-opus-5-6", trouble: "limit", tries: 2 });
    expect(seen.find(Boolean)!.until - seen.find(Boolean)!.since).toBe(6_000);
    expect(run).toMatchObject({ status: "done" });
    expect(run.modelWait).toBeUndefined();
  });
  it("moves at once when the person picks a model while the host still waits", async () => {
    const control = new Control();
    const p = new StandIn({ "gpt-6": () => says() });
    const real = p.complete.bind(p);
    p.complete = async function* (req) {
      if (req.model !== "claude-opus-5-6") { yield* real(req); return; }
      p.requests.push(req);
      yield { type: "waiting", reason: "busy", waitMs: 15_000, attempt: 3 };
      await new Promise(() => undefined);
    };
    setTimeout(() => control.useModel({ provider: "openai", model: "gpt-6" }), 4_000);
    const began = Date.now(), { run } = await runTurn(p, { text: "Hi", options: o({ control }) });
    expect(Date.now() - began).toBeLessThan(6_000);
    expect(p.calls).toEqual(["claude-opus-5-6", "gpt-6"]);
    expect(run).toMatchObject({ status: "done", attempts: [{ trouble: "busy" }, { asked: true }] });
  });
  it("goes on with the model the person picks, at once, and says so", async () => {
    const control = new Control();
    const p = new StandIn({ "claude-opus-5-6": (n) => (n === 1 ? [tool("t", "files__read__v1", { path: "a" }), done("tool_use")] : FAILS.overloaded()), "gpt-6": () => says() }, { actions: [action("files.read.v1")] });
    setTimeout(() => control.useModel({ provider: "openai", model: "gpt-6" }), 20_000);
    const { run } = await runTurn(p, { text: "Hi", options: o({ control }) });
    expect(run.status).toBe("done");
    expect(p.calls.at(-1)).toBe("gpt-6");
    expect(run.attempts?.at(-1)).toMatchObject({ model: "gpt-6", asked: true });
    expect(notices(run)).toEqual(["GPT-6 goes on from here, as you chose."]);
    expect(run.steps.filter((s) => s.kind === "tool")).toHaveLength(1);
  });
  it("keeps trying for a run nobody sits by, though it has done nothing yet", async () => {
    const p = new StandIn({ "claude-opus-5-6": (n) => (n < 7 ? FAILS.overloaded() : says()) });
    expect((await runTurn(p, { text: "Report", options: o({ triggerSource: "schedule:1" }) })).run.status).toBe("done");
    forgetTroubles();
    const q = new StandIn({ "claude-opus-5-6": () => FAILS.overloaded() });
    expect((await runTurn(q, { text: "Report", options: o() })).run.status).toBe("error");
    expect(q.calls).toHaveLength(3);
  });
});

describe("what to offer", () => {
  const ids = (x: Partial<Parameters<typeof otherModels>[0]> = {}) => otherModels({ models: MODELS, from: { provider: "anthropic", model: "claude-opus-5-6" }, ...x }).map((m) => m.id);
  it("the same service first, then the person's own computer, then the others; the newest of a line, nothing that cannot do it", () => {
    expect(ids({ tokens: 50_000 })).toEqual(["claude-sonnet-5-6", "qwen4", "gpt-6"]);
  });
  it("not the same service when the trouble is the account's", () => expect(ids({ trouble: "spent", tokens: 50_000 })).toEqual(["qwen4", "gpt-6"]));
  it("the backup the person chose before all others", () => expect(ids({ first: BACKUP })[0]).toBe("gpt-6"));
});
