// Turn host and network errors into plain words (X1: errors never blame the person).
import { HostError } from "../../api/client";

export function humanError(e: unknown): string {
  if (e instanceof HostError) {
    switch (e.code) {
      case "unauthenticated": return "Mini lost its connection to the host. Reload the window and try again.";
      case "forbidden": return e.message || "You are not allowed to do that here.";
      case "not_found": return e.message || "That no longer exists. It may have been removed.";
      case "denied_by_rule": return e.message || "A rule blocks this. Check Settings > Agent and access.";
      case "capability_not_granted": return e.message || "That permission has not been granted.";
      case "request_expired": return "That request expired. Ask again.";
      case "upstream_error": return `The portal did not answer properly. ${e.message}`.trim();
      case "timeout": return "That took too long. Try again.";
      case "unsupported_role": return e.message || "This Mini does not support that.";
      case "internal": return e.message ? `Something went wrong inside Mini: ${e.message}` : "Something went wrong inside Mini. Try again.";
      default: return e.message || "Something went wrong. Try again.";
    }
  }
  if (e instanceof TypeError) return "Mini cannot reach its host. Check that it is running, then try again.";
  if (e instanceof Error && e.message) return e.message;
  return typeof e === "string" ? e : "Something went wrong. Try again.";
}
