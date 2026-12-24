// The shared gate scenarios (shared-gate.ts) against the model providers configured in a running Mini host (backend
// "host"), judged by the same checks as every other backend. Off unless the live rule holds (HARNESS_EVAL_LIVE=1,
// HARNESS_EVAL_BACKEND=host, HARNESS_EVAL_BUDGET_TOKENS) and HARNESS_EVAL_HOST_URL/_TOKEN and HARNESS_EVAL_MODELS are
// set; see README "Host providers". With the gate closed this file makes no host or network call.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { renderHostSection, type HostTargetReport } from "./gate-report";
import { hostBackend, hostEvalConfig, hostSource, selectTargets, type HarnessTarget } from "./host-backend";
import { appendLiveReport } from "./report";
import { NOT_REPLAYABLE, replayedControls as controls, gateScenarios, hostReplayFixture, replayable, runGate, scenarioById, type Limits } from "./shared-gate";

const gate = hostEvalConfig();
if (process.env.HARNESS_EVAL_LIVE === "1" && process.env.HARNESS_EVAL_BACKEND === "host" && "skip" in gate) console.warn(`Host harness eval skipped: ${gate.skip}`);

/** Per scenario; the run's budget (HARNESS_EVAL_BUDGET_TOKENS) caps it further. */
const SCENARIO_TOKENS = 60_000;
const scenarios = gateScenarios.filter(s => s.backends.includes("host"));
const offlineOnly = scenarios.filter(s => !s.live).map(s => ({ scenario: s.id, reason: "offline only: this fault cannot be produced on demand through the host" }));

function commit(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim();
    return dirty ? `${sha} (+ uncommitted changes)` : sha;
  } catch {
    return "unknown";
  }
}

describe.skipIf("skip" in gate)("host harness gate", () => {
  it("runs the shared scenarios on the host's configured models", async () => {
    if (!("config" in gate)) return;
    const { config } = gate;
    const backend = hostBackend({ url: config.url, token: config.token });
    const replay = config.replay;
    if (replay) await writeFile(replay.fixture, JSON.stringify(hostReplayFixture()));
    const failures: string[] = [];
    const reports: HostTargetReport[] = [];
    let spent = 0;

    let listed: HarnessTarget[] = [];
    try {
      listed = await backend.listTargets();
    } catch (error) {
      // An opted-in run against a host that cannot list its models is a failure; one unreachable provider is a skip.
      failures.push(`host unreachable: ${error instanceof Error ? error.message : String(error)}`);
    }

    for (const target of selectTargets(listed, config)) {
      const report: HostTargetReport = { key: target.key, kind: target.kind, outcomes: [], skipped: [], spentTokens: 0, ...(target.skip ? { skip: target.skip } : {}) };
      reports.push(report);
      if (target.skip) continue;
      const run = async (...[scenario, source, options]: Parameters<typeof runGate>) => {
        const remaining = config.budgetTokens - spent;
        if (remaining <= 0) return `token budget ${config.budgetTokens} exhausted`;
        const limits: Limits = { maxSteps: config.maxSteps, tokenBudget: Math.min(remaining, SCENARIO_TOKENS), maxTokens: 2048 };
        const outcome = await runGate(scenario, source, { ...options, live: !options?.control, limits, model: target.model, tokenBudget: limits.tokenBudget });
        spent += outcome.tokens;
        report.spentTokens += outcome.tokens;
        report.outcomes.push(outcome);
        return outcome;
      };

      for (const scenario of scenarios.filter(s => s.live)) {
        if (replay && !replayable(scenario)) { report.skipped.push({ scenario: scenario.id, reason: NOT_REPLAYABLE }); continue; }
        const source = hostSource(backend, target);
        const outcome = await run(scenario, source);
        if (typeof outcome === "string") { report.skipped.push({ scenario: scenario.id, reason: outcome }); continue; }
        const down = source.unreachable();
        if (down) {
          // The provider is not there; its remaining scenarios would only repeat the same failure.
          report.outcomes = [];
          report.skip = down;
          break;
        }
        if (!outcome.passed) failures.push(`${target.key} ${scenario.id}: ${outcome.checks.filter(c => !c.ok).map(c => c.name).join(", ")}${outcome.error ? ` (${outcome.error})` : ""}`);
      }
      if (report.skip) continue;
      report.skipped.push(...offlineOnly);

      // Controls need a model that lies on cue: only the scripted replay model, which serves each one under its id.
      if (replay && target.provider === replay.provider) {
        for (const control of controls) {
          const outcome = await run(scenarioById(control.scenario), hostSource(backend, target, control.id), { control: control.id, ...(control.tweak ? { tweak: control.tweak } : {}) });
          if (typeof outcome === "string") { failures.push(`${target.key} control ${control.id}: ${outcome}`); continue; }
          const holes = control.mustFail.filter(name => outcome.checks.find(c => c.name === name)?.ok !== false);
          if (outcome.passed || holes.length) failures.push(`${target.key} control ${control.id}: accepted or missed ${holes.join(", ") || "(gate passed)"}`);
        }
      }
    }

    const markdown = renderHostSection({ host: config.url, commit: commit(), budgetTokens: config.budgetTokens, spentTokens: spent }, reports);
    if (process.env.EVAL_REPORT === "1") await appendLiveReport(markdown);
    console.log(markdown);
    expect(failures).toEqual([]);
  }, 1_800_000);
});
