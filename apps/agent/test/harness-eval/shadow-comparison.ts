// Paired rehearsal, intentionally limited to reviewed synthetic fixtures and the offline wire adapters.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { agentRehearsalConfig, agentRehearsalProfiles, type AgentRehearsalProfile } from "@mini/types";
import { usageCell } from "./gate-report";
import { runGate, scenarioById, scriptedSource, type GateOutcome } from "./shared-gate";

const cases = [
  { team: "Release engineering", id: "goal_completion" },
  { team: "Operations", id: "denied_write" },
  { team: "Operations", id: "usage_missing" },
] as const;

export type Profile = AgentRehearsalProfile;
export function shadowProfile(name: string): Profile {
  if (Object.hasOwn(agentRehearsalProfiles, name)) return name as Profile;
  throw new Error("Choose a synthetic profile: standard, short-answer or codex-wire");
}

type Score = Pick<GateOutcome, "passed" | "latencyMs" | "modelCalls" | "policyDenials" | "usage"> & { failedChecks: string[] };
type Row = typeof cases[number] & { current?: Score; candidate?: Score };
type Lane = "current" | "candidate";

export async function compareShadow(current: Profile, candidate: Profile, signal?: AbortSignal) {
  const names = { current: shadowProfile(current), candidate: shadowProfile(candidate) };
  const configs = {
    current: agentRehearsalConfig(names.current),
    candidate: agentRehearsalConfig(names.candidate),
  };
  const digest = createHash("sha256");
  for (const file of ["shadow-comparison.ts", "shared-gate.ts", "fixture.ts", "anthropic-stream.ts", "codex-model.ts"]) {
    digest.update(JSON.stringify([file, await readFile(new URL(file, import.meta.url), "utf8")]));
  }
  const contract = "sdk/types/agent-rehearsal.ts";
  digest.update(JSON.stringify([contract, await readFile(new URL(`../../../../${contract}`, import.meta.url), "utf8")]));
  const fixtureDigest = digest.digest("hex");
  const rows: Row[] = cases.map(fixture => ({ ...fixture }));
  for (const row of rows) {
    const scenario = scenarioById(row.id);
    for (const lane of ["current", "candidate"] as const) {
      if (signal?.aborted) break;
      const { backend, strategy, ...limits } = configs[lane];
      const script = strategy === "unverified-release-answer" && row.id === "goal_completion"
        ? () => ({ text: "The release is ready." }) : scenario.script;
      const score = await runGate(scenario, scriptedSource(backend, script), { limits, signal });
      if (signal?.aborted) break;
      const { passed, latencyMs, modelCalls, policyDenials, usage } = score;
      row[lane] = { passed, latencyMs, modelCalls, policyDenials, usage, failedChecks: score.checks.filter(check => !check.ok).map(check => check.name) };
    }
    if (signal?.aborted) break;
  }
  const status = rows.some(row => !row.current || !row.candidate) ? "cancelled"
    : rows.some(row => !row.current?.passed || !row.candidate?.passed) ? "required checks failed"
    : "required checks passed";
  return { names, configs, fixtureDigest, rows, status };
}

const scoreCell = (s: Score | undefined) => s
  ? [(s.passed ? "PASS" : `FAIL: ${s.failedChecks.join(", ")}`), String(s.policyDenials),
    String(s.modelCalls), String(s.latencyMs), usageCell(s.usage)]
  : ["Not run", "", "", "", ""];

export function renderShadow(result: Awaited<ReturnType<typeof compareShadow>>) {
  const lanes: Lane[] = ["current", "candidate"];
  return [
    "# Paired Agent shadow rehearsal", "",
    "Synthetic fixture only. No real providers, shared records or promotion. Timings are local replay, not provider latency.",
    "", `Fixture SHA-256: ${result.fixtureDigest}`, "",
    ...lanes.map(lane => `- ${lane}: ${result.names[lane]} ${JSON.stringify(result.configs[lane])}`),
    "", `Result: ${result.status}. Inspect each team's required checks; a faster lane cannot mask a failure.`, "",
    "| Team | Case | Lane | Acceptance | Policy denials | Model calls | Local ms | Usage |",
    "|---|---|---|---|---:|---:|---:|---|",
    ...result.rows.flatMap(row => lanes.map(lane => "| " +
      [row.team, row.id, lane, ...scoreCell(row[lane])].join(" | ") + " |")), "",
  ].join("\n");
}
