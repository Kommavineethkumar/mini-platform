import { STOPPED_BY_LIMIT_REASONS, THRESHOLDS } from "./run-health";
import type { RuleHit, RunFacts, RunStamp, SignalId } from "./run-health";
import { versionKey } from "./run-health-versions";
import type { RunStatus } from "./types";

export interface RingRow {
  runId: string; subject: string; startedAt: number; status: RunStatus;
  durationMs?: number; costUsd?: number;
  hits: Array<{ id: SignalId; key?: string }>;
  /** Tools (action ids) with at least one error step in this run. */
  errTools?: string[];
  /** `versionKey` of the stamp; absent when no single version ran the run. */
  ver?: string;
}

/** The one place a ring row is built from a stamp. */
export function ringRowOf(stamp: RunStamp): RingRow {
  const row: RingRow = {
    runId: stamp.runId, subject: stamp.subject, startedAt: stamp.startedAt, status: stamp.status,
    hits: stamp.signals.map((h) => (h.key === undefined ? { id: h.id } : { id: h.id, key: h.key })),
  };
  if (stamp.durationMs !== undefined) row.durationMs = stamp.durationMs;
  if (stamp.costUsd !== undefined) row.costUsd = stamp.costUsd;
  const errTools = Object.keys(stamp.errorsByTool);
  if (errTools.length > 0) row.errTools = errTools;
  const ver = versionKey(stamp);
  if (ver !== undefined) row.ver = ver;
  return row;
}

/** Declaration order of `SignalId`; results are emitted in this order so they are deterministic. */
const ORDER: readonly SignalId[] = [
  "run_failed", "stopped_by_limit", "empty_answer", "repeated_tool_error", "retry_storm",
  "high_tool_error_rate", "no_progress_loop", "circuit_opened", "undelivered_handoff",
  "unknown_outcome", "cost_spike", "slow_run", "broken_tool_across_runs",
  "used_fallback_model", "escalated", "guard_tripped", "finished_clean",
];

/** Median of the finite values, or undefined when fewer than `baselineRuns` rows have one. */
function medianOf(values: Array<number | undefined>): number | undefined {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length < THRESHOLDS.baselineRuns) return undefined;
  const mid = nums.length >> 1;
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function spiked(current: number | undefined, baseline: number | undefined, multiple: number, floor: number): boolean {
  return current !== undefined && Number.isFinite(current) && baseline !== undefined && current >= floor && current >= baseline * multiple;
}

function perRunHits(facts: RunFacts, earlier: RingRow[]): RuleHit[] {
  const hits: RuleHit[] = [];
  const bad = (id: SignalId, key?: string) => hits.push(key === undefined ? { id, level: "bad" } : { id, level: "bad", key });
  const T = THRESHOLDS;

  // A quiet check (a bot found nothing to do) finishes on purpose with no answer: not an empty answer.
  if (facts.status === "done" && facts.reason !== "quiet_check" && !facts.hasFinalText && facts.toolSteps === 0 && !facts.hasChangeSet) bad("empty_answer");
  for (const [tool, n] of Object.entries(facts.errorsByTool)) if (n >= T.repeatedToolError) bad("repeated_tool_error", tool);
  if (facts.attempts >= T.retryStorm) bad("retry_storm");
  if (facts.toolSteps >= T.errorRateMinTools && facts.toolErrors / facts.toolSteps >= T.errorRate) hits.push({ id: "high_tool_error_rate", level: "info" });
  if (facts.loopTool !== undefined) bad("no_progress_loop", facts.loopTool);
  // circuit_opened is reserved for stage 3: the circuit is the bot's, not the run's, so reading it at settle blames
  // whichever run settled after it opened; it comes back with an observer at the point the circuit opens.
  if (facts.handoffFailed) bad("undelivered_handoff");

  // The multiple is compared with ordinary floating-point arithmetic, so a value exactly on the boundary may fall either side.
  if (spiked(facts.costUsd, medianOf(earlier.map((r) => r.costUsd)), T.costMultiple, T.costFloorUsd)) hits.push({ id: "cost_spike", level: "info" });
  if (spiked(facts.durationMs, medianOf(earlier.map((r) => r.durationMs)), T.slowMultiple, T.slowFloorMs)) hits.push({ id: "slow_run", level: "info" });
  // Context for the owner, never a fault: info level, so they neither block finished_clean nor feed Issues.
  if (facts.fallbackUsed) hits.push({ id: "used_fallback_model", level: "info" });
  if (facts.escalated) hits.push({ id: "escalated", level: "info" });
  if (facts.guardTripped) hits.push({ id: "guard_tripped", level: "info" });

  // `earlier` is oldest first; the window is the newest (brokenToolWindow - 1) earlier rows plus the current run.
  const recent = earlier.slice(-(T.brokenToolWindow - 1));
  for (const tool of Object.keys(facts.errorsByTool)) {
    if ((facts.errorsByTool[tool] ?? 0) < 1) continue;
    const before = recent.filter((r) => r.errTools?.includes(tool) === true).length;
    if (before + 1 >= T.brokenToolRuns) bad("broken_tool_across_runs", tool);
  }
  return hits;
}

/** Stop reasons that mean the run went round without getting anywhere (loop.ts `no_progress`, goal.ts `stalled`). */
const NO_PROGRESS_REASONS: readonly string[] = ["no_progress", "stalled"];

/**
 * A stopped run. A loop stop is a no-progress loop; a limit stop also runs the per-run rules (never the empty answer,
 * which is a done-run rule, nor a clean finish). Anything else gives no signal: a person's stop, a goal paused,
 * completed or blocked, and an unclassified reason. A `refusal` stop is left to the judged signals of a later stage.
 */
function stoppedHits(facts: RunFacts, earlier: RingRow[]): RuleHit[] {
  const reason = facts.reason;
  if (reason !== undefined && NO_PROGRESS_REASONS.includes(reason)) {
    return [facts.loopTool === undefined ? { id: "no_progress_loop", level: "bad" } : { id: "no_progress_loop", level: "bad", key: facts.loopTool }];
  }
  if (reason !== undefined && STOPPED_BY_LIMIT_REASONS.includes(reason)) {
    return [{ id: "stopped_by_limit", level: "bad" }, ...perRunHits(facts, earlier)];
  }
  return [];
}

export function evaluateRules(facts: RunFacts, earlier: RingRow[]): RuleHit[] {
  const { status } = facts;
  if (status === "waiting" || status === "interrupted") return [];
  if (status === "running") return [{ id: "unknown_outcome", level: "info" }];

  const hits: RuleHit[] = [];
  if (status === "stopped") hits.push(...stoppedHits(facts, earlier));
  else {
    if (status === "error") hits.push({ id: "run_failed", level: "bad", key: facts.errorClass ?? "unknown" });
    hits.push(...perRunHits(facts, earlier));
    if (status === "done" && !hits.some((h) => h.level === "bad")) hits.push({ id: "finished_clean", level: null });
  }

  const seen = new Set<string>();
  return hits
    .filter((h) => !seen.has(`${h.id}\u0000${h.key ?? ""}`) && seen.add(`${h.id}\u0000${h.key ?? ""}`))
    .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}
