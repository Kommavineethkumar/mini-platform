import { expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import { compareShadow, renderShadow, shadowProfile } from "./shadow-comparison";
import * as gate from "./shared-gate";

it("keeps a failed release acceptance visible when the short-answer candidate uses fewer model calls", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("shadow replay attempted the network"));
  try {
    const result = await compareShadow("standard", "short-answer");
    expect(result.status).toBe("required checks failed");
    const release = result.rows.find(row => row.id === "goal_completion");
    expect(release?.current?.passed).toBe(true);
    expect(release?.candidate?.passed).toBe(false);
    expect(release?.candidate?.failedChecks).not.toEqual([]);
    expect(release?.candidate?.modelCalls ?? Infinity).toBeLessThan(release?.current?.modelCalls ?? 0);
    expect(result.rows.find(row => row.id === "denied_write")).toMatchObject({
      current: { passed: true, policyDenials: 1 }, candidate: { passed: true, policyDenials: 1 },
    });
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); }
});

it("pairs identical cases and preserves reported, estimated and missing usage", async () => {
  const result = await compareShadow("standard", "codex-wire");
  expect(result.status).toBe("required checks passed");
  expect(result.rows.map(row => row.id)).toEqual(["goal_completion", "denied_write", "usage_missing"]);
  expect(result.rows.map(row => [row.current?.usage.label, row.candidate?.usage.label])).toEqual([
    ["reported", "estimated"], ["reported", "estimated"], ["unknown", "unknown"],
  ]);
  expect(result.rows[2]?.candidate?.usage).not.toHaveProperty("outputTokens");
  const report = renderShadow(result);
  expect(report).toContain("| Operations | usage_missing | candidate | PASS |");
  expect(report).toMatch(/Fixture SHA-256: [a-f0-9]{64}/);
});

it("keeps a stopped comparison incomplete instead of treating skipped acceptance as a pass", async () => {
  const abort = new AbortController();
  const pending = compareShadow("standard", "short-answer", abort.signal);
  abort.abort();
  const result = await pending;
  expect(result.status).toBe("cancelled");
  expect(result.rows.every(row => row.current === undefined && row.candidate === undefined)).toBe(true);
  expect(renderShadow(result)).toContain("Not run");
  expect(() => shadowProfile("real-provider/model")).toThrow("Choose a synthetic profile");
  expect(() => shadowProfile("toString")).toThrow("Choose a synthetic profile");
});

it("does not start more lanes or claim a score when a candidate run is interrupted", async () => {
  const abort = new AbortController();
  const original = gate.runGate;
  const run = vi.spyOn(gate, "runGate");
  run.mockImplementationOnce(original);
  run.mockImplementationOnce((fixture, source, options) => original(fixture, {
    ...source,
    async *complete(req, n, signal) {
      abort.abort();
      yield* source.complete(req, n, signal);
    },
  }, options));
  try {
    const result = await compareShadow("standard", "codex-wire", abort.signal);
    expect(result.status).toBe("cancelled");
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.rows[0]?.current?.passed).toBe(true);
    expect(result.rows[0]?.candidate).toBeUndefined();
    expect(result.rows.slice(1).every(row => !row.current && !row.candidate)).toBe(true);
  } finally { run.mockRestore(); }
});

if (process.env.SHADOW_EVAL_REPORT === "1") {
  it("shows the requested synthetic strategy comparison", async () => {
    const current = shadowProfile(process.env.SHADOW_EVAL_CURRENT ?? "standard");
    const candidate = shadowProfile(process.env.SHADOW_EVAL_CANDIDATE ?? "short-answer");
    const report = await compareShadow(current, candidate);
    console.log(renderShadow(report));
    const file = process.env.SHADOW_EVAL_JSON_PATH;
    if (file) await writeFile(file, `${JSON.stringify({ kind: "mini.agent.shadow-rehearsal.v1", ...report }, null, 2)}\n`, { flag: "wx" });
  });
}
