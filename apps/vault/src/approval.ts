/** How long a vault call may run before the app tells the person Mini might be waiting for their answer. */
export const WAIT_HINT_MS = 1500;

/**
 * Mini asks the person before an app uses their vault, and the call simply waits for the answer: the app is told
 * nothing while it waits. Only the outcome carries a code: `request_denied` or `request_expired` (nobody answered).
 * The Vault that comes with Mini is not asked for its own list, create, delete and 2FA calls (CONTRACT § 3), so this
 * only runs for a copy the host does not treat as first party (a developer-linked folder) or when a rule says to ask.
 */
export function refusalOf(error: unknown): "denied" | "expired" | null {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === "request_denied" ? "denied" : code === "request_expired" ? "expired" : null;
}

/** A sentence for a refused or unanswered request, or the fallback for any other failure. */
export function refusalMessage(error: unknown, fallback: string): string {
  const refusal = refusalOf(error);
  if (refusal === "denied") return "You didn't allow that in Mini. Try again and choose Allow when Mini asks.";
  if (refusal === "expired") return "Nobody answered in Mini in time. Try again and choose Allow when Mini asks.";
  return fallback;
}

/** Why Mini cannot open the vault's file at all: it is gone, or damaged. Nothing is saved until the person decides in Settings. */
export function lostVault(error: unknown): "missing" | "damaged" | null {
  const detail = typeof error === "object" && error !== null ? (error as { detail?: { reason?: unknown } | null }).detail : undefined;
  return detail?.reason === "vault_missing" ? "missing" : detail?.reason === "vault_damaged" ? "damaged" : null;
}
