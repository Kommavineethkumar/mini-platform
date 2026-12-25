/** What the host or an app says no with: a code of the contract, words for the model and the person, and what else it knows. */
export const refuse = (code: string, message: string, detail?: unknown): never => { throw Object.assign(new Error(message), { code, ...(detail === undefined ? {} : { detail }) }); };

/** The contract's codes (`ErrorCode` in crates/mini-contract/src/lib.rs). An app's error with another code, or with none, reaches the agent as `worker_error`. */
const CODES: ReadonlySet<unknown> = new Set(["unauthenticated", "forbidden", "not_found", "invalid_input", "capability_not_declared", "capability_not_granted", "denied_by_rule", "request_expired", "request_denied", "conflict", "unsupported_role", "worker_error", "timeout", "upstream_error", "rate_limited", "internal"]);
/** What an app threw, as the runtime passes it on (crates/mini-runtime/src/lib.rs, `caught_to_error`). */
export const passOn = (thrown: unknown): never => {
  const e = thrown as { code?: unknown; message?: string; detail?: unknown };
  return refuse(CODES.has(e?.code) ? (e.code as string) : "worker_error", e?.message ?? `worker threw ${String(thrown)}`, e?.detail);
};
