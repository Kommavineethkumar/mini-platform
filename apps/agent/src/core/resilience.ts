// Resilience: what kind of failure a model call hit, whether trying again can help, and when a run is going in circles.
//
// The policy is deliberately narrow so a failing call is never repeated blindly:
//   - rate limits are retried twice with a short backoff (or the provider's own retry-after), then fall back;
//   - a run that has done work keeps trying for up to ten minutes a model that cannot be reached or is busy (`patientDelayMs`);
//   - a context overflow is retried once after compacting the history (when there is history to compact);
//   - transient upstream failures switch to the backup model only when the person chose one (backup-model.ts);
//   - an account that is out of credit, or a model that is gone, is not tried again, only the backup model is;
//   - invalid input, auth failures and anything unrecognised fail at once.
// Attachment retry review only governs the manual failed-turn affordance, not the loop.
// Pure, no I/O (the loop owns the sleeping and the model switch).
import { StallDetector, stableStringify } from "./stall";
import type { ActionInfo, ErrorClass, Run } from "./types";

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
  const detail = isRecord(pick("detail")) ? (pick("detail") as Record<string, unknown>) : undefined;
  // The service's own code (`detail.code`, from the host) says more than the host's ("upstream_error").
  const code = [pick("code"), pick("type"), detail?.code].filter((x): x is string => typeof x === "string").join(" ");
  const rawStatus = pick("status") ?? pick("statusCode") ?? detail?.status;
  const status = typeof rawStatus === "number" ? rawStatus : typeof rawStatus === "string" && /^\d{3}$/.test(rawStatus) ? Number(rawStatus) : undefined;
  return { message, code, status };
}

/** The HTTP status of a refusal, when it is known. */
export const statusOf = (err: unknown): number | undefined => factsOf(err).status;
const detailOf = (err: unknown): Record<string, unknown> | undefined => {
  const d = isRecord(err) || err instanceof Error ? (err as { detail?: unknown }).detail : undefined;
  return isRecord(d) ? d : undefined;
};
/** How often the host has already asked the service for this one call. */
export const hostTries = (err: unknown): number => { const n = detailOf(err)?.attempts; return typeof n === "number" && n > 0 ? n : 1; };
/** The service was never reached. */
export const neverReached = (err: unknown): boolean => detailOf(err)?.unreachable === true;

const RATE_LIMIT = /rate[_\s-]?limit|too many requests|quota exceeded|\b429\b/i;
/** One request over the whole limit of a minute (OpenAI, Groq): it comes back the same however long anybody waits, until it is smaller. */
export const TOO_LARGE_FOR_ACCOUNT = /request too large for\b.{0,200}\btokens per (?:min|day)/i;
const CONTEXT_OVERFLOW = /context[_\s-]?length|context[_\s-]?window|context[_\s-]?size|context limit|maximum context|maximum number of tokens allowed|(?<!\b(?:took|taken|taking|takes) )too[_\s-]?long|prompt is too long|input.{0,40}max_tokens|max_tokens.{0,40}(exceed|too large|input)|exceeds? the model'?s? (?:maximum|limit)/i;
const AUTH = /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|invalid[_\s-]?api[_\s-]?key|permission[_\s-]?denied/i;
const INVALID = /invalid[_\s-]?(input|request|argument)|bad[_\s-]?request|\b400\b/i;
const TRANSIENT = /\b5\d\d\b|timed?[_\s-]?out|timeout|model_idle_timeout|network|econnreset|econnrefused|etimedout|socket hang up|fetch failed|upstream[_\s-]?error|stream ended early|overloaded|unavailable|temporar(il)?y|connection (reset|closed|error)/i;

// Only used to offer the retry in the thread, never to change loop behaviour. Provider wording varies, so a miss just means no offer.
const ATTACHMENT_REJECTED = /\b(?:images?|attachments?|files?|pdfs?|documents?|mime|media[_\s-]?types?|base64|vision)\b[^.\n]{0,80}?\b(?:unsupported|not supported|invalid|too (?:large|big)|exceeds?|(?:could not|couldn't|cannot|failed to) (?:process|read|decode|parse)|does not (?:match|support)|doesn't (?:match|support)|corrupt(?:ed)?|malformed|parse)\b|\b(?:unsupported|invalid|corrupt(?:ed)?|malformed|does not support|doesn't support)\s+(?:\w+\s+){0,2}?(?:images?|attachments?|files?|pdfs?|documents?|mime|media[_\s-]?types?|base64)\b/i;

/** What kind of failure this is. The order matters: a rate limit reported as an upstream error is still a rate limit. */
export function classifyError(err: unknown): ErrorClass {
  const { message, code, status } = factsOf(err);
  const text = `${code} ${message}`;
  if (TOO_LARGE_FOR_ACCOUNT.test(text)) return "context_overflow";
  if (status === 429 || RATE_LIMIT.test(text)) return "rate_limit";
  if (CONTEXT_OVERFLOW.test(text)) return "context_overflow";
  if (status === 401 || status === 403 || AUTH.test(text)) return "auth";
  if (status === 400 || INVALID.test(text)) return "invalid";
  // Any other refusal of the request itself (a model that is not there, say) comes back the same however often it is asked.
  if (status !== undefined && status > 400 && status < 500 && ![408, 409, 425].includes(status)) return "invalid";
  if ((status !== undefined && status >= 500 && status < 600) || TRANSIENT.test(text)) return "transient";
  return "unknown";
}

/**
 * Whether a failure reads like the provider turning down an image or file. Rate limits, auth failures and transient
 * failures are never this, whatever they name; the rest must name an attachment and say what is wrong with it.
 */
export function isAttachmentRejection(err: unknown): boolean {
  const cls = classifyError(err);
  if (cls === "rate_limit" || cls === "auth" || cls === "transient") return false;
  return ATTACHMENT_REJECTED.test(factsOf(err).message);
}

export const ATTACHMENT_RETRY_REVIEW = "This attachment error does not confirm what earlier actions completed. Review the saved run before sending again.";

/** A classifier alone is not evidence that an attachment was rejected before any actions ran. */
export function attachmentRetryNeedsReview(run: Pick<Run, "status" | "error" | "steps" | "files" | "deliveries">): boolean {
  return run.status === "error" && isAttachmentRejection(run.error) && (
    !Array.isArray(run.steps) || run.steps.some(step => step?.kind !== "model") || !!run.files?.length || !!run.deliveries?.length
  );
}

/** The provider's own retry hint in ms (`retryAfterMs`, or `retryAfter` in seconds), when the error carries one. */
export function retryAfterMs(err: unknown): number | undefined {
  if (!isRecord(err) && !(err instanceof Error)) return undefined;
  const o = err as Record<string, unknown>;
  const places = [o, isRecord(o.error) ? o.error : undefined, isRecord(o.detail) ? o.detail : undefined];
  for (const p of places) {
    if (!p) continue;
    if (typeof p.retryAfterMs === "number" && Number.isFinite(p.retryAfterMs) && p.retryAfterMs >= 0) return p.retryAfterMs;
    if (typeof p.retryAfter === "number" && Number.isFinite(p.retryAfter) && p.retryAfter >= 0) return p.retryAfter * 1000;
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
/** The longest wait that still counts as a quick try. */
export const QUICK_WAIT_MS = 8_000;
/** The longest a run waits on a provider's own retry-after before its first answer: nothing is lost by asking again. */
export const FIRST_CALL_WAIT_MS = 60_000;
/** How long a run that has done work keeps trying a model that cannot be reached or is busy, counted from the first failure. */
export const PATIENCE_MS = 10 * 60_000;
const PATIENT_BASE_MS = 1_000;
const PATIENT_MAX_MS = 30_000;
/** A limit that waiting does not lift: the account's quota or its money. */
const SPENT = /quota|billing|credit|insufficient|payment/i;
/** The words of a service whose account has nothing left to spend. Some send it as a rate limit (429). */
export const OUT_OF_CREDIT = /insufficient[_\s-]?(?:quota|credits?|funds|balance)|exceeded your current quota|credit balance is too low|out of credits?|credit_balance_exhausted|billing[_\s](?:error|hard[_\s]limit|limit)|payment[_\s]required|(?:enforced|organization|project|api_key)_(?:spend|usage)_limit_(?:reached|exceeded)|reached your (?:specified )?(?:workspace )?api usage limits/i;

/**
 * Whether the account is out of credit, which no second try lifts: the person should hear it at once. A service that says
 * when to come back ("retry in 32 s") means a limit by the minute, whatever else its message says.
 */
export function outOfCredit(err: unknown): boolean {
  const { message, code, status } = factsOf(err);
  if (detailOf(err)?.outOfCredit === true) return true;
  if (retryAfterMs(err) !== undefined || /retry (?:in|after)\b/i.test(message)) return false;
  return status === 402 || OUT_OF_CREDIT.test(`${code} ${message}`);
}

/**
 * A call that failed before it gave a word, in a way no service bills: it was refused, or never reached. A call that fell silent
 * or timed out may still have been answered, so it is not one of these.
 */
export function costsNothing(err: unknown): boolean {
  if (neverReached(err)) return true;
  if (statusOf(err) !== undefined) return true;
  const cls = classifyError(err), { code, message } = factsOf(err);
  return outOfCredit(err) || cls === "rate_limit" || cls === "auth" || /overloaded/i.test(`${code} ${message}`);
}

/** Total attempts with the same model for a rate limit or transient failure: the first try and two retries. */
export const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * Whether the attempt that just failed (`attempt`, 1-based) should be tried again, how long to wait first, and how.
 * Rate limits, transient failures and context overflows are retried with the same model; the first two then fall back.
 */
export function shouldRetryError(cls: ErrorClass, attempt: number, maxAttempts = DEFAULT_MAX_ATTEMPTS): RetryDecision {
  switch (cls) {
    case "rate_limit":
    case "transient":
      return attempt < maxAttempts
        ? { retry: true, delayMs: Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), QUICK_WAIT_MS) }
        : { retry: false, delayMs: 0, useFallback: true };
    case "context_overflow":
      return attempt === 1 ? { retry: true, delayMs: 0, compactFirst: true } : { retry: false, delayMs: 0 };
    default:
      return { retry: false, delayMs: 0 };
  }
}

/**
 * How long a run that has work to lose waits before it asks the model again, once the quick retries are used up; or
 * undefined when it should give up. Only for failures that waiting can lift: the model could not be reached, or was busy.
 * `tried` counts these waits (0 for the first), `waitedMs` is the time since the first failure, `wait` the provider's own word.
 */
export function patientDelayMs(cls: ErrorClass, err: unknown, o: { tried: number; waitedMs: number; wait?: number }): number | undefined {
  if (cls !== "transient" && cls !== "rate_limit") return undefined;
  const { message, code } = factsOf(err);
  // A service that says when to come back means a limit by the minute, though its words speak of quota and billing.
  if (cls === "rate_limit" && (outOfCredit(err) || (o.wait === undefined && SPENT.test(`${code} ${message}`)))) return undefined;
  const delay = Math.max(o.wait ?? 0, Math.min(PATIENT_BASE_MS * 2 ** Math.max(0, o.tried), PATIENT_MAX_MS));
  return o.waitedMs + delay <= PATIENCE_MS ? delay : undefined;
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

/** Failing calls whose repeats are counted at once. */
const MAX_REPEATS_KEPT = 50;

export interface NoProgressOptions {
  /** Identical failing tool calls in a row that count as stuck (default 4). */
  maxRepeatedFailures?: number;
  /** How many of the latest calls are looked at for failures of any kind (default 6). */
  failureWindow?: number;
  /** Failures within that window that draw a correction (default 4). */
  failureThreshold?: number;
}

/** One key per action and input: the same call made twice has the same key. */
export function stableKey(action: string, input: unknown): string {
  try {
    return `${action}\u0000${stableStringify(input ?? null)}`;
  } catch {
    return `${action}\u0000${String(input)}`;
  }
}

/**
 * Notices a run that is going in circles: the same failing tool call over and over. A success or a different call
 * resets the count of failures in a row; one that comes back after other calls is counted until the run gets on. Successful outcomes also feed the stall detector; checkStall gives one correction before
 * stopping. `stuck` stays set once reached, with the reason in words. Replies without tool use need no check here:
 * every path that asks the model to go on after one is bounded (one verify nudge, the stop hook's retry limit, and a
 * goal that stops as `stalled` when the same final reply comes back).
 */
export class NoProgressDetector {
  readonly stall = new StallDetector();
  correctiveNote: string | undefined;
  /** `stall.stateChanges` when the note was given: progress after it ends that episode. */
  private noteAt = 0;
  private readonly maxFailures: number;
  private failKey: string | undefined;
  private failCount = 0;
  /** Set while most recent calls fail with differing inputs: the model is guessing rather than repeating. */
  failureNote: string | undefined;
  /** Outcomes of the latest calls, oldest first; true is a failure. */
  private recent: boolean[] = [];
  private readonly failureWindow: number;
  private readonly failureThreshold: number;
  /** Tool batches that held a failure since `failureNote` was given: stopping needs the model to have had a turn. */
  private failedBatchesSinceNote = 0;
  private batchFailed = false;
  /** The same failing call with other calls in between: how often each failed since the run last got on. */
  private repeats = new Map<string, number>();
  private repeatsAt = 0;
  repeatNote: string | undefined;
  reason: string | undefined;

  constructor(o: NoProgressOptions = {}) {
    this.maxFailures = Math.max(2, Math.floor(o.maxRepeatedFailures ?? 4));
    this.failureWindow = Math.max(3, Math.floor(o.failureWindow ?? 6));
    this.failureThreshold = Math.min(this.failureWindow, Math.max(2, Math.floor(o.failureThreshold ?? 4)));
  }

  /** What the model is told on its next turn: every correction in force. */
  get guidance(): string | undefined {
    return [this.correctiveNote, this.failureNote, this.repeatNote].filter(Boolean).join("\n\n") || undefined;
  }

  get stuck(): boolean {
    return this.reason !== undefined;
  }

  get errorClass(): ErrorClass | undefined {
    return this.stuck ? "no_progress" : undefined;
  }

  /** Record a tool call's outcome. Returns true once the run is stuck. */
  noteToolCall(action: string, input: unknown, isError: boolean, outcome?: { result: unknown; info?: Pick<ActionInfo, "sideEffect"> }): boolean {
    this.recent.push(isError);
    if (this.recent.length > this.failureWindow) this.recent.shift();
    if (isError) this.batchFailed = true;
    if (!isError) {
      if (outcome) this.stall.noteToolCall(action, input, outcome.result, outcome.info);
      this.failKey = undefined;
      this.failCount = 0;
      this.repeats.delete(stableKey(action, input));
      return this.stuck;
    }
    const key = stableKey(action, input);
    if (key === this.failKey) this.failCount++;
    else {
      this.failKey = key;
      this.failCount = 1;
    }
    if (this.failCount >= this.maxFailures && !this.reason) this.reason = `The same call to ${action} failed ${this.failCount} times in a row.`;
    this.noteRepeat(key, action);
    return this.stuck;
  }

  /** A success in between hides the row above, so a call that fails, is left for another and comes back is counted here. */
  private noteRepeat(key: string, action: string): void {
    this.dropOldRepeats();
    const times = (this.repeats.get(key) ?? 0) + 1;
    this.repeats.set(key, times);
    for (const old of this.repeats.keys()) if (this.repeats.size > MAX_REPEATS_KEPT) this.repeats.delete(old);
    if (times >= this.maxFailures + 1) this.reason ??= `The same call to ${action} failed ${times} times and nothing changed in between.`;
    else if (times >= 3) this.repeatNote = `The same call to ${action} has failed ${times} times and nothing has changed in between. Do not make it again. Find another way, or give your answer and say what did not work.`;
  }

  /** What the run changed, or saw change, may have mended the call. */
  private dropOldRepeats(): void {
    if (this.repeatsAt === this.stall.stateChanges) return;
    this.repeatsAt = this.stall.stateChanges;
    this.repeats.clear();
    this.repeatNote = undefined;
  }

  /** Consult once per tool batch, so the model gets a turn to act on the correction. */
  checkStall(): void {
    this.checkFailures();
    this.dropOldRepeats();
    // Progress since the correction ends that episode; a later, unrelated loop gets its own warning.
    if (this.correctiveNote && this.stall.stateChanges > this.noteAt) this.correctiveNote = undefined;
    if (!this.stall.isStalled()) return;
    if (this.correctiveNote) {
      this.reason ??= "The agent kept repeating successful tool calls without a state change after being asked to change approach.";
    } else {
      this.correctiveNote = "You are repeating successful tool calls without making progress. You must change approach or give a final answer. For an unchanged status, report the last result now. Do not delegate the same checks.";
      this.noteAt = this.stall.stateChanges;
      this.stall.clearRepeats();
    }
  }

  /**
   * Differing calls that mostly fail are guesses: say so once, and stop only when every call since still failed over
   * at least two further turns. A window that is mostly successes again ends the episode.
   */
  private checkFailures(): void {
    const failed = this.recent.filter(Boolean).length;
    const batchFailed = this.batchFailed;
    this.batchFailed = false;
    if (!this.failureNote) {
      if (failed < this.failureThreshold) return;
      this.failureNote = `${failed} of your last ${this.recent.length} tool calls failed. Stop guessing. Read the error messages and use only the names, paths and values that they or earlier results gave you. If what you need is not there, give a final answer that says what you found and what is missing.`;
      this.recent = [];
      this.failedBatchesSinceNote = 0;
      return;
    }
    if (batchFailed) this.failedBatchesSinceNote++;
    const full = this.recent.length >= this.failureWindow;
    if (full && failed === this.recent.length && this.failedBatchesSinceNote >= 2) {
      this.reason ??= "Tool calls kept failing after the agent was asked to stop guessing.";
    } else if (this.recent.length >= this.failureThreshold && failed * 2 < this.recent.length) {
      this.failureNote = undefined;
      this.recent = [];
    }
  }

  reset(): void {
    this.stall.reset();
    this.repeats.clear();
    this.repeatNote = undefined;
    this.failureNote = undefined;
    this.recent = [];
    this.failedBatchesSinceNote = 0;
    this.batchFailed = false;
    this.correctiveNote = undefined;
    this.failKey = undefined;
    this.failCount = 0;
    this.reason = undefined;
  }
}
