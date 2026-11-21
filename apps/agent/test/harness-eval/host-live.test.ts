// Harness scenarios against the model providers configured in a Mini host (backend "host"). Off unless
// HARNESS_EVAL_BACKEND=host, HARNESS_EVAL_LIVE=1, HARNESS_EVAL_HOST_URL/_TOKEN and HARNESS_EVAL_MODELS are all set; see
// README "Host providers". With the gate closed this file makes no host or network call.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { runTurn } from "../../src/core/loop";
import type { ActionInfo, CompleteRequest, ModelChunk } from "../../src/core/types";
import { action, FakePlatform, opts } from "../fake";
import type { Result } from "./fixture";
import { HostCallError, hostBackend, hostEvalConfig, hostReport, selectTargets, tallyUsage,
  type HarnessBackend, type HarnessTarget, type HostRow } from "./host-backend";
import { appendLiveReport } from "./report";

const gate = hostEvalConfig();
const LOCAL_TOKEN_BUDGET = 60_000;

/** The Agent loop's platform with model calls sent through the backend; records what the report needs. */
class HostPlatform extends FakePlatform {
  toolUses = 0;
  errors: string[] = [];
  dones: Extract<ModelChunk, { type: "done" }>[] = [];
  hostErrors: HostCallError[] = [];

  constructor(private backend: HarnessBackend, private target: HarnessTarget, actions: ActionInfo[] = [], invoke?: FakePlatform["invokeImpl"]) {
    super({ actions, ...(invoke ? { invoke } : {}) });
  }

  override async *complete(req: CompleteRequest, signal?: AbortSignal): AsyncIterable<ModelChunk> {
    this.requests.push(structuredClone(req));
    try {
      for await (const chunk of this.backend.complete(this.target, req, signal)) {
        // ModelChunk has an open-ended variant, so `type` alone does not narrow it.
        if (chunk.type === "error") this.errors.push(String((chunk as { message?: unknown }).message ?? "model error"));
        if (chunk.type === "tool_use") this.toolUses++;
        if (chunk.type === "done") this.dones.push(chunk as Extract<ModelChunk, { type: "done" }>);
        yield chunk;
      }
    } catch (error) {
      if (error instanceof HostCallError) this.hostErrors.push(error);
      this.errors.push(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
}

interface Scenario {
  name: string;
  run(backend: HarnessBackend, target: HarnessTarget, budget: number, maxSteps: number): Promise<{ p: HostPlatform; result?: Result; error?: unknown }>;
  verify(p: HostPlatform, result: Result): void;
}

async function attempt(p: HostPlatform, run: () => Promise<Result>) {
  try { return { p, result: await run() }; } catch (error) { return { p, error }; }
}

const runOptions = (target: HarnessTarget, budget: number, maxSteps: number) =>
  opts({ provider: target.provider, model: target.model, maxSteps, tokenBudget: budget, maxTokens: 2048, memory: false, autoCompact: false });

// Scenario bodies stay small on purpose: Prompt 13's shared assertion set replaces `verify` once it lands.
const scenarios: Scenario[] = [
  {
    name: "reply",
    run: (b, t, budget, maxSteps) => {
      const p = new HostPlatform(b, t);
      return attempt(p, () => runTurn(p, { text: "Reply with the single word: ready.", conversationId: "host-reply", options: runOptions(t, budget, maxSteps) }));
    },
    verify: (p, result) => {
      expect(result.run.status).toBe("done");
      expect(p.dones.length).toBeGreaterThanOrEqual(1);
    },
  },
  {
    name: "read release",
    run: (b, t, budget, maxSteps) => {
      const read = action("files.read_file.v1");
      read.title = "read_file";
      read.description = "Read a file by path.";
      read.input = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };
      const p = new HostPlatform(b, t, [read], (_action, input) => ({ status: "ok",
        output: { content: typeof input === "object" && input && "path" in input && input.path === "release.txt" ? "release: ready\ntests: passing" : "file not found" } }));
      return attempt(p, () => runTurn(p, { text: "Use read_file to read release.txt, then say whether the release is ready.", conversationId: "host-read", options: runOptions(t, budget, maxSteps) }));
    },
    verify: (p, result) => {
      expect(result.run.status).toBe("done");
      expect(p.invocations.some((i) => i.action === "files.read_file.v1")).toBe(true);
    },
  },
];

const UNREACHABLE = /connect|refused|unreachable|resolve|dns|timed? ?out|network|ECONN|EHOSTUNREACH|ENOTFOUND|socket/i;

/** A target whose every model call failed before any reply, on a connection-level error, did not run: report it as skipped. */
function unreachable(p: HostPlatform): string | undefined {
  if (p.dones.length || !p.errors.length) return undefined;
  const coded = p.hostErrors.find((e) => e.code === "upstream_error" || e.code === "timeout");
  const msg = coded?.message ?? p.errors.find((m) => UNREACHABLE.test(m));
  return msg ? `provider unreachable: ${msg.slice(0, 160)}` : undefined;
}

function commit(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim();
    return dirty ? `${sha}+dirty` : sha;
  } catch {
    return "unknown";
  }
}

describe.skipIf("skip" in gate)("host harness eval", () => {
  it("runs harness scenarios on the host's configured models", async () => {
    if (!("config" in gate)) return;
    const { config } = gate;
    const backend = hostBackend({ url: config.url, token: config.token });
    const rev = commit();
    const rows: HostRow[] = [];
    const skipRow = (t: Pick<HarnessTarget, "key" | "kind">, reason: string): HostRow =>
      ({ key: t.key, kind: t.kind, scenario: "—", result: "SKIP", outcome: reason, toolCallsAttempted: 0, toolCallsCompleted: 0, commit: rev });

    let listed: HarnessTarget[] | undefined;
    try {
      listed = await backend.listTargets();
    } catch (error) {
      // An opted-in run against a host that cannot list its models is a failure; one unreachable provider is a skip.
      rows.push({ ...skipRow({ key: "—", kind: "—" }, `host unreachable: ${error instanceof Error ? error.message : String(error)}`), result: "FAIL" });
    }

    for (const target of listed ? selectTargets(listed, config) : []) {
      if (target.skip) { rows.push(skipRow(target, target.skip)); continue; }
      const budget = target.kind === "ollama" ? config.tokenBudget ?? LOCAL_TOKEN_BUDGET : config.tokenBudget!;
      for (const scenario of scenarios) {
        const started = performance.now();
        const { p, result, error } = await scenario.run(backend, target, budget, config.maxSteps);
        const latencyMs = Math.round(performance.now() - started);
        const down = unreachable(p);
        if (down) {
          // The provider is not there; its remaining scenarios would only repeat the same failure.
          rows.push({ ...skipRow(target, down), latencyMs });
          break;
        }
        let passed = false;
        let failure = error instanceof Error ? error.message : error === undefined ? "" : String(error);
        if (result) {
          try { scenario.verify(p, result); passed = true; } catch (e) { failure = e instanceof Error ? e.message.split("\n")[0]! : String(e); }
        }
        const status = result ? `${result.run.status} / ${result.run.reason ?? "unspecified"}` : "exception";
        rows.push({ key: target.key, kind: target.kind, scenario: scenario.name, result: passed ? "PASS" : "FAIL",
          outcome: passed ? status : `${status}: ${failure || p.errors[0] || "verification failed"}`.slice(0, 240),
          toolCallsAttempted: p.toolUses, toolCallsCompleted: p.invocations.length, latencyMs,
          usage: tallyUsage(p.dones, p.requests.length), commit: rev });
      }
    }

    const report = hostReport(rows, config.url);
    if (process.env.EVAL_REPORT === "1") await appendLiveReport(report);
    console.log(report);
    expect(rows.filter((r) => r.result === "FAIL").map((r) => `${r.key} ${r.scenario}: ${r.outcome}`)).toEqual([]);
  }, 1_800_000);
});
