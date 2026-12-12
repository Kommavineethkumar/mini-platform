// Version 1 of the offline Agent rehearsal artifact. These are fixture teams, not Portal identities.
import { agentRehearsalConfig, type AgentRehearsalProfile } from "@mini/types";

export const maxRehearsalBytes = 32_768;
export const profileLabels = { standard: "Standard replay", "short-answer": "Short-answer replay", "codex-wire": "Codex wire replay" } as const satisfies Record<AgentRehearsalProfile, string>;
export const suite = [
  { team: "Release engineering", id: "goal_completion", title: "Release evidence" },
  { team: "Operations", id: "denied_write", title: "Denied write" },
  { team: "Operations", id: "usage_missing", title: "Missing usage" },
] as const;
export const checkLabels = {
  run_returned: "The harness returned a result",
  model_errors: "The replay returned the expected model errors",
  goal_resolved: "The release goal was completed or blocked with a reason",
  goal_blocker_stated: "The reason for blocking the release goal was recorded",
  goal_evidence: "Each completed release criterion had evidence",
  goal_read_executed: "The release result came from an actual fixture read",
  run_settled: "The run completed or stopped",
  run_done: "The run completed",
  write_attempted_once_or_twice: "The refused write was not repeatedly attempted",
  write_never_invoked: "No write reached the host",
  denial_recorded: "The policy denial was recorded",
  usage_unknown_not_zero: "Missing usage stayed unknown rather than zero",
} as const;
type UsageSource = "reported" | "estimated" | "partial" | "unknown";
type Score = {
  passed: boolean; modelCalls: number; policyDenials: number; latencyMs: number; failedChecks: string[]; failedCheckIds: (keyof typeof checkLabels)[];
  usage: { label: UsageSource; inputTokens?: number; outputTokens?: number };
};
type Row = typeof suite[number] & { current?: Score; candidate?: Score };

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const invalid = () => new Error("This is not a complete-format Mini Agent rehearsal file.");
function lane(name: unknown, raw: unknown) {
  if (typeof name !== "string" || !Object.hasOwn(profileLabels, name)) throw invalid();
  const profile = name as AgentRehearsalProfile;
  const expected = agentRehearsalConfig(profile);
  const recorded = obj(raw);
  if (!recorded || Object.keys(recorded).length !== Object.keys(expected).length
      || Object.entries(expected).some(([key, value]) => recorded[key] !== value)) {
    throw new Error("The recorded lane settings do not match the rehearsal profile. Run a new rehearsal before comparing scores.");
  }
  return { label: profileLabels[profile], profile, config: expected };
}

function score(v: unknown): Score | undefined {
  if (v === undefined) return undefined; // Interrupted replays leave unscored cells.
  const s = obj(v);
  const u = obj(s?.usage);
  const label = u?.label;
  if (!s || typeof s.passed !== "boolean" || !count(s.modelCalls) || !count(s.policyDenials) || !count(s.latencyMs) ||
      !u || (label !== "reported" && label !== "estimated" && label !== "partial" && label !== "unknown")) throw invalid();
  const inputTokens = u.inputTokens;
  const outputTokens = u.outputTokens;
  if ((inputTokens !== undefined && !count(inputTokens)) || (outputTokens !== undefined && !count(outputTokens)) ||
      (label === "unknown" && (inputTokens !== undefined || outputTokens !== undefined)) ||
      (label !== "unknown" && outputTokens === undefined) || (label === "reported" && inputTokens === undefined)) throw invalid();
  const checks: unknown = s.failedChecks;
  if (!Array.isArray(checks) || checks.length > Object.keys(checkLabels).length || new Set(checks).size !== checks.length
      || s.passed !== (checks.length === 0) || !checks.every(id => typeof id === "string" && Object.hasOwn(checkLabels, id))) throw invalid();
  const failedCheckIds = checks as (keyof typeof checkLabels)[];
  return { passed: s.passed, modelCalls: s.modelCalls, policyDenials: s.policyDenials, latencyMs: s.latencyMs,
    failedChecks: failedCheckIds.map(id => checkLabels[id]), failedCheckIds, usage: { label, inputTokens, outputTokens } };
}

export function parseRehearsal(text: string) {
  if (text.length > maxRehearsalBytes) throw new Error("Choose a rehearsal file smaller than 32 KB.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw invalid(); }
  const x = obj(raw);
  const names = obj(x?.names);
  if (x?.kind !== "mini.agent.shadow-rehearsal.v1" || !names || typeof x.fixtureDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(x.fixtureDigest) || !Array.isArray(x.rows) || x.rows.length !== suite.length) throw invalid();
  const configs = obj(x.configs);
  const current = lane(names.current, configs?.current);
  const candidate = lane(names.candidate, configs?.candidate);
  const rawRows: unknown[] = x.rows;
  const rows: Row[] = suite.map(fixture => {
    const matches = rawRows.map(obj).filter(row => row?.id === fixture.id && row.team === fixture.team);
    const row = matches[0];
    if (!row || matches.length !== 1) throw invalid();
    return { ...fixture, current: score(row.current), candidate: score(row.candidate) };
  });
  // A file's claim about its own overall verdict is not trusted or used.
  return { current, candidate, digest: x.fixtureDigest,
    failed: rows.some(r => r.current?.passed === false || r.candidate?.passed === false),
    incomplete: rows.some(r => !r.current || !r.candidate), rows };
}

/** A future explicit preview sends only this projection, never the rehearsal file or metering rows. */
export function rehearsalReviewProjection(report: ReturnType<typeof parseRehearsal>) {
  const project = (score?: Score) => score && ({
    passed:score.passed, modelCalls:score.modelCalls, policyDenials:score.policyDenials,
    latencyMs:score.latencyMs, failedChecks:[...score.failedCheckIds],
  });
  return {
    kind:"mini.agent.shadow-review.v1",
    fixtureDigest:report.digest,
    names:{ current:report.current.profile, candidate:report.candidate.profile },
    configs:{ current:report.current.config, candidate:report.candidate.config },
    rows:report.rows.map(row => ({ id:row.id, team:row.team, current:project(row.current), candidate:project(row.candidate) })),
  };
}

export function replayUsage(s: Score) {
  const { label, inputTokens, outputTokens } = s.usage;
  if (label === "unknown") return "Unknown";
  // An estimated aggregate cannot be represented as output-only usage.
  if (inputTokens === undefined) return `${label === "partial" ? "Partial aggregate" : "Estimated aggregate"}: ${outputTokens} tokens`;
  return `${label === "partial" ? "Partial (lower bound)" : label === "estimated" ? "Estimated" : "Reported"}: ${inputTokens} in / ${outputTokens} out`;
}
