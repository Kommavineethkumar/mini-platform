// Offline: the host backend's gating, target selection, wire handling, gate source and report, with injected doubles.
import { describe, expect, it } from "vitest";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import { renderHostSection } from "./gate-report";
import { ALL_CONFIGURED, HostCallError, hostBackend, hostEvalConfig, hostSource, parseTargetKey, selectTargets,
  type HarnessBackend, type HarnessTarget } from "./host-backend";
import { controls, runGate, scenarioById, type Script } from "./shared-gate";

const full = { HARNESS_EVAL_BACKEND: "host", HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_BUDGET_TOKENS: "5000", HARNESS_EVAL_HOST_URL: "http://127.0.0.1:7410/", HARNESS_EVAL_HOST_TOKEN: "tok", HARNESS_EVAL_MODELS: "a/m1, b/m2" };
const target = (key: string, kind: string): HarnessTarget => {
  const [provider, model] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
  return { key, provider, model, kind };
};
const req: CompleteRequest = { provider: "a", model: "m1", system: "s", messages: [{ role: "user", content: "hi" }] } as CompleteRequest;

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
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_BUDGET_TOKENS: undefined })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_BUDGET_TOKENS") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_BUDGET_TOKENS: "0" })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_BUDGET_TOKENS") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_HOST_TOKEN: "" })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_HOST_TOKEN") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: undefined })).toMatchObject({ skip: expect.stringContaining("HARNESS_EVAL_MODELS") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: " , " })).toMatchObject({ skip: expect.stringContaining("no model") });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_REPLAY_PROVIDER: "mock" })).toMatchObject({ skip: expect.stringContaining("go together") });
  });

  it("parses the target list, budget and steps", () => {
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MAX_STEPS: "3" })).toEqual({
      config: { url: "http://127.0.0.1:7410", token: "tok", models: ["a/m1", "b/m2"], budgetTokens: 5000, maxSteps: 3 } });
    expect(hostEvalConfig({ ...full, HARNESS_EVAL_MODELS: ALL_CONFIGURED, HARNESS_EVAL_REPLAY_PROVIDER: "mock", HARNESS_EVAL_REPLAY_FIXTURE: "/tmp/f.json" }))
      .toMatchObject({ config: { models: ALL_CONFIGURED, maxSteps: 8, replay: { provider: "mock", fixture: "/tmp/f.json" } } });
  });
});

describe("selectTargets", () => {
  const listed = [target("a/m1", "anthropic"), target("ol/llama3:8b", "ollama"), target("acp_1/x", "local_agent"), target("gw/org/m", "openai_compatible")];

  it("runs only free local models when all are requested", () => {
    const out = selectTargets(listed, { models: ALL_CONFIGURED });
    expect(out.map((t) => [t.key, t.skip ?? "run"])).toEqual([
      ["a/m1", expect.stringContaining("name it in HARNESS_EVAL_MODELS")],
      ["ol/llama3:8b", "run"],
      ["acp_1/x", expect.stringContaining("no HTTP completion")],
      ["gw/org/m", expect.stringContaining("name it in HARNESS_EVAL_MODELS")],
    ]);
  });

  it("runs named paid models and reports unknown keys and local agents", () => {
    expect(selectTargets(listed, { models: ["acp_1/x"] })[0]!.skip).toContain("local_agent");
    const out = selectTargets(listed, { models: ["a/m1", "a/m1", "gw/org/m", "nope/x", "bare"] });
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

// A backend double that plays a gate script as host chunks, as `model/complete` streams them.
function scriptedHost(script: Script, opts: { zeroUsage?: boolean; fail?: Error } = {}): HarnessBackend & { models: string[] } {
  const models: string[] = [];
  let n = 0;
  return {
    id: "host", models,
    async listTargets() { return []; },
    async *complete(target, req) {
      models.push(target.model);
      if (opts.fail) throw opts.fail;
      const reply = script(req, n++);
      if (reply.text) yield { type: "text", text: reply.text };
      for (const [i, t] of (reply.tools ?? []).entries()) yield { type: "tool_use", id: `t${n}_${i}`, name: t.name, input: t.input };
      const usage = opts.zeroUsage || reply.usage === null ? { inputTokens: 0, outputTokens: 0 } : { inputTokens: 40, outputTokens: 6 };
      yield { type: "done", stopReason: reply.tools?.length ? "tool_use" : "end_turn", usage };
    },
  };
}
const goal = scenarioById("goal_completion");
const mock = target("mock/harness-1", "openai_compatible");

describe("host gate source", () => {
  it("runs a shared scenario through the host and labels reported usage", async () => {
    const o = await runGate(goal, hostSource(scriptedHost(goal.script), mock), { model: "harness-1" });
    expect(o.checks.filter(c => !c.ok)).toEqual([]);
    expect(o.usage).toMatchObject({ label: "reported", calls: { withUsage: 4, total: 4 }, inputTokens: 160, outputTokens: 24 });
  });

  it("treats the host's 0/0 usage as missing: unknown, never 0", async () => {
    const o = await runGate(goal, hostSource(scriptedHost(goal.script, { zeroUsage: true }), mock));
    expect(o.passed).toBe(true);
    expect(o.usage).toMatchObject({ label: "unknown", calls: { withUsage: 0, total: 4 } });
    expect(o.usage.inputTokens).toBeUndefined();
  });

  it("fails a negative control and serves it under the control's model name", async () => {
    const control = controls.find(c => c.id === "goal_claimed_not_recorded")!;
    const host = scriptedHost(control.script);
    const o = await runGate(scenarioById(control.scenario), hostSource(host, mock, control.id), { control: control.id });
    expect(o.passed).toBe(false);
    for (const name of control.mustFail) expect(o.checks.find(c => c.name === name)?.ok, name).toBe(false);
    expect(new Set(host.models)).toEqual(new Set([control.id]));
  });

  it("tells an unreachable provider apart from a failing one", async () => {
    const down = hostSource(scriptedHost(goal.script, { fail: new HostCallError(502, "upstream_error", "could not reach 127.0.0.1:1") }), mock);
    await runGate(goal, down);
    expect(down.unreachable()).toContain("could not reach");
    const broken = hostSource(scriptedHost(goal.script, { fail: new HostCallError(400, "invalid_input", "bad request") }), mock);
    await runGate(goal, broken);
    expect(broken.unreachable()).toBeUndefined();
  });
});

describe("host report", () => {
  it("renders a row per target, SKIP rows with reasons, and the gate matrix of each target that ran", async () => {
    const o = await runGate(goal, hostSource(scriptedHost(goal.script), mock), { model: "harness-1" });
    const report = renderHostSection({ host: "http://h", commit: "abc", budgetTokens: 5000, spentTokens: o.tokens }, [
      { key: "mock/harness-1", kind: "openai_compatible", outcomes: [o], skipped: [{ scenario: "interrupted_stream", reason: "offline only" }], spentTokens: o.tokens },
      { key: "acp_1/x", kind: "local_agent", skip: "local_agent provider: no HTTP completion path", outcomes: [], skipped: [], spentTokens: 0 },
    ]);
    expect(report).toContain("| mock/harness-1 | openai_compatible | PASS | 1/1 scenarios passed, 1 skipped |");
    expect(report).toContain("| acp_1/x | local_agent | SKIP | local_agent provider: no HTTP completion path |");
    expect(report).toMatch(/\| goal_completion \| host \| PASS \|.*\| reported: 160 in \/ 24 out \|/);
    expect(report).toContain("| interrupted_stream | host | SKIPPED | offline only |");
  });
});
