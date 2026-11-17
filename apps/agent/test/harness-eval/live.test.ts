import { afterAll, describe, expect, it } from "vitest";
import { configuredHooks, mergeHookConfigs } from "../../src/core/hook-config";
import { runTurn } from "../../src/core/loop";
import type { CompleteRequest, ModelChunk } from "../../src/core/types";
import { action, FakePlatform, opts } from "../fake";
import { anthropicComplete } from "./anthropic-stream";
import { goal, seed, type Result } from "./fixture";
import { appendLiveReport } from "./report";

const model = process.env.HARNESS_EVAL_MODEL || "claude-sonnet-5-5";
const apiKey = process.env.ANTHROPIC_API_KEY || "";
const limits = { model, maxSteps: 12, tokenBudget: 60_000, maxTokens: 4096, memory: false, autoCompact: false };

class LivePlatform extends FakePlatform {
  toolCalls: string[] = [];
  modelErrors = 0;
  private prefix: Pick<CompleteRequest, "system" | "tools"> | undefined;

  override async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
    // Signed thinking is bound to the original system prompt and tools, even when goal state changes.
    this.prefix ??= { system: req.system, tools: structuredClone(req.tools) };
    const request = { ...req, ...this.prefix, model };
    this.requests.push(structuredClone(request));
    try {
      for await (const chunk of anthropicComplete(apiKey, request, signal)) {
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

describe.skipIf(!(process.env.HARNESS_EVAL_LIVE === "1" && process.env.ANTHROPIC_API_KEY))("live harness eval", () => {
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
  }, 180_000);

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
  }, 180_000);
});
