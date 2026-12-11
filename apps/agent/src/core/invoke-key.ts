// Retry keys for the run's side-effecting calls (CONTRACT "Invoke body"). The host keeps a receipt per key and never
// runs the same call twice, so a call sent again after an interruption (a resumed run, a "Retry" on an unknown
// outcome) is reported as already run instead of repeated.

import type { InvokeResponse } from "./types";

/** The longest key the host accepts, in bytes. */
const MAX_KEY_BYTES = 200;

const bytes = (text: string) => new TextEncoder().encode(text).length;
/** Whether the text has a control character (C0, DEL or C1), which the host refuses in a key. */
const hasControl = (text: string) =>
  Array.from(text).some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || (code >= 0x7f && code < 0xa0);
  });

/**
 * The key of one tool call: the run, the turn that asked for it and the model's id for the call. The id alone is not
 * enough, because some providers repeat tool-use ids across turns. `undefined` when the host would refuse the key
 * (too long, or a control character in a provider's id); such a call goes without one, as before.
 */
export function invokeKey(runId: string, turn: number, toolUseId: string): string | undefined {
  if (!runId || !toolUseId) return undefined;
  const key = `${runId}:${turn}:${toolUseId}`;
  return bytes(key) > MAX_KEY_BYTES || hasControl(key) ? undefined : key;
}

/** How a key that was sent again on the person's say-so ends: `:retry` and the number of the attempt. */
const RETRY_SUFFIX = /:retry(\d+)$/;

/**
 * The key for sending a call once more after the person chose Retry and the host answered the stored key with
 * `outcome_unknown`. It differs from every key the call was sent with before, so the host runs it, and it is still a
 * key, so an interruption of this attempt is caught the same way. `undefined` when it would be too long for the host;
 * the call then goes without a key.
 */
export function retryKey(key: string): string | undefined {
  const again = RETRY_SUFFIX.exec(key);
  const next = again ? `${key.slice(0, again.index)}:retry${Number(again[1]) + 1}` : `${key}:retry1`;
  return bytes(next) > MAX_KEY_BYTES ? undefined : next;
}

/** `error.detail.reason` of a denied response, the host's word for why a keyed call was not run. */
export function receiptReason(res: InvokeResponse): string | undefined {
  if (res.status !== "denied") return undefined;
  const detail = res.error?.detail;
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return undefined;
  const reason = (detail as { reason?: unknown }).reason;
  return typeof reason === "string" ? reason : undefined;
}

/** What the model is told about a call the host did not run again because its key already ran. */
export interface ReplayOutcome {
  content: string;
  isError: boolean;
}

/**
 * The tool result for a denied response that says this very call was already sent: `error.detail.reason` is
 * `already_ran`, or `idempotency_key_reused`. A key of `invokeKey` names one call of one run, so the host can only find
 * it used "for a different call" when the first attempt of this call went out from another workspace or project (the
 * person switched before the run resumed) or with an input that was rewritten on the way. That attempt may have run,
 * which the host's own words ("Nothing was run") hide.
 * `undefined` for every other response, including `in_progress` and `outcome_unknown`, which stay the denial they are.
 */
export function replayOutcome(res: InvokeResponse): ReplayOutcome | undefined {
  const reason = receiptReason(res);
  if (reason === "idempotency_key_reused") {
    return { content: "This action was already sent once before the run was interrupted, from another workspace or project or with a different input. It was not run again, and that first attempt may have run; check before calling it again.", isError: true };
  }
  if (reason !== "already_ran" || res.status !== "denied") return undefined;
  const { outcome, errorCode } = res.error.detail as { outcome?: unknown; errorCode?: unknown };
  if (outcome === "ok") return { content: "This action already ran once and finished. It was not run again; do not repeat it.", isError: false };
  const code = typeof errorCode === "string" && errorCode ? ` (${errorCode})` : "";
  return { content: `This action already ran once and failed${code}. It was not run again, and it may have partly applied; check before calling it again.`, isError: true };
}
