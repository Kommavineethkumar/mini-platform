// A sub-agent's report starts with how the child really ended, so a failure never reads like a finished job.
import { describe, expect, it } from "vitest";
import { RunGuard } from "../src/core/guard";
import type { TurnResult } from "../src/core/loop";
import { MAX_REPORT_CHARS, runChildTurn, type ChildRunHost, type SubAgentSpec } from "../src/core/subagents";
import type { Run } from "../src/core/types";
import { FakePlatform, opts } from "./fake";

const spec: SubAgentSpec = { virtual: "delegate", action: "agent.delegate.v1", title: "t", text: "do it", stepInput: {}, mode: "ask", maxSteps: 5, model: {}, research: false, tokenBudget: 0, tag: "subagent_report", intro: "i", failure: "f" };

async function child(run: Partial<Run>, reportText: string, hook?: { decision: "deny"; reason?: string }) {
  const result = { run: { id: "r1", steps: [], status: "done", ...run } as Run, text: reportText } as TurnResult;
  const host: ChildRunHost = {
    platform: new FakePlatform(),
    runTurn: async () => result,
    options: opts(hook ? { hooks: { onEvent: async () => hook } } : {}),
    parentRunId: "p1",
    guard: new RunGuard("ask"),
  };
  return (await runChildTurn(host, spec, "s1")).text;
}

describe("sub-agent report status", () => {
  it("says a normal finish plainly and keeps the report", async () => {
    const t = await child({ status: "done", reason: "end_turn" }, "All done.");
    expect(t.split("\n")[0]).toMatch(/^Status: finished/i);
    expect(t).toContain("All done.");
  });
  it("says a failure and its reason first", async () => {
    const t = await child({ status: "error", reason: "error", error: "model exploded" }, "Partial work.");
    expect(t.split("\n")[0]).toMatch(/failed.*model exploded/i);
  });
  it("says a limit stop first", async () => {
    const t = await child({ status: "stopped", reason: "max_steps" }, "Half way.");
    expect(t.split("\n")[0]).toMatch(/stopped early.*max_steps/i);
  });
  it("says finished for a done run whatever word its stop carries", async () => {
    const t = await child({ status: "done", reason: "quiet_check" }, "Nothing to report.");
    expect(t.split("\n")[0]).toBe("Status: finished.");
  });
  it("names the changes a finished child did not make", async () => {
    const t = await child({ status: "done", reason: "end_turn", unresolved: ["Send mail (denied)"] }, "I sent it.");
    expect(t.split("\n")[0]).toBe("Status: finished. These actions did not happen: Send mail (denied).");
  });
  it("says a person stop first", async () => {
    const t = await child({ status: "stopped", reason: "stopped" }, "");
    expect(t.split("\n")[0]).toMatch(/stopped early/i);
  });
  it("says a hook-blocked report first", async () => {
    const t = await child({ status: "done", reason: "end_turn" }, "secret", { decision: "deny", reason: "no" });
    expect(t.split("\n")[0]).toMatch(/blocked/i);
    expect(t).not.toContain("secret");
  });
  it("survives the cut at MAX_REPORT_CHARS", async () => {
    const t = await child({ status: "error", error: "boom" }, "x".repeat(MAX_REPORT_CHARS * 2));
    expect(t.slice(0, MAX_REPORT_CHARS)).toMatch(/^Status: failed/);
  });
});
