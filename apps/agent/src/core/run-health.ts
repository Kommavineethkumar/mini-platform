import type { Cost } from "./pricing";
import type { VersionStamp } from "./run-health-versions";
import type { Conversation, ErrorClass, Run, RunStatus, Step } from "./types";
import { DELEGATE_PARALLEL_TOOL, ESCALATE_MODEL } from "./virtual-names";

export type SignalId =
  | "run_failed" | "stopped_by_limit" | "empty_answer" | "repeated_tool_error" | "retry_storm"
  | "high_tool_error_rate" | "no_progress_loop" | "circuit_opened" | "undelivered_handoff"
  | "unknown_outcome" | "cost_spike" | "slow_run" | "broken_tool_across_runs"
  | "used_fallback_model" | "escalated" | "guard_tripped" | "finished_clean";
export const SIGNAL_IDS: Record<SignalId, true> = {
  run_failed: true, stopped_by_limit: true, empty_answer: true, repeated_tool_error: true, retry_storm: true,
  high_tool_error_rate: true, no_progress_loop: true, circuit_opened: true, undelivered_handoff: true,
  unknown_outcome: true, cost_spike: true, slow_run: true, broken_tool_across_runs: true,
  used_fallback_model: true, escalated: true, guard_tripped: true, finished_clean: true,
};
export type SignalLevel = "bad" | "info";
export interface RuleHit { id: SignalId; level: SignalLevel | null; key?: string }

/** Counts, enums and ids only. Never free text: no prompt, answer, error message, tool input or output. */
export interface RunFacts {
  v: 1; runId: string; conversationId: string; subject: string;
  status: RunStatus; reason?: string; startedAt: number; endedAt?: number; durationMs?: number;
  steps: number; toolSteps: number; toolErrors: number;
  /** Declared tool id (or "unknown") -> error steps, top 8. */
  errorsByTool: Record<string, number>;
  /** Tool in a no-progress loop. */
  loopTool?: string;
  /** Error class of the last attempt only; absent when that attempt succeeded, even if an earlier one failed. */
  attempts: number; errorClass?: ErrorClass;
  costUsd?: number; costEstimated?: boolean;
  hasFinalText: boolean; hasChangeSet: boolean;
  handoffFailed: boolean;
  /** The run's model id, only when it is a short id (`MODEL_ID`); never a display name. */
  model?: string;
  /** An attempt ran on the fallback model. */
  fallbackUsed: boolean;
  /** The run escalated from its triage model to its primary one. */
  escalated: boolean;
  /** The prompt-injection guard flagged content the run read (the flag only, never its reasons or source). */
  guardTripped: boolean;
  origin: "ui" | "worker";
}
export interface RunStamp extends RunFacts, VersionStamp { signals: RuleHit[]; backfilled?: true }

/** Reasons a run stops on a limit (confirmed from the `finish(...)` reasons in loop.ts). */
export const STOPPED_BY_LIMIT_REASONS: readonly string[] = [
  "max_steps", "cost_budget", "max_cost", "output_limit", "budget", "max_tokens", "max_minutes", "max_continuations",
];

export const THRESHOLDS = {
  repeatedToolError: 3, retryStorm: 3, brokenToolRuns: 3, brokenToolWindow: 5,
  baselineRuns: 5, costMultiple: 3, costFloorUsd: 0.02, slowMultiple: 3, slowFloorMs: 60_000,
  // The next three are this plan's choices; tuned on the Phase 5 printout.
  loopRepeats: 3, errorRateMinTools: 5, errorRate: 0.5,
  issueOpenOf: 2, issueWindow: 5, autoResolveClean: 5, ageDays: 30, ringMax: 1000,
  // Stage 3: clean runs, all on a bot version other than the one that last hit an Issue, that close it (spec section 4: "after a bot version change plus clean runs").
  versionCleanRuns: 2,
  // Stage 3: the most rows one subject keeps in the ring, so a busy chat cannot push a bot's rows out.
  ringPerSubject: 100, issueMax: 200,
  // Stage 2 (not rule thresholds; the rule values above are unchanged and untuned): how long Snooze waits.
  snoozeDays: 7,
  // Stage 2 timings of the view's own reads (not rule thresholds).
  sweepDelayMs: 3_000, sweepEveryMs: 600_000, sweepMoreMs: 30_000, noticeRetryMs: [1_000, 4_000], noticeFreshMs: 30_000, bookCacheMs: 5_000, noticeCache: 200,
  // Stage 2: how many of the newest runs one backfill sweep looks at (was the store's private BACKFILL_LIMIT).
  sweepRuns: 200,
  // Stage 2: the most runs one automatic sweep pass stamps; a backlog drains over several passes.
  sweepBatch: 20,
  // Stage 2: how often the host schedule of Task 13 wakes the worker-side sweep.
  sweepEveryMinutes: 30,
  // Stage 3: how long a run whose stamp could not be written is left alone by the caller that remembers it.
  stampRetryMs: 3_600_000,
  // Stage 4: the worker leaves this much of its deadline to the host (the loop uses deadlineAt - 5_000); no look starts inside it.
  lookMarginMs: 5_000,
  // Stage 3: a sweep pass makes at most batch x this many stamp attempts, so many failing runs cost a bounded amount of work even where nothing remembers them.
  sweepTriesPerBatch: 3,
  // Stage 3, failure alerts (spec section 5): one per kind per bot per 6 h, one per bot per hour, at most 4 an hour per device (the spec says 3-5).
  alertIssueMs: 21_600_000, alertBotMs: 3_600_000, alertDeviceMax: 4, alertDeviceMs: 3_600_000,
  // How much alert state is kept: the bot engine keeps at most 200 dead letters (MAX_DEAD_LETTERS).
  alertDeadLettersKept: 200, alertRunsKept: 10,
  // Time limits (a look after a run: the stamp's own 2 s, STAMP_BUDGET_MS; a look at every bot in the health sweep).
  alertBudgetMs: 2_000, alertSweepBudgetMs: 10_000,
  // Stage 4, report_issue (spec section 7): at most this many per run, and the longest note kept.
  reportsPerRun: 3, reportNoteChars: 280,
  // Stage 5, the background model (spec section 8): the daily cap, the price ceiling (input + output USD per 1M tokens), the context floor,
  // the per-call token limits (judge ~1,500-3,000 in and 300-400 out; diagnose ~6,000 in and 700-1,200 out: the larger bound is used), and the
  // digest's budgets and the token estimate in UTF-8 bytes a token (this plan's choice, kept under bgJudgeInTokens).
  bgDailyBudgetUsd: 0.25, bgOverCapMultiple: 2, bgCeilingPerM: 6, bgMinContext: 16_000,
  bgJudgeInTokens: 3_000, bgJudgeOutTokens: 400, bgDiagnoseInTokens: 6_000, bgDiagnoseOutTokens: 1_200,
  bgDigestRequestChars: 1_200, bgDigestAnswerChars: 2_400, bgDigestSteps: 40, bgPreviewRuns: 10, bgBytesPerToken: 3,
} as const;

/** A stamp never holds free text: a reason is kept only when it is a short code (one provider stop reason is not fixed by us). */
const REASON_CODE = /^[a-z0-9_.-]{1,40}$/i;
/** A model id as providers write them (`claude-sonnet-4.5`, `openrouter/anthropic/claude:beta`); anything else is left out. */
const MODEL_ID = /^[A-Za-z0-9._:/@-]{1,80}$/;
const TOOLS_KEPT = 8;

/**
 * The only tool names a stamp keeps: an app's declared action id (`files.read.v1`, the contract's `<app>.<name>.v<n>`),
 * an MCP tool id (`mcp.<server>.<tool>`, the host's own server and tool name rules) or one of the loop's own bare tools.
 * A step's action can hold a name the model wrote (a call nothing resolved), so anything else counts as "unknown".
 * Each is at most 106 characters.
 */
const DECLARED_ID = /^[a-z][a-z0-9_]{0,31}(?:\.[a-z0-9_]{1,32}){1,4}\.v[0-9]{1,3}$/;
const MCP_ID = /^mcp\.[a-z0-9][a-z0-9_-]{0,31}\.[A-Za-z0-9_-]{1,64}$/;
const LOOP_TOOLS: ReadonlySet<string> = new Set([ESCALATE_MODEL, DELEGATE_PARALLEL_TOOL]);

/** A tool id of a shape stamps may hold (declared action, MCP tool, loop tool) or "unknown". Anything else is display text and never kept. */
export const isTrackedToolId = (id: unknown): id is string =>
  typeof id === "string" && (id === "unknown" || DECLARED_ID.test(id) || MCP_ID.test(id) || LOOP_TOOLS.has(id));

export function subjectOf(conversation: Conversation | undefined): string {
  return conversation?.bot ? `bot:${conversation.id}` : "chats";
}

function toolName(step: Step): string {
  // Never `step.title`: it is display text and can carry the person's words.
  const id = typeof step.action === "string" ? step.action.trim() : "";
  return isTrackedToolId(id) ? id : "unknown";
}

function errorsByTool(tools: Step[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const s of tools) {
    if (s.status !== "error") continue;
    const name = toolName(s);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOOLS_KEPT);
  return Object.fromEntries(top);
}

/** The tool of the first run of `loopRepeats` consecutive tool steps with equal action, input and output. Memory only. */
function loopToolOf(tools: Step[]): string | undefined {
  const need = THRESHOLDS.loopRepeats;
  let prev = "";
  let len = 0;
  for (const s of tools) {
    let key: string;
    try { key = `${s.action}\u0000${JSON.stringify(s.input)}\u0000${JSON.stringify(s.output)}`; } catch { key = ""; }
    len = key !== "" && key === prev ? len + 1 : 1;
    prev = key;
    if (key !== "" && len >= need) return toolName(s);
  }
  return undefined;
}

export function factsOf(run: Run, conversation: Conversation | undefined): RunFacts {
  // A self-report is counted nowhere: not as work, not as a loop, not in `steps` (Ruling 22).
  const steps = (run.steps ?? []).filter((s) => s.virtualKind !== "report");
  const tools = steps.filter((s) => s.kind === "tool");
  const attempts = run.attempts ?? [];
  const cost: Cost | undefined = run.cost;
  const durationMs = typeof run.endedAt === "number" && typeof run.startedAt === "number" && run.endedAt >= run.startedAt
    ? run.endedAt - run.startedAt : undefined;
  const lastClass = attempts.at(-1)?.errorClass;
  const facts: RunFacts = {
    v: 1,
    runId: run.id,
    conversationId: run.conversationId,
    subject: subjectOf(conversation),
    status: run.status,
    startedAt: run.startedAt,
    steps: steps.length,
    toolSteps: tools.length,
    toolErrors: tools.filter((s) => s.status === "error").length,
    errorsByTool: errorsByTool(tools),
    attempts: attempts.length,
    hasFinalText: (run.segments ?? []).some((g) => g.type === "text" && typeof g.text === "string" && g.text.trim() !== ""),
    hasChangeSet: run.changeSet !== undefined,
    handoffFailed: steps.some((s) => s.virtual === "handoff" && s.status === "error"),
    fallbackUsed: attempts.some((a) => a.fallback === true),
    escalated: run.escalatedAt !== undefined || steps.some((s) => s.virtualKind === "escalate"),
    guardTripped: run.guard?.flagged === true,
    origin: run.origin,
  };
  if (typeof run.model === "string" && MODEL_ID.test(run.model)) facts.model = run.model;
  if (run.reason !== undefined) facts.reason = REASON_CODE.test(run.reason) ? run.reason : "other";
  if (run.endedAt !== undefined) facts.endedAt = run.endedAt;
  if (durationMs !== undefined) facts.durationMs = durationMs;
  const loopTool = loopToolOf(tools);
  if (loopTool !== undefined) facts.loopTool = loopTool;
  if (lastClass !== undefined) facts.errorClass = lastClass;
  if (cost) { facts.costUsd = cost.usd; facts.costEstimated = cost.unpriced; }
  return facts;
}
