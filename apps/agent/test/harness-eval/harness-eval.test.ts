// Offline scripted model evaluations, included by the normal vitest discovery.
import { afterAll, describe, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { scenarios as goals } from "./goal-plan";
import { scenarios as gates } from "./gate-stall-cost";
import { scenarios as children } from "./children-background";
import { scenarios as state } from "./compaction-scheduler";
import { scenarios as resume } from "./resume";
import { Evaluation } from "./fixture";

const rows: { scenario: string; result: string; modelCalls: number; toolCalls: number; stop: string }[] = [];
const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");
afterAll(async () => {
  if (process.env.EVAL_REPORT !== "1") return;
  const report = ["# Agent harness eval", "", "Offline, deterministic FakePlatform scenarios. Tool calls count model tool attempts, including denied calls. Model calls include simulated pre-crash process calls.", "",
    "| Scenario | Pass/fail | Model calls | Tool calls | Stop reason |", "|---|---|---:|---:|---|",
    ...rows.map(r => `| ${cell(r.scenario)} | ${r.result} | ${r.modelCalls} | ${r.toolCalls} | ${cell(r.stop)} |`), "",
    `${rows.filter(r => r.result === "PASS").length}/${rows.length} scenarios passed.`, ""].join("\n");
  const dir = new URL("../../../../tmp/agent-evals/", import.meta.url);
  await mkdir(dir, { recursive: true }); await writeFile(new URL("harness.md", dir), report);
  console.log(`\n${report}\nReport: ${new URL("harness.md", dir).pathname}`);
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
