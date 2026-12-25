// Turn host and network errors into plain words (X1: errors never blame the person).
import { HostError } from "../../api/client";

/** The start of `humanError`'s words for a portal 429; ErrorState's card reads the wait back from them (fixPlanners.ts `failureNote`). */
export const PORTAL_SLOW_DOWN = "The portal asked Mini to slow down.";

/** A wait as words: "12 seconds", "1 second", "2 minutes" (whole seconds under a minute, else whole minutes, rounded up). */
export function waitWords(ms: number): string {
  const secs = Math.max(1, Math.ceil(ms / 1000));
  if (secs < 60) return `${secs} ${secs === 1 ? "second" : "seconds"}`;
  const mins = Math.ceil(secs / 60);
  return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

/** A portal 429 in plain words, with how long it asked Mini to wait. */
export function portalSlowDown(retryAfterMs: number): string {
  return `${PORTAL_SLOW_DOWN} Wait ${waitWords(retryAfterMs)}, then try again.`;
}

export function humanError(e: unknown): string {
  if (e instanceof HostError) {
    switch (e.code) {
      case "unauthenticated": return "Mini lost its connection to the host. Reload the window and try again.";
      case "forbidden": return e.message || "You are not allowed to do that here.";
      case "not_found": return e.message || "That no longer exists. It may have been removed.";
      case "denied_by_rule": return e.message || "A rule blocks this. Check Settings › Agent › Access.";
      case "capability_not_granted": return e.message || "That permission has not been granted.";
      case "request_expired": return "That request expired. Ask again.";
      case "rate_limited": {
        // The portal's 429 (the host adds `portalStatus` and `retryAfterMs`, crates/mini-host/src/portal.rs): say how long.
        const d = (e.detail && typeof e.detail === "object" ? e.detail : {}) as { portalStatus?: unknown; retryAfterMs?: unknown };
        if (d.portalStatus === 429 && typeof d.retryAfterMs === "number" && d.retryAfterMs > 0) return portalSlowDown(d.retryAfterMs);
        return e.message || "Too many requests. Wait a moment, then try again.";
      }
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

/**
 * A failed password change in plain words. The portal's 401 means the current password was wrong (not a lost host
 * session), and its 400 carries the portal's own reason (a new password that is too short or too long).
 */
export function changePasswordError(e: unknown): string {
  if (e instanceof HostError) {
    const status = (e.detail && typeof e.detail === "object" ? (e.detail as { portalStatus?: unknown }).portalStatus : undefined);
    if (status === 401) return "Your current password is not right. Check it and try again.";
    if (status === 400 && e.message) return e.message;
  }
  return humanError(e);
}

/**
 * The same errors as `humanError`, worded for connecting to a portal (join, sign in, create). A 401 here comes from the
 * portal, so it means wrong email or password, not a lost host session (that is what `humanError` says elsewhere).
 * `detail` is the raw technical text when it was replaced, shown as secondary information.
 *
 * What the host sends (crates/mini-host/src/portal.rs `PortalResponse::into_result`): the portal's own `error.code` and
 * `error.message`, plus `detail.portalStatus` (the HTTP status the portal answered with). Transport failures have no
 * portal answer and arrive as `upstream_error` with "Could not reach the portal: <ureq text>". Match on code and
 * `portalStatus` first; text only where the host gives nothing stable (transport failures, the no-token case).
 */
export type ConnectFailure = {
  message: string;
  detail?: string;
  /** The field the person should look at (focus goes there). */
  field?: "portal" | "email" | "password" | "invite";
  /** A network problem that may be gone on its own (offline, refused, timeout); it is cleared when the browser comes back online. */
  transient?: boolean;
};

export function connectError(e: unknown): ConnectFailure {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const detail = raw && raw !== "Failed to fetch" ? raw : undefined;
  if (e instanceof Error && e.name === "AbortError") return { message: "Cancelled. What you typed is kept." };
  if (!(e instanceof HostError)) return { message: humanError(e), transient: e instanceof TypeError };

  const info = (e.detail && typeof e.detail === "object" ? e.detail : {}) as { portalStatus?: number; code?: string; reason?: string; retryAfterMs?: number };
  const status = info.portalStatus;
  const say = (message: string, extra?: Pick<ConnectFailure, "field" | "transient">): ConnectFailure => ({ message, detail, ...extra });

  if (info.code === "device_pending" || info.reason === "device_pending") {
    return say("Signed in, but an administrator must approve this computer before it can connect. Ask them, then try again.");
  }
  switch (e.code) {
    case "unauthenticated":
      // Only a portal answer is a credentials problem; a host answer (no portalStatus) is a lost host session.
      if (status === 401 || /password|credentials/i.test(raw)) return say("The email or password is wrong. Check them and try again.", { field: "password" });
      return { message: humanError(e) };
    case "conflict":
      if (/already exists/i.test(raw)) return say("That email already has an account on this portal. Choose Sign in instead.", { field: "email" });
      return { message: humanError(e) };
    case "forbidden":
      if (/needs an invite/i.test(raw)) return say("This portal only accepts people with an invite. Ask the person who runs it for an invite link.", { field: "invite" });
      return { message: humanError(e) };
    case "not_found":
      if (/invite/i.test(raw)) return say("That invite link is not valid. Check that you pasted all of it, or ask for a new one.", { field: "invite" });
      return { message: humanError(e) };
    case "invalid_input":
      if (/must start with http/i.test(raw)) return say("The portal address must start with http:// or https://.", { field: "portal" });
      return { message: humanError(e) };
    case "rate_limited": {
      const secs = typeof info.retryAfterMs === "number" ? Math.max(1, Math.ceil(info.retryAfterMs / 1000)) : 0;
      return say(secs ? `Too many attempts. Wait ${secs < 60 ? `${secs} seconds` : `${Math.ceil(secs / 60)} minutes`}, then try again.` : "Too many attempts. Wait a minute, then try again.", { transient: true });
    }
    case "timeout":
      return say("The portal took too long to answer. Check the address, then try again.", { field: "portal", transient: true });
    case "upstream_error":
      break;
    default:
      return { message: humanError(e) };
  }

  // upstream_error: either the portal answered something that is not a portal answer, or it could not be reached.
  if (status === 426 || /update mini|newer version of mini/i.test(raw)) return say("This portal needs a newer version of Mini. Update Mini, then try again.");
  if (status === 404 || status === 405 || /no such endpoint/i.test(raw)) return say("That address does not look like a Mini portal. Check the address, then try again.", { field: "portal" });
  if (/did not return a token/i.test(raw)) return say("The portal did not sign you in. Try again, or ask the person who runs it.", { field: "portal" });
  if (/certificate|\btls\b|ssl|unknownissuer|handshake/i.test(raw)) return say("Mini could not make a secure connection to that portal. Check that the address is right and that the portal has a valid certificate.", { field: "portal" });
  if (/dns|resolve|lookup|no such host|not known|os error (8|-2|-3)/i.test(raw)) return say("Mini could not find that portal address. Check that you are online and that the address is right.", { field: "portal", transient: true });
  if (/connection refused|os error (61|111)|econnrefused/i.test(raw)) return say("Mini could not reach the portal. Check the address and that the portal is running, then try again.", { field: "portal", transient: true });
  if (/timeout|timed out/i.test(raw)) return say("The portal took too long to answer. Check the address, then try again.", { field: "portal", transient: true });
  if (typeof status === "number" && status >= 500) return say("The portal had a problem and could not answer. Try again in a moment, or ask the person who runs it.", { transient: true });
  if (/could not reach the portal|cut off/i.test(raw)) return say("Mini could not reach the portal. Check the address and your connection, then try again.", { field: "portal", transient: true });
  return { message: humanError(e) };
}
