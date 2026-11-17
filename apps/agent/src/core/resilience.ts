// Resilience: what kind of failure a model call hit, whether trying again can help, and when a run is going in circles.
//
// The policy is deliberately narrow so a failing call is never repeated blindly:
//   - rate limits are retried twice with a short backoff (or the provider's own retry-after), then fall back;
//   - a context overflow is retried once after compacting the history (when there is history to compact);
//   - transient upstream failures switch to the fallback model only when one is configured;
//   - invalid input, auth failures and anything unrecognised fail at once.
// Pure, no I/O (the loop owns the sleeping and the model switch).
import { StallDetector } from "./stall";
import type { ActionInfo, ErrorClass } from "./types";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

interface ErrorFacts {
  message: string;
  code: string;
  status?: number;
}

function factsOf(err: unknown): ErrorFacts {
  if (typeof err === "string") return { message: err, code: "" };
  if (!isRecord(err) && !(err instanceof Error)) return { message: String(err ?? ""), code: "" };
  const o = err as Record<string, unknown>;
  const inner = isRecord(o.error) ? o.error : undefined;
  const pick = (k: string): unknown => o[k] ?? inner?.[k];
  const message = [pick("message"), inner && typeof o.message === "string" ? o.message : undefined].filter((x): x is string => typeof x === "string").join(" ");
  const code = [pick("code"), pick("type")].filter((x): x is string => typeof x === "string").join(" ");
  const rawStatus = pick("status") ?? pick("statusCode") ?? (isRecord(pick("detail")) ? (pick("detail") as Record<string, unknown>).status : undefined);
  const status = typeof rawStatus === "number" ? rawStatus : typeof rawStatus === "string" && /^\d{3}$/.test(rawStatus) ? Number(rawStatus) : undefined;
  return { message, code, status };
}

const RATE_LIMIT = /rate[_\s-]?limit|too many requests|quota exceeded|\b429\b/i;
const CONTEXT_OVERFLOW = /context[_\s-]?length|context[_\s-]?window|maximum context|too[_\s-]?long|prompt is too long|input.{0,40}max_tokens|max_tokens.{0,40}(exceed|too large|input)|exceeds? the model'?s? (?:maximum|limit)/i;
const AUTH = /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|invalid[_\s-]?api[_\s-]?key|permission[_\s-]?denied/i;
const INVALID = /invalid[_\s-]?(input|request|argument)|bad[_\s-]?request|\b400\b/i;
const TRANSIENT = /\b5\d\d\b|timed?[_\s-]?out|timeout|network|econnreset|econnrefused|etimedout|socket hang up|fetch failed|upstream[_\s-]?error|overloaded|unavailable|temporar(il)?y|connection (reset|closed|error)/i;

/** What kind of failure this is. The order matters: a rate limit reported as an upstream error is still a rate limit. */
export function classifyError(err: unknown): ErrorClass {
  const { message, code, status } = factsOf(err);
  const text = `${code} ${message}`;
  if (status === 429 || RATE_LIMIT.test(text)) return "rate_limit";
  if (CONTEXT_OVERFLOW.test(text)) return "context_overflow";
  if (status === 401 || status === 403 || AUTH.test(text)) return "auth";
  if (status === 400 || INVALID.test(text)) return "invalid";
  if ((status !== undefined && status >= 500 && status < 600) || TRANSIENT.test(text)) return "transient";
  return "unknown";
}

/** The provider's own retry hint in ms (`retryAfterMs`, or `retryAfter` in seconds), when the error carries one. */
export function retryAfterMs(err: unknown): number | undefined {
  if (!isRecord(err) && !(err instanceof Error)) return undefined;
  const o = err as Record<string, unknown>;
  const places = [o, isRecord(o.error) ? o.error : undefined, isRecord(o.detail) ? o.detail : undefined];
  for (const p of places) {
    if (!p) continue;
    if (typeof p.retryAfterMs === "number" && Number.isFinite(p.retryAfterMs) && p.retryAfterMs >= 0) return Math.min(p.retryAfterMs, MAX_DELAY_MS);
    if (typeof p.retryAfter === "number" && Number.isFinite(p.retryAfter) && p.retryAfter >= 0) return Math.min(p.retryAfter * 1000, MAX_DELAY_MS);
  }
  return undefined;
}

export interface RetryDecision {
  retry: boolean;
  delayMs: number;
  /** Compact the history before the next attempt. */
  compactFirst?: boolean;
  /** Switching to the fallback model (when one is configured) is the remaining remedy. */
  useFallback?: boolean;
}

const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 8_000;
/** Total attempts with the same model for a rate limit: the first try and two retries. */
export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * Whether the attempt that just failed (`attempt`, 1-based) should be tried again, how long to wait first, and how.
 * Only rate limits and context overflows are retried with the same model.
 */
export function shouldRetryError(cls: ErrorClass, attempt: number, maxAttempts = DEFAULT_MAX_ATTEMPTS): RetryDecision {
  switch (cls) {
    case "rate_limit":
      return attempt < maxAttempts
        ? { retry: true, delayMs: Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_DELAY_MS) }
        : { retry: false, delayMs: 0, useFallback: true };
    case "context_overflow":
      return attempt === 1 ? { retry: true, delayMs: 0, compactFirst: true } : { retry: false, delayMs: 0 };
    case "transient":
      return { retry: false, delayMs: 0, useFallback: true };
    default:
      return { retry: false, delayMs: 0 };
  }
}

/** Resolves after `ms`, or at once when `signal` aborts. Never rejects. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

// ---------------------------------------------------------------- loop detection

export interface NoProgressOptions {
  /** Identical failing tool calls in a row that count as stuck (default 4). */
  maxRepeatedFailures?: number;
  /** Identical tool-less replies in a row that count as stuck (default 3). */
  maxRepeatedReplies?: number;
}

const normalizeReply = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 2_000);

function stableKey(action: string, input: unknown): string {
  try {
    return `${action}\u0000${JSON.stringify(input ?? null)}`;
  } catch {
    return `${action}\u0000${String(input)}`;
  }
}

/**
 * Notices a run that is going in circles: the same failing tool call over and over, or the same reply without any tool
 * use. A success or a different call resets the failure count. Successful outcomes also feed the stall detector;
 * checkStall gives one correction before stopping. `stuck` stays set once reached, with the reason in words.
 */
export class NoProgressDetector {
  readonly stall = new StallDetector();
  correctiveNote: string | undefined;
  /** `stall.stateChanges` when the note was given: progress after it ends that episode. */
  private noteAt = 0;
  private readonly maxFailures: number;
  private readonly maxReplies: number;
  private failKey: string | undefined;
  private failCount = 0;
  private replyKey: string | undefined;
  private replyCount = 0;
  reason: string | undefined;

  constructor(o: NoProgressOptions = {}) {
    this.maxFailures = Math.max(2, Math.floor(o.maxRepeatedFailures ?? 4));
    this.maxReplies = Math.max(2, Math.floor(o.maxRepeatedReplies ?? 3));
  }

  get stuck(): boolean {
    return this.reason !== undefined;
  }

  get errorClass(): ErrorClass | undefined {
    return this.stuck ? "no_progress" : undefined;
  }

  /** Record a tool call's outcome. Returns true once the run is stuck. */
  noteToolCall(action: string, input: unknown, isError: boolean, outcome?: { result: unknown; info?: Pick<ActionInfo, "sideEffect"> }): boolean {
    this.replyKey = undefined;
    this.replyCount = 0;
    if (!isError) {
      if (outcome) this.stall.noteToolCall(action, input, outcome.result, outcome.info);
      this.failKey = undefined;
      this.failCount = 0;
      return this.stuck;
    }
    const key = stableKey(action, input);
    if (key === this.failKey) this.failCount++;
    else {
      this.failKey = key;
      this.failCount = 1;
    }
    if (this.failCount >= this.maxFailures && !this.reason) this.reason = `The same call to ${action} failed ${this.failCount} times in a row.`;
    return this.stuck;
  }

  /** Consult once per tool batch, so the model gets a turn to act on the correction. */
  checkStall(): void {
    // Progress since the correction ends that episode; a later, unrelated loop gets its own warning.
    if (this.correctiveNote && this.stall.stateChanges > this.noteAt) this.correctiveNote = undefined;
    if (!this.stall.isStalled()) return;
    if (this.correctiveNote) {
      this.reason ??= "The agent kept repeating successful tool calls without a state change after being asked to change approach.";
    } else {
      this.correctiveNote = "You are repeating successful tool calls without making progress. You must change approach or give a final answer.";
      this.noteAt = this.stall.stateChanges;
      this.stall.clearRepeats();
    }
  }

  /** Record an assistant reply. Replies with tool use reset the repeat count. Returns true once the run is stuck. */
  noteReply(text: string, hadTools: boolean): boolean {
    if (hadTools) {
      this.replyKey = undefined;
      this.replyCount = 0;
      return this.stuck;
    }
    const key = normalizeReply(text);
    if (key && key === this.replyKey) this.replyCount++;
    else {
      this.replyKey = key || undefined;
      this.replyCount = key ? 1 : 0;
    }
    if (this.replyCount >= this.maxReplies && !this.reason) this.reason = `The agent gave the same reply ${this.replyCount} times without doing anything.`;
    return this.stuck;
  }

  reset(): void {
    this.stall.reset();
    this.correctiveNote = undefined;
    this.failKey = undefined;
    this.failCount = 0;
    this.replyKey = undefined;
    this.replyCount = 0;
    this.reason = undefined;
  }
}
