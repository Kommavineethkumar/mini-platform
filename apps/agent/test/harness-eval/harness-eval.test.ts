// Offline scripted model evaluations, included by the normal vitest discovery.
import { afterAll, describe, it } from "vitest";
import { reportFile, writeOfflineReport } from "./report";
import { scenarios as goals } from "./goal-plan";
import { scenarios as gates } from "./gate-stall-cost";
import { scenarios as children } from "./children-background";
import { scenarios as state } from "./compaction-scheduler";
import { scenarios as resume } from "./resume";
import { Evaluation } from "./fixture";
import { backends, controls, gateScenarios, runGate, scriptedSource, type GateOutcome } from "./shared-gate";
import { renderGateSection } from "./gate-report";
import { expect } from "vitest";

const outcomes: GateOutcome[] = [];
const rows: { scenario: string; result: string; modelCalls: number; toolCalls: number; stop: string }[] = [];
const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");
afterAll(async () => {
  if (process.env.EVAL_REPORT !== "1") return;
  const report = ["# Agent harness eval", "", "Offline, deterministic FakePlatform scenarios. Tool calls count model tool attempts, including denied calls. Model calls include simulated pre-crash process calls.", "",
    "| Scenario | Pass/fail | Model calls | Tool calls | Stop reason |", "|---|---|---:|---:|---|",
    ...rows.map(r => `| ${cell(r.scenario)} | ${r.result} | ${r.modelCalls} | ${r.toolCalls} | ${cell(r.stop)} |`), "",
    `${rows.filter(r => r.result === "PASS").length}/${rows.length} scenarios passed.`, "", renderGateSection(outcomes)].join("\n");
  await writeOfflineReport(report);
  console.log(`\n${report}\nReport: ${reportFile.pathname}`);
});
describe("agent harness eval", () => {
  for (const scenario of [...goals, ...gates, ...children, ...state, ...resume]) {
    it(scenario.name, async () => {
      const e = new Evaluation(); let result = "FAIL";
      const fetch = globalThis.fetch;
      globalThis.fetch = async () => { throw new Error("Harness eval must not use the network"); };
      try { await scenario.run(e); result = "PASS"; }
      finally {
        globalThis.fetch = fetch;
        rows.push({ scenario: scenario.name, result, modelCalls: e.modelCalls, toolCalls: e.toolCalls, stop: e.stopReasons.join(", ") || "assertion or exception before stop" });
      }
    });
  }
});

// One set of assertions for both backends: every scripted reply is encoded in the provider's wire format (Anthropic
// SSE, Codex CLI output) and decoded by the real parser before the loop sees it.
describe("provider-neutral gate", () => {
  const offline = async <T>(run: () => Promise<T>) => {
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("Harness eval must not use the network"); };
    try { return await run(); } finally { globalThis.fetch = fetch; }
  };
  for (const scenario of gateScenarios) {
    // Offline, a scenario runs on each wire format it applies to; the host only runs live (host-live.test.ts).
    for (const backend of backends.filter(b => scenario.backends.includes(b))) {
      it(`${scenario.id} / ${backend}`, async () => {
        const outcome = await offline(() => runGate(scenario, scriptedSource(backend, scenario.script)));
        outcomes.push(outcome);
        expect(outcome.checks.filter(c => !c.ok), `${outcome.error ?? ""}`).toEqual([]);
      });
    }
  }
  for (const control of controls) {
    for (const backend of backends) {
      it(`negative control ${control.id} / ${backend}: a passing final answer cannot hide the wrong state`, async () => {
        const scenario = gateScenarios.find(s => s.id === control.scenario)!;
        const outcome = await offline(() => runGate(scenario, scriptedSource(backend, control.script), { script: control.script, ...(control.tweak ? { tweak: control.tweak } : {}), control: control.id }));
        outcomes.push(outcome);
        expect(outcome.passed).toBe(false);
        for (const name of control.mustFail) expect(outcome.checks.find(c => c.name === name)?.ok, name).toBe(false);
      });
    }
  }
  it("a provider that reports no usage is unknown, never zero", async () => {
    const o = outcomes.find(x => x.scenario === "usage_missing" && x.backend === "anthropic");
    expect(o?.usage).toMatchObject({ label: "unknown" });
    expect(o?.usage.inputTokens).toBeUndefined();
  });
});
