// Why another app did not answer, from the error the host gave. Pure.
import type { Why } from "./together";

const REFUSED = new Set(["forbidden", "denied_by_rule", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared"]);
export function whyOf(e: unknown): Why {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found" && /installed/i.test(String(message))) return "absent";
  return REFUSED.has(String(code)) ? "refused" : "failed";
}
