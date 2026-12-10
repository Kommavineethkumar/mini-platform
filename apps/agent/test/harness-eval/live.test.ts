// Live evals: the shared gate scenarios against ONE explicitly approved backend, under an explicit token budget.
// Nothing here runs unless HARNESS_EVAL_LIVE=1, HARNESS_EVAL_BACKEND (anthropic|codex) and HARNESS_EVAL_BUDGET_TOKENS
// are all set, and the backend's credentials/CLI are present. The assertions are the offline ones (shared-gate.ts).
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { anthropicComplete } from "./anthropic-stream";
import { codexComplete, codexOnPath } from "./codex-model";
import { renderLiveSection, type LiveMeta } from "./gate-report";
import { appendLiveReport } from "./report";
import { NOT_REPLAYABLE, gateScenarios, replayable, runGate, type Backend, type GateOutcome, type GateScenario, type Limits, type Source } from "./shared-gate";

const wanted = process.env.HARNESS_EVAL_LIVE === "1";
const backend: Backend | undefined = process.env.HARNESS_EVAL_BACKEND === "anthropic" || process.env.HARNESS_EVAL_BACKEND === "codex" ? process.env.HARNESS_EVAL_BACKEND : undefined;
const budget = Number(process.env.HARNESS_EVAL_BUDGET_TOKENS);
const budgetOk = Number.isInteger(budget) && budget > 0;
const apiKey = process.env.ANTHROPIC_API_KEY ?? "";

const missing = !wanted ? [] : [
  ...(backend ? [] : ["HARNESS_EVAL_BACKEND=anthropic|codex (a backend must be approved explicitly; none is guessed from the environment)"]),
  ...(budgetOk ? [] : ["HARNESS_EVAL_BUDGET_TOKENS=<positive integer> (live runs need a budget)"]),
  ...(backend === "anthropic" && !apiKey ? ["ANTHROPIC_API_KEY"] : []),
  ...(backend === "codex" && !codexOnPath() ? ["the codex CLI on PATH"] : []),
];
const enabled = wanted && missing.length === 0 && backend !== undefined;
if (wanted && !enabled) console.warn(`Live harness eval skipped, missing: ${missing.join("; ")}`);

const model = backend === "codex" ? process.env.HARNESS_EVAL_CODEX_MODEL || "gpt-6-astra" : process.env.HARNESS_EVAL_MODEL || "claude-sonnet-5-5";
const effort = backend === "codex" ? process.env.HARNESS_EVAL_CODEX_EFFORT || "low" : "not set by the harness (provider default)";
const limits: Limits = { maxSteps: backend === "codex" ? 8 : 12, tokenBudget: backend === "codex" ? 250_000 : 60_000, maxTokens: 4096 };

const source: Source = backend === "codex"
  ? { backend: "codex", complete: (req, _n, signal) => codexComplete(req, signal) }
  : { backend: "anthropic", pinPrefix: true, complete: (req, _n, signal) => anthropicComplete(apiKey, req, signal) };

const commit = enabled ? execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim() : "";
const dirty = enabled ? execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "" : false;
const outcomes: GateOutcome[] = [];
const skipped: { scenario: string; reason: string }[] = [];
const eligible = gateScenarios.filter((s): s is GateScenario => backend !== undefined && s.backends.includes(backend));
for (const s of eligible.filter(s => !s.live)) skipped.push({ scenario: s.id, reason: "offline only: this fault cannot be produced on demand by a real provider" });
// A scripted endpoint stands in for the provider in the gating tests; it can only play replies fixed ahead of time.
const replayed = !!process.env.HARNESS_FAKE_SCRIPT;
const played = gateScenarios.filter(s => replayed ? replayable(s) : s.live);
if (replayed) for (const s of eligible.filter(s => s.live && !replayable(s))) skipped.push({ scenario: s.id, reason: NOT_REPLAYABLE });
let spent = 0;

afterAll(async () => {
  if (!enabled || !backend || process.env.EVAL_REPORT !== "1") return;
  const meta: LiveMeta = { backend, model, effort, commit: dirty ? `${commit} (+ uncommitted changes)` : commit, budgetTokens: budget, spentTokens: spent, skipped };
  await appendLiveReport(renderLiveSection(meta, outcomes));
});

describe.skipIf(!enabled)("live harness gate", () => {
  for (const scenario of played) {
    it(`${scenario.id} / ${backend ?? "unapproved"}`, async ctx => {
      const remaining = budget - spent;
      if (remaining <= 0) {
        skipped.push({ scenario: scenario.id, reason: `token budget ${budget} exhausted` });
        ctx.skip();
      }
      const outcome = await runGate(scenario, source, { live: true, limits, model, tokenBudget: Math.min(remaining, limits.tokenBudget) });
      outcomes.push(outcome);
      spent += outcome.tokens;
      expect(outcome.checks.filter(c => !c.ok), outcome.error ?? "").toEqual([]);
    }, 900_000);
  }
});
