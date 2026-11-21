// Offline: the host backend's gating, target selection, wire handling and report, with an injected fetch.
import { describe, expect, it } from "vitest";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import { ALL_CONFIGURED, HostCallError, hostBackend, hostEvalConfig, hostReport, parseTargetKey, selectTargets, tallyUsage,
  type HarnessTarget } from "./host-backend";

const full = { HARNESS_EVAL_BACKEND: "host", HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_HOST_URL: "http://127.0.0.1:7410/", HARNESS_EVAL_HOST_TOKEN: "tok", HARNESS_EVAL_MODELS: "a/m1, b/m2" };
const target = (key: string, kind: string): HarnessTarget => {
  const [provider, model] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
  return { key, provider, model, kind };
};
const req: CompleteRequest = { provider: "a", model: "m1", system: "s", messages: [{ role: "user", content: "hi" }] } as CompleteRequest;
type Done = Extract<ModelChunk, { type: "done" }>;

function stubFetch(handler: (path: string, body: unknown) => Response) {
  const calls: { path: string; body: unknown; auth: string | null }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const body = JSON.parse(String(init?.body ?? "null"));
    calls.push({ path, body, auth: new Headers(init?.headers).get("authorization") });
    return handler(path, body);
  }) as typeof globalThis.fetch;
  return { f, calls };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

describe("hostEvalConfig", () => {
  it("stays off until every gate is set", () => {
    expect(hostEvalConfig({})).toEqual({ skip: "HARNESS_EVAL_BACKEND is not host" });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_LIVE: undefined })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_LIVE") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_HOST_TOKEN: "" })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_HOST_TOKEN") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: undefined })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_MODELS") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: " , " })).toMatchObject({ skip: expect.stringContaining("no model") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_TOKEN_BUDGET: "0" })).toMatchObject({ skip: expect.stringContaining("positive integer") });
  });

  it("parses the target list, budget and steps", () => {
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_TOKEN_BUDGET: "5000", HARNESS_EVAL_MAX_STEPS: "3" })).toEqual({
      config: { url: "http://127.0.0.1:7410", token: "tok", models: ["a/m1", "b/m2"], tokenBudget: 5000, maxSteps: 3 } });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: ALL_CONFIGURED })).toMatchObject({ config: { models: ALL_CONFIGURED, tokenBudget: undefined } });
  });
});

describe("selectTargets", () => {
  const listed = [target("a/m1", "anthropic"), target("ol/llama3:8b", "ollama"), target("acp_1/x", "local_agent"), target("gw/org/m", "openai_compatible")];

  it("runs only free local models when all are requested", () => {
    const out = selectTargets(listed, { models: ALL_CONFIGURED, tokenBudget: 1000 });
    expect(out.map((t) => [t.key, t.skip ?? "run"])).toEqual([
      ["a/m1", expect.stringContaining("name it in HARNESS_EVAL_MODELS")],
      ["ol/llama3:8b", "run"],
      ["acp_1/x", expect.stringContaining("no HTTP completion")],
      ["gw/org/m", expect.stringContaining("name it in HARNESS_EVAL_MODELS")],
    ]);
  });

  it("needs a budget for named paid models and reports unknown keys", () => {
    expect(selectTargets(listed, { models: ["a/m1"], tokenBudget: undefined })[0]!.skip).toContain("HARNESS_EVAL_TOKEN_BUDGET");
    const out = selectTargets(listed, { models: ["a/m1", "a/m1", "gw/org/m", "nope/x", "bare"], tokenBudget: 1000 });
    expect(out.map((t) => [t.key, t.skip ?? "run"])).toEqual([
      ["a/m1", "run"], ["gw/org/m", "run"], ["nope/x", "not configured on this host"], ["bare", "not a provider/model key"]]);
  });

  it("splits keys at the first slash, like the Agent", () => {
    expect(parseTargetKey("gw/org/m")).toEqual({ provider: "gw", model: "org/m" });
    expect(parseTargetKey("bare")).toBeUndefined();
  });
});

describe("hostBackend", () => {
  it("lists targets through model/models with the app token", async () => {
    const { f, calls } = stubFetch(() => json({ models: [{ provider: "a", kind: "anthropic", id: "m1", contextWindow: 200000 }, { provider: "acp_1", kind: "local_agent", id: "x" }] }));
    const targets = await hostBackend({ url: "http://h", token: "tok", fetch: f }).listTargets();
    expect(calls).toEqual([{ path: "/api/v1/cap/model/models", body: {}, auth: "Bearer tok" }]);
    expect(targets).toEqual([
      { key: "a/m1", provider: "a", model: "m1", kind: "anthropic", contextWindow: 200000 },
      { key: "acp_1/x", provider: "acp_1", model: "x", kind: "local_agent" }]);
  });

  it("streams model/complete for the chosen target and parses SSE", async () => {
    const sse = 'data: {"type":"text","text":"he"}\n\ndata: {"type":"text","text":"llo"}\n\ndata: {"type":"done","stopReason":"end_turn"}\n\n';
    const { f, calls } = stubFetch(() => new Response(sse, { headers: { "content-type": "text/event-stream" } }));
    const chunks: ModelChunk[] = [];
    for await (const c of hostBackend({ url: "http://h", token: "t", fetch: f }).complete(target("b/m2", "openai"), req)) chunks.push(c);
    expect(calls[0]).toMatchObject({ path: "/api/v1/cap/model/complete", body: { provider: "b", model: "m2", stream: true, system: "s" } });
    expect(chunks).toEqual([{ type: "text", text: "he" }, { type: "text", text: "llo" }, { type: "done", stopReason: "end_turn" }]);
  });

  it("accepts a collected chunk array and surfaces host error codes", async () => {
    const ok = stubFetch(() => json({ chunks: [{ type: "text", text: "x" }, { type: "done" }] }));
    const chunks: ModelChunk[] = [];
    for await (const c of hostBackend({ url: "http://h", token: "t", fetch: ok.f }).complete(target("a/m1", "anthropic"), req)) chunks.push(c);
    expect(chunks).toEqual([{ type: "text", text: "x" }, { type: "done" }]);

    const bad = stubFetch(() => json({ error: { code: "upstream_error", message: "could not reach" } }, 502));
    const err = await (async () => {
      try { for await (const _ of hostBackend({ url: "http://h", token: "t", fetch: bad.f }).complete(target("a/m1", "anthropic"), req)) void _; }
      catch (e) { return e; }
    })();
    expect(err).toBeInstanceOf(HostCallError);
    expect(err).toMatchObject({ status: 502, code: "upstream_error" });
  });
});

describe("usage and report", () => {
  it("labels usage reported only when every call reported it, never 0 for missing", () => {
    const d = (usage?: Done["usage"]): Done => ({ type: "done", ...(usage ? { usage } : {}) });
    expect(tallyUsage([d({ inputTokens: 10, outputTokens: 2 }), d({ inputTokens: 5, outputTokens: 1 })])).toEqual(
      { label: "reported", inputTokens: 15, outputTokens: 3, reportedCalls: 2, calls: 2 });
    expect(tallyUsage([d({ inputTokens: 10, outputTokens: 2 }), d()])).toEqual({ label: "unknown", reportedCalls: 1, calls: 2 });
    expect(tallyUsage([d({ inputTokens: 10, outputTokens: 2 })], 2)).toEqual({ label: "unknown", reportedCalls: 1, calls: 2 });
    expect(tallyUsage([])).toEqual({ label: "unknown", reportedCalls: 0, calls: 0 });
  });

  it("renders one row per model and scenario", () => {
    const report = hostReport([
      { key: "a/m1", kind: "anthropic", scenario: "reply", result: "PASS", outcome: "done / end_turn", toolCallsAttempted: 0, toolCallsCompleted: 0, latencyMs: 12,
        usage: { label: "reported", inputTokens: 9, outputTokens: 1, reportedCalls: 1, calls: 1 }, commit: "abc" },
      { key: "x/y", kind: "local_agent", scenario: "—", result: "SKIP", outcome: "a|b", toolCallsAttempted: 0, toolCallsCompleted: 0, commit: "abc" },
    ], "http://h");
    expect(report).toContain("| a/m1 | anthropic | reply | PASS | done / end_turn | 0/0 | 12 | reported: 9 in / 1 out | abc |");
    expect(report).toContain("| x/y | local_agent | — | SKIP | a\\|b | 0/0 | — | — | abc |");
  });
});
