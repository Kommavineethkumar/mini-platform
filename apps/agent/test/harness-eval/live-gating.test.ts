import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { appendLiveReport, writeOfflineReport } from "./report";

const exec = promisify(execFile);
const appDir = fileURLToPath(new URL("../..", import.meta.url));
const vitest = fileURLToPath(new URL("../../node_modules/vitest/vitest.mjs", import.meta.url));
const preload = fileURLToPath(new URL("fake-anthropic.cjs", import.meta.url));

async function runLive(env: Record<string, string | undefined>, marker: string) {
  const childEnv = { ...process.env, HARNESS_EVAL_BACKEND: undefined, ...env, HARNESS_FETCH_MARKER: marker, NODE_OPTIONS: `--require=${JSON.stringify(preload)}` };
  const { stdout } = await exec(process.execPath, [vitest, "run", "test/harness-eval/live.test.ts", "--reporter=json"], { cwd: appDir, env: childEnv, timeout: 30_000 });
  return JSON.parse(stdout) as { numTotalTests: number; numPendingTests: number; numPassedTests: number; numFailedTests: number };
}

describe("live eval opt-in", () => {
  it("skips without live opt-in and never calls fetch or spawns Codex", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mini-live-gating-"));
    try {
      for (const [index, env] of [
        { HARNESS_EVAL_LIVE: undefined, ANTHROPIC_API_KEY: undefined },
        { HARNESS_EVAL_LIVE: undefined, HARNESS_EVAL_BACKEND: "codex", ANTHROPIC_API_KEY: undefined },
        { HARNESS_EVAL_LIVE: undefined, ANTHROPIC_API_KEY: "fake-key" },
      ].entries()) {
        const marker = join(dir, `calls-${index}`);
        const result = await runLive({ ...env, EVAL_REPORT: undefined, HARNESS_FAKE_MODE: "deny" }, marker);
        expect(result).toMatchObject({ numTotalTests: 4, numPendingTests: 4, numPassedTests: 0, numFailedTests: 0 });
        await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("runs both real agent scenarios against a scripted streaming endpoint", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mini-live-script-"));
    const marker = join(dir, "calls");
    const report = join(dir, "harness.md");
    try {
      await writeFile(report, "# Agent harness eval\n\nExisting offline results\n");
      const result = await runLive({ HARNESS_EVAL_LIVE: "1", ANTHROPIC_API_KEY: "fake-key", HARNESS_EVAL_MODEL: "fake-model", HARNESS_EVAL_REPORT_PATH: report, EVAL_REPORT: "1", HARNESS_FAKE_MODE: "scripted" }, marker);
      expect(result).toMatchObject({ numTotalTests: 4, numPendingTests: 2, numPassedTests: 2, numFailedTests: 0 });
      expect((await readFile(marker, "utf8")).trim().split("\n").length).toBeGreaterThanOrEqual(4);
      const contents = await readFile(report, "utf8");
      expect(contents).toContain("Existing offline results");
      expect(contents).toContain("Model: fake-model");
      expect(contents).toMatch(/goal \/ read release \| PASS \| [1-9]/);
      expect(contents).toMatch(/hooks \/ denied write \| PASS \| [1-9]/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("preserves live results when offline and live reports write concurrently", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mini-eval-report-"));
    const file = pathToFileURL(join(dir, "harness.md"));
    try {
      await Promise.all([
        writeOfflineReport("# Agent harness eval\n\nOffline results", file),
        appendLiveReport("Model: sample\n\n| scenario | calls | tokens | outcome |\n| goal | 3 | 123 | complete |", file),
      ]);
      const report = await readFile(file, "utf8");
      expect(report).toContain("Offline results");
      expect(report).toContain("## Live model evaluations");
      expect(report).toContain("| goal | 3 | 123 | complete |");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
