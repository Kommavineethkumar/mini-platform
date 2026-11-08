// MEM1 · the agent memory eval. Offline, deterministic, part of the normal test run (so CI runs it with no network).
// `baseline.json` holds the floors (metrics that must not drop) and ceilings (counts that must stay at or under), set from the
// first measured run. A change that lowers a floor needs a reason in the commit; a change that raises what is measured should
// raise the floor with it. Run alone with a printed table: `pnpm --filter @mini-app/agent eval`.
import { describe, expect, it } from "vitest";
import baseline from "./baseline.json";
import { formatReport, runEval, type EvalReport } from "./run";

let report: EvalReport;

describe("agent memory eval (MEM1)", () => {
  it("runs the fixtures with no network", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("the memory eval must not use the network");
    }) as never;
    try {
      report = await runEval();
    } finally {
      globalThis.fetch = realFetch;
    }
    if (process.env.EVAL_REPORT) console.log(`\n${formatReport(report, baseline)}\n`);
    expect(Object.keys(report.metrics).length).toBeGreaterThan(15);
  });

  it("meets every floor", () => {
    for (const [k, floor] of Object.entries(baseline.floors)) {
      expect(report.metrics[k], `${k} (floor ${floor})\n${formatReport(report, baseline)}`).toBeGreaterThanOrEqual(floor);
    }
  });

  it("stays at or under every ceiling (leaks, residue and poison are counted, and the count is zero)", () => {
    for (const [k, ceil] of Object.entries(baseline.ceilings)) {
      expect(report.metrics[k], `${k} (ceiling ${ceil})\n${formatReport(report, baseline)}`).toBeLessThanOrEqual(ceil);
    }
  });

  it("beats the wave 6 keyword memory on recall by a clear margin", () => {
    expect(report.metrics["recall.p1"]).toBeGreaterThan(report.legacy["recall.p1"] + 0.2);
    expect(report.metrics["recall.injectedPrecision"]).toBeGreaterThan(report.legacy["recall.injectedPrecision"] + 0.3);
    expect(report.metrics["recall.abstain"]).toBeGreaterThan(report.legacy["recall.abstain"]);
  });

  it("measures everything the baseline names, and the baseline names everything measured", () => {
    const named = new Set([...Object.keys(baseline.floors), ...Object.keys(baseline.ceilings)]);
    expect([...named].filter((k) => !(k in report.metrics))).toEqual([]);
    expect(Object.keys(report.metrics).filter((k) => !named.has(k))).toEqual([]);
  });
});
