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

/** What the model is told about a call the host did not run again because its key already ran. */
export interface ReplayOutcome {
  content: string;
  isError: boolean;
}

/**
 * The tool result for a denied response that says this very call already ran (`error.detail.reason: "already_ran"`).
 * `undefined` for every other response, including the other receipt answers (`in_progress`, `outcome_unknown`,
 * `idempotency_key_reused`), which stay the denial they are.
 */
export function replayOutcome(res: InvokeResponse): ReplayOutcome | undefined {
  if (res.status !== "denied") return undefined;
  const detail = res.error?.detail;
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return undefined;
  const { reason, outcome, errorCode } = detail as { reason?: unknown; outcome?: unknown; errorCode?: unknown };
  if (reason !== "already_ran") return undefined;
  if (outcome === "ok") return { content: "This action already ran once and finished. It was not run again; do not repeat it.", isError: false };
  const code = typeof errorCode === "string" && errorCode ? ` (${errorCode})` : "";
  return { content: `This action already ran once and failed${code}. It was not run again, and it may have partly applied; check before calling it again.`, isError: true };
}
