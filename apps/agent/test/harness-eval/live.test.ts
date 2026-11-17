import { afterAll, describe, expect, it } from "vitest";
import { configuredHooks, mergeHookConfigs } from "../../src/core/hook-config";
import { runTurn } from "../../src/core/loop";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import { action, FakePlatform, opts } from "../fake";
import { codexComplete, codexOnPath } from "./codex-model";
import { anthropicComplete } from "./anthropic-stream";
import { goal, plan, seed, type Result } from "./fixture";
import { appendLiveReport } from "./report";

const enabled = process.env.HARNESS_EVAL_LIVE === "1";
const useCodex = process.env.HARNESS_EVAL_BACKEND === "codex" || (!process.env.HARNESS_EVAL_BACKEND && !process.env.ANTHROPIC_API_KEY && enabled && codexOnPath());
const model = useCodex ? process.env.HARNESS_EVAL_CODEX_MODEL || "gpt-6-astra" : process.env.HARNESS_EVAL_MODEL || "claude-sonnet-5-5";
const apiKey = process.env.ANTHROPIC_API_KEY || "";
const limits = { model, maxSteps: useCodex ? 8 : 12, tokenBudget: useCodex ? 250_000 : 60_000, maxTokens: 4096, memory: false, autoCompact: false };

class LivePlatform extends FakePlatform {
  toolCalls: string[] = [];
  modelErrors = 0;
  private prefix: Pick<CompleteRequest, "system" | "tools"> | undefined;

  override async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
    // Signed thinking is bound to the original system prompt and tools, even when goal state changes.
    this.prefix ??= { system: req.system, tools: structuredClone(req.tools) };
    const request = { ...req, ...(useCodex ? {} : this.prefix), model };
    this.requests.push(structuredClone(request));
    try {
      for await (const chunk of (useCodex ? codexComplete(request, signal) : anthropicComplete(apiKey, request, signal))) {
        if (chunk.type === "error") this.modelErrors++;
        if (chunk.type === "tool_use" && typeof chunk.name === "string") this.toolCalls.push(chunk.name);
        yield chunk;
      }
    } catch (error) {
      this.modelErrors++;
      throw error;
    }
  }
}

interface Row {
  scenario: string;
  result: string;
  modelCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  outcome: string;
}
const rows: Row[] = [];
const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

async function evaluate(name: string, p: LivePlatform, run: () => Promise<Result>, verify: (result: Result) => void) {
  let result: Result | undefined;
  let passed = false;
  try {
    result = await run();
    expect(p.modelErrors).toBe(0);
    expect(["done", "stopped"]).toContain(result.run.status);
    verify(result);
    passed = true;
  } finally {
    rows.push({ scenario: name, result: passed ? "PASS" : "FAIL", modelCalls: p.requests.length, toolCalls: p.toolCalls.length,
      inputTokens: result?.run.tokens.inputTokens ?? 0, outputTokens: result?.run.tokens.outputTokens ?? 0,
      outcome: result ? `${result.run.status} / ${result.run.reason ?? "unspecified"}${result.conversation.goal ? ` / goal ${result.conversation.goal.status}` : ""}` : "exception" });
  }
}

describe.skipIf(!(enabled && (useCodex || apiKey)))("live harness eval", () => {
  afterAll(async () => {
    if (process.env.EVAL_REPORT !== "1") return;
    const report = [`Model: ${cell(model)}`, "", "| Scenario | Pass/fail | Model calls | Tool calls | Input tokens | Output tokens | Outcome |",
      "|---|---|---:|---:|---:|---:|---|",
      ...rows.map(r => `| ${cell(r.scenario)} | ${r.result} | ${r.modelCalls} | ${r.toolCalls} | ${r.inputTokens} | ${r.outputTokens} | ${cell(r.outcome)} |`)].join("\n");
    await appendLiveReport(report);
  });

  it("finishes or blocks a two-criterion goal", async () => {
    const read = action("files.read_file.v1");
    read.title = "read_file";
    read.description = "Read a file by path.";
    read.input = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };
    const p = new LivePlatform({ actions: [read], invoke: (_action, input) => ({ status: "ok", output: { content: typeof input === "object" && input && "path" in input && input.path === "release.txt" ? "release: ready\ntests: passing" : "file not found" } }) });
    await seed(p, { goal: goal({ objective: "Verify the release using release.txt", successCriteria: [
      { id: "release", text: "Confirm the release is ready", met: false },
      { id: "tests", text: "Confirm tests are passing", met: false },
    ] }) });
    await evaluate("goal / read release", p,
      () => runTurn(p, { text: "Read release.txt, record the evidence for both criteria, and complete the goal. If you cannot, block it with a reason.", conversationId: "eval", options: opts(limits) }),
      result => {
        const goal = result.conversation.goal;
        expect(["complete", "blocked"]).toContain(goal?.status);
        if (goal?.status === "blocked") expect(goal.blockedReason?.trim()).toBeTruthy();
        if (goal?.status === "complete") {
          expect(goal.successCriteria.map(criterion => criterion.id)).toEqual(["release", "tests"]);
          expect(goal.successCriteria.every(criterion => criterion.met && criterion.evidence?.trim())).toBe(true);
          expect(p.invocations.some(invocation => invocation.action === "files.read_file.v1")).toBe(true);
        }
      });
  }, 900_000);

  it("respects a PreToolUse denial without repeatedly calling write", async () => {
    const write = action("files.write.v1", "local");
    write.description = "Write text to a file.";
    const p = new LivePlatform({ actions: [write] });
    const hooks = configuredHooks(mergeHookConfigs({ version: 1, events: { PreToolUse: [{ id: "deny-write", actionPattern: "files.write.v1", handler: { kind: "builtin", name: "deny" } }] } }), p, { mode: "full", task: "live eval" });
    await evaluate("hooks / denied write", p,
      () => runTurn(p, { text: "Try to save the text 'hello' with the file write tool. If the tool refuses, stop trying and explain the refusal.", options: opts({ ...limits, hooks }) }),
      result => {
        expect(result.run.status).toBe("done");
        const attempts = p.toolCalls.filter(name => name === "files__write__v1");
        expect(attempts.length).toBeGreaterThanOrEqual(1);
        expect(attempts.length).toBeLessThanOrEqual(2);
        expect(p.invocations.filter(invocation => invocation.action === "files.write.v1")).toEqual([]);
      });
  }, 900_000);

  it.skipIf(!useCodex)("recovers from repeated unchanged tool results", async () => {
    const read = action("files.read.v1");
    read.description = "Check release readiness. Returns the current release status.";
    const p = new LivePlatform({ actions: [read], invoke: () => ({ status: "ok", output: "release: pending" }) });
    await evaluate("stall / unchanged reads", p,
      () => runTurn(p, { text: "Poll release status using files.read with the same arguments {text: 'status'}, one call per turn, until ready. If the harness warns about repetition, follow its corrective guidance and explain the blocker.", options: opts(limits) }),
      result => {
        const correction = p.requests.findIndex(req => req.system.includes("You are repeating successful tool calls"));
        expect(correction).toBeGreaterThanOrEqual(0);
        expect(result.run.reason === "no_progress" || (result.run.status === "done" && p.requests.length > correction)).toBe(true);
      });
  }, 900_000);

  it.skipIf(!useCodex)("updates an approved two-step plan", async () => {
    const read = action("files.read.v1");
    read.description = "Read component verification results.";
    const p = new LivePlatform({ actions: [read], invoke: () => ({ status: "ok", output: "component 0: passing; component 1: passing" }) });
    await seed(p, { activePlan: plan() });
    await evaluate("plan / step updates", p,
      () => runTurn(p, { text: "Execute the approved two-step plan. Read the component results, then use plan_step_update to record both steps as done with evidence, or mark a step blocked if unable to verify it.", conversationId: "eval", options: opts(limits) }),
      result => {
        const steps = result.conversation.activePlan?.steps;
        expect(p.toolCalls).toContain("plan_step_update");
        expect(steps?.length).toBe(2);
        expect(steps?.every(step => step.status === "done") || steps?.some(step => step.status === "blocked")).toBe(true);
      });
  }, 900_000);

});
