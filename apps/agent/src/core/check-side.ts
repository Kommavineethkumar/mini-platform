// What the two before and after checks share: a chat on another model (core/chat-test.ts) and a bot with an unsaved change
// (core/bot-check.ts). Each side is one run in the Test Bench's sandbox (core/bot-test.ts); here is what a side reports, how two
// sides are told apart, how long one may take and what running both may cost.
import { runAnswerText } from "./bot-ledger";
import { usageCost, type PriceTable } from "./pricing";
import { factsOf, type SignalId } from "./run-health";
import { evaluateRules } from "./run-health-rules";
import { parseModelKey } from "./tools";
import type { AgentPlatform, Conversation, Run, RunStatus, Usage } from "./types";
import { isWorkStep } from "./work-step";

export const CHECK_LIMITS = { default: 3, max: 5, sideMs: 180_000 } as const;

/** What one side did with one message. */
export interface CheckSide {
  status: RunStatus;
  error?: string;
  text: string;
  /** The Noticed rules (core/run-health-rules.ts) that fired: closed ids, the same ones a real run is judged by. */
  problems: SignalId[];
  steps: number;
  /** Actions it would have taken that change or send something. None of them ran. */
  simulated: number;
  tokens: Usage;
  usd: number;
  durationMs: number;
}
export type CheckVerdict = "better" | "same" | "worse";

/** Fewer problems is better, more is worse. Which answer reads better is the person's call: both are shown. */
export function verdictOf(now: CheckSide, next: CheckSide): CheckVerdict {
  const d = next.problems.length - now.problems.length;
  return d < 0 ? "better" : d > 0 ? "worse" : "same";
}

/** What a set of runs may cost, from the tokens each used when it was real. `model` is `provider::id` or a bare id. */
export function estimateRuns(runs: readonly { model: string | undefined; tokens: Usage }[], prices: PriceTable): { usd: number; estimated: boolean } {
  let usd = 0, estimated = false;
  for (const r of runs) {
    const cost = usageCost(parseModelKey(r.model).model, r.tokens, prices);
    usd += cost.usd;
    estimated ||= cost.unpriced;
  }
  return { usd, estimated };
}

const TOO_LONG = "It took too long to answer.";

/**
 * Run one side and say what it did. A run that fails or takes longer than `sideMs` is a result, not an error; only the
 * caller's own Stop throws. `usd` is what the run cost.
 */
export async function runSide(p: Pick<AgentPlatform, "now">, start: (signal: AbortSignal) => Promise<{ run: Run; conv: Conversation; usd: number }>, signal?: AbortSignal, sideMs: number = CHECK_LIMITS.sideMs): Promise<CheckSide> {
  const now = () => (p.now ? p.now() : Date.now());
  const startedAt = now();
  const abort = new AbortController();
  const stop = () => abort.abort();
  let late = false;
  const timer = setTimeout(() => { late = true; stop(); }, sideMs);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const { run, conv, usd } = await start(abort.signal);
    if (signal?.aborted) throw new Error("Stopped.");
    const tools = run.steps.filter((s) => s.kind === "tool");
    return {
      status: run.status,
      ...(late ? { error: TOO_LONG } : run.error ? { error: run.error } : {}),
      text: runAnswerText(run),
      problems: late ? ["run_failed"] : evaluateRules(factsOf(run, conv), []).filter((h) => h.level === "bad").map((h) => h.id),
      steps: run.steps.filter(isWorkStep).length,
      simulated: tools.filter((s) => s.simulated === true || (typeof s.output === "object" && s.output !== null && (s.output as { dryRun?: unknown }).dryRun === true)).length,
      tokens: run.tokens,
      usd,
      durationMs: Math.max(0, (run.endedAt ?? now()) - run.startedAt),
    };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { status: "error", error: late ? TOO_LONG : e instanceof Error ? e.message : String(e), text: "", problems: ["run_failed"], steps: 0, simulated: 0, tokens: { inputTokens: 0, outputTokens: 0 }, usd: 0, durationMs: Math.max(0, now() - startedAt) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
