// Proves the live suite cannot reach the network or the codex CLI unless it is fully approved: opt-in, an explicit
// backend, a budget and credentials. Each case runs the real live.test.ts in a child vitest whose fetch and codex
// spawn are replaced by fake-anthropic.cjs, which records every attempt in a marker file.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { appendLiveReport, writeOfflineReport } from "./report";
import { anthropicReplayScript, gateScenarios, replayable } from "./shared-gate";

const exec = promisify(execFile);
const appDir = fileURLToPath(new URL("../../", import.meta.url));
const vitest = fileURLToPath(new URL("../../node_modules/vitest/vitest.mjs", import.meta.url));
const preload = fileURLToPath(new URL("./fake-anthropic.cjs", import.meta.url));

const liveIds = gateScenarios.filter(replayable).map(sc => sc.id);
interface Run { stdout: { numTotalTests: number; numPendingTests: number; numPassedTests: number; numFailedTests: number }; marker: string | undefined; report: string | undefined }

async function runLive(env: Record<string, string | undefined>, withScript = false, file = "test/harness-eval/live.test.ts"): Promise<Run> {
  const dir = await mkdtemp(join(tmpdir(), "mini-live-gating-"));
  const marker = join(dir, "calls");
  const report = join(dir, "harness.md");
  const scriptFile = join(dir, "script.json");
  try {
    if (withScript) await writeFile(scriptFile, JSON.stringify(anthropicReplayScript(gateScenarios.filter(replayable))));
    const childEnv = {
      ...process.env,
      HARNESS_EVAL_LIVE: undefined, HARNESS_EVAL_BACKEND: undefined, HARNESS_EVAL_BUDGET_TOKENS: undefined, ANTHROPIC_API_KEY: undefined,
      HARNESS_EVAL_MODEL: undefined, HARNESS_EVAL_CODEX_MODEL: undefined, HARNESS_EVAL_CODEX_EFFORT: undefined,
      HARNESS_FETCH_MARKER: marker, HARNESS_FAKE_MODE: "deny", HARNESS_FAKE_SCRIPT: withScript ? scriptFile : undefined,
      HARNESS_EVAL_REPORT_PATH: report, EVAL_REPORT: "1",
      NODE_OPTIONS: `--require=${JSON.stringify(preload)}`,
      ...env,
    };
    const { stdout } = await exec(process.execPath, [vitest, "run", file, "--reporter=json"], { cwd: appDir, env: childEnv, timeout: 60_000 }).catch(e => ({ stdout: String((e as { stdout?: string }).stdout ?? "") }));
    return {
      stdout: JSON.parse(stdout.slice(stdout.indexOf("{"))),
      marker: await readFile(marker, "utf8").catch(() => undefined),
      report: await readFile(report, "utf8").catch(() => undefined),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const approved = { HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_BACKEND: "anthropic", HARNESS_EVAL_BUDGET_TOKENS: "10000", ANTHROPIC_API_KEY: "fake-key", HARNESS_FAKE_MODE: "scripted" };

describe("live eval opt-in", () => {
  it("skips without live opt-in and never calls fetch or spawns codex", async () => {
    const r = await runLive({ ANTHROPIC_API_KEY: "fake-key", HARNESS_EVAL_BACKEND: "codex", HARNESS_EVAL_BUDGET_TOKENS: "10000" });
    expect(r.stdout).toMatchObject({ numPassedTests: 0, numFailedTests: 0 });
    expect(r.stdout.numPendingTests).toBeGreaterThan(0);
    expect(r.marker).toBeUndefined();
    expect(r.report).toBeUndefined();
  }, 90_000);

  it("keeps the task score with a real model off in the same way", async () => {
    const r = await runLive({ ANTHROPIC_API_KEY: "fake-key", HARNESS_EVAL_BACKEND: "anthropic", HARNESS_EVAL_BUDGET_TOKENS: "10000" }, false, "test/harness-eval/tasks/live.test.ts");
    expect(r.stdout).toMatchObject({ numPassedTests: 0, numFailedTests: 0 });
    expect(r.stdout.numPendingTests).toBeGreaterThan(0);
    expect(r.marker).toBeUndefined();
  }, 90_000);

  it("skips when no backend is approved, even with an API key present", async () => {
    const r = await runLive({ HARNESS_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "fake-key", HARNESS_EVAL_BUDGET_TOKENS: "10000" });
    expect(r.stdout).toMatchObject({ numPassedTests: 0, numFailedTests: 0 });
    expect(r.marker).toBeUndefined();
    expect(r.report).toBeUndefined();
  }, 90_000);

  it.each(["anthropic", "codex"])("skips without a budget (%s) and makes no call", async backend => {
    const r = await runLive({ HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_BACKEND: backend, ANTHROPIC_API_KEY: "fake-key" });
    expect(r.stdout).toMatchObject({ numPassedTests: 0, numFailedTests: 0 });
    expect(r.marker).toBeUndefined();
  }, 90_000);

  it("rejects an invalid budget", async () => {
    const r = await runLive({ ...approved, HARNESS_EVAL_BUDGET_TOKENS: "0" });
    expect(r.stdout).toMatchObject({ numPassedTests: 0, numFailedTests: 0 });
    expect(r.marker).toBeUndefined();
  }, 90_000);

  it("runs every live shared scenario against a scripted streaming endpoint and records model, effort, commit and skips", async () => {
    const r = await runLive(approved, true);
    expect(r.stdout).toMatchObject({ numTotalTests: liveIds.length, numPassedTests: liveIds.length, numFailedTests: 0 });
    expect(r.marker?.trim().split("\n").every(line => line === "fetch")).toBe(true);
    expect(r.report).toContain("## Live model evaluations");
    expect(r.report).toMatch(/Backend: anthropic\nModel: claude-sonnet-5-5\nEffort: .+\nCommit: [0-9a-f]{12}/);
    expect(r.report).toContain("Token budget: 10,000");
    for (const id of liveIds) expect(r.report).toMatch(new RegExp(`\\| ${id} \\| anthropic \\| PASS \\|`));
    expect(r.report).toMatch(/\| interrupted_stream \| anthropic \| SKIPPED \| offline only/);
    expect(r.report).toMatch(/Skipped: .*interrupted_stream/);
    for (const s of gateScenarios.filter(sc => sc.live && !replayable(sc))) expect(r.report).toMatch(new RegExp(`\\| ${s.id} \\| anthropic \\| SKIPPED \\| live model only`));
  }, 90_000);

  it("skips remaining scenarios once the budget is exhausted", async () => {
    const r = await runLive({ ...approved, HARNESS_EVAL_BUDGET_TOKENS: "10" }, true);
    expect(r.stdout.numPendingTests).toBeGreaterThan(0);
    expect(r.report).toMatch(/\| \w+ \| anthropic \| SKIPPED \| token budget 10 exhausted/);
  }, 90_000);

  // Each case drops exactly one gate from an otherwise complete set; port 9 would refuse, but nothing may dial it. A case starts a test run
  // of its own, so each has the time that the other cases here have.
  const full = { HARNESS_EVAL_BACKEND: "host", HARNESS_EVAL_LIVE: "1", HARNESS_EVAL_BUDGET_TOKENS: "10000", HARNESS_EVAL_HOST_URL: "http://127.0.0.1:9", HARNESS_EVAL_HOST_TOKEN: "app-token", HARNESS_EVAL_MODELS: "mock/model-1" };
  it.each<[string, Record<string, string | undefined>]>([
    ["no gate at all", { HARNESS_EVAL_BACKEND: undefined, HARNESS_EVAL_LIVE: undefined, HARNESS_EVAL_HOST_URL: undefined, HARNESS_EVAL_HOST_TOKEN: undefined, HARNESS_EVAL_MODELS: undefined }],
    ["no backend", { ...full, HARNESS_EVAL_BACKEND: undefined }],
    ["another backend", { ...full, HARNESS_EVAL_BACKEND: "anthropic" }],
    ["live runs off", { ...full, HARNESS_EVAL_LIVE: undefined }],
    ["no budget", { ...full, HARNESS_EVAL_BUDGET_TOKENS: undefined }],
    ["a budget that is no number", { ...full, HARNESS_EVAL_BUDGET_TOKENS: "lots" }],
    ["no host token", { ...full, HARNESS_EVAL_HOST_TOKEN: undefined }],
    ["no models", { ...full, HARNESS_EVAL_MODELS: undefined }],
  ])("keeps the host backend off, with no host or network call, unless every gate is set: %s", async (_, env) => {
    const r = await runLive({ ...env, EVAL_REPORT: undefined }, false, "test/harness-eval/host-live.test.ts");
    expect(r.stdout).toMatchObject({ numTotalTests: 1, numPendingTests: 1, numPassedTests: 0, numFailedTests: 0 });
    expect(r.marker).toBeUndefined();
  }, 90_000);

  it("preserves live results when offline and live reports write concurrently", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mini-eval-report-"));
    const file = pathToFileURL(join(dir, "harness.md"));
    try {
      await Promise.all([
        writeOfflineReport("# Agent harness eval\n\noffline results", file),
        appendLiveReport("Model: sample\n\n| scenario | calls |\n|---|---|\n| goal | 1 |", file),
      ]);
      const report = await readFile(file, "utf8");
      expect(report).toContain("offline results");
      expect(report).toContain("## Live model evaluations");
      expect(report).toContain("Model: sample");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
