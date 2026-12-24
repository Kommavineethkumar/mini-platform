// Pre-mended in the Portal (Labs, core setting `labs.premended`; design hub settings.html#premended, "Kind failures: the copy
// rules"; STA-05 portal unreachable, STA-14 load failed with retry, STA-18 rate limited; LABS-BUILT.md "Pre-mended"). The
// shell tells the Portal whether the lab is on (`labs.premended {on}`, ui/shell/src/frame/premendedPortal.ts); until it does,
// a failed read keeps today's one line and Try again.
//
// With the lab on, a failed read becomes the three-part card (premendedCard.tsx): what happened, what is safe, the one thing
// to do. These are its words, worked out from the error alone (`portalFailure`), so a card never claims what it cannot vouch
// for: "what is safe" is said only for a read (nothing in the organisation was changed by a read that failed), and "Showing
// what Mini last loaded at 14:02" only when the page still shows that data. The one button only asks the portal again, or
// (a sign-in that ended) opens Settings at Accounts; nothing is sent, changed or granted.
//
// STA-06, an older portal: a route the portal does not have (its own "No such endpoint.", or a 405) is not "no longer
// there". The card says the portal is older than this part of Mini, offers no Try again (asking again cannot add a route)
// and no controls, and says who can fix it. The same words make a failed action's toast (`missingRouteToast`).
import { useEffect, useState } from "preact/hooks";
import { NOT_REACHED, isSessionEnded, type PortalError } from "./host";

/** The command the shell sends (the same name as `PREMENDED_COMMAND` in the shell). */
export const PREMENDED_COMMAND = "labs.premended";

let on = false;
const subs = new Set<(v: boolean) => void>();

/** Whether the shell said Pre-mended is on. */
export const premendedOn = (): boolean => on;

/** Set the lab's state (the shell's word; tests). */
export function setPremended(v: boolean): void {
  if (v === on) return;
  on = v;
  for (const f of subs) f(v);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchPremended(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== PREMENDED_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    setPremended(args?.on === true);
  });
}

/** The lab's state in a component, redrawn when the shell changes it. */
export function usePremended(): boolean {
  const [v, set] = useState(on);
  useEffect(() => {
    set(on);
    subs.add(set);
    return () => { subs.delete(set); };
  }, []);
  return v;
}

// ---------------------------------------------------------------- the words

export type PortalFailureKind = "unreachable" | "host" | "rate" | "down" | "session" | "forbidden" | "older" | "notfound" | "timeout" | "other";

export interface PortalFailure {
  kind: PortalFailureKind;
  title: string;
  /** ① What happened. */
  happened: string;
  /** ② What is safe; only where it is true for this failure. */
  safe?: string;
  /** ③ The one thing to do. With `waitMs`, the card says the countdown itself. */
  todo?: string;
  /** The one button: ask the portal again, or open Settings at Accounts. None where pressing it again cannot help. */
  action?: "retry" | "accounts";
  /** STA-18: how long the portal asked Mini to wait; the card counts it down and asks again once, when it is over. */
  waitMs?: number;
  /** STA-05: ask again by itself once this computer is back online (never on a timer). */
  againOnline?: boolean;
  tone: "error" | "warn";
  /** The code and status, behind Details. */
  details?: string;
}

export interface PortalFailureOptions {
  /** The failure is a read (loading what a page shows), so nothing in the organisation was changed by it. */
  read?: boolean;
  /** When the data the page still shows was loaded (ms since epoch); the page keeps showing it under the card. */
  loadedAt?: number;
  /** The caller can ask again (it gave a retry). */
  canRetry?: boolean;
  now?: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** "14:02" today, "Dec 3 at 14:02" on another day: when Mini last loaded what the page shows. */
export function loadedWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${time}`;
}

/** "12 seconds", "1 second", "2 minutes": a wait in words (whole seconds under a minute, else whole minutes, rounded up). */
export function waitWords(ms: number): string {
  const secs = Math.max(1, Math.ceil(ms / 1000));
  if (secs < 60) return `${secs} ${secs === 1 ? "second" : "seconds"}`;
  const mins = Math.ceil(secs / 60);
  return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

/** The portal's own answer for a route it does not have. A removal or a missing item is a 404 with other words. */
const NO_ROUTE = "No such endpoint.";

/**
 * STA-06: the portal does not have this route at all (an older portal), as opposed to an item that is gone. Only the
 * portal's own "No such endpoint." or a 405 counts; the host forwards every portal path, so the words are the portal's.
 */
export function isOlderPortal(e: PortalError): boolean {
  const d = (e.detail && typeof e.detail === "object" ? e.detail : {}) as { portalStatus?: unknown };
  if (e.status === 405 || num(d.portalStatus) === 405) return true;
  return e.code === "not_found" && e.message.trim() === NO_ROUTE;
}

/**
 * A failed action's toast with the lab on, when the portal does not have the route (STA-06). Undefined for any other
 * failure, so the caller keeps its own words. Nothing reached a handler, so nothing was changed.
 */
export function missingRouteToast(e: PortalError): string | undefined {
  if (!isOlderPortal(e)) return undefined;
  return "This portal is older than this part of Mini, so it could not do that and nothing was changed. Ask whoever runs your portal to update it.";
}

function kindOf(e: PortalError): PortalFailureKind {
  const d = (e.detail && typeof e.detail === "object" ? e.detail : {}) as { portalStatus?: unknown };
  const portalStatus = num(d.portalStatus);
  if (e.code === "rate_limited" || portalStatus === 429 || e.status === 429) return "rate";
  if (isSessionEnded(e)) return "session";
  if (e.code === "network_error") return /on this computer/i.test(e.message) ? "host" : "unreachable";
  if (e.message === NOT_REACHED) return "unreachable";
  if (e.code === "timeout") return "timeout";
  if (e.code === "forbidden") return "forbidden";
  if (isOlderPortal(e)) return "older";
  if (e.code === "not_found") return "notfound";
  if ((portalStatus ?? 0) >= 500) return "down";
  if (e.code === "upstream_error") return portalStatus === undefined ? "unreachable" : "down";
  return "other";
}

/** The three parts for a portal failure, worked out from the error alone. Never throws. */
export function portalFailure(e: PortalError, o: PortalFailureOptions = {}): PortalFailure {
  const kind = kindOf(e);
  const cached = o.loadedAt !== undefined ? `Showing what Mini last loaded at ${loadedWhen(o.loadedAt, o.now)}, which may be out of date.` : undefined;
  // A read that failed changed nothing; with data still on the page, the page says how old it is.
  const unchanged = o.read ? "Nothing in your organisation was changed." : undefined;
  const safe = [cached, unchanged].filter(Boolean).join(" ") || undefined;
  const retry = o.canRetry ? ("retry" as const) : undefined;
  const tone: PortalFailure["tone"] = cached ? "warn" : "error";
  const details = [e.code && e.code !== "internal" ? e.code : undefined, e.status ? `HTTP ${e.status}` : undefined].filter(Boolean).join(" · ") || undefined;
  const base = { kind, tone, details, safe };
  switch (kind) {
    case "rate": {
      const d = (e.detail && typeof e.detail === "object" ? e.detail : {}) as { retryAfterMs?: unknown };
      const ms = num(d.retryAfterMs);
      const waitMs = ms && ms > 0 && o.canRetry ? ms : undefined;
      return {
        ...base, tone: "warn", title: "The portal asked Mini to wait",
        happened: "The portal asked Mini to slow down for a moment.",
        todo: waitMs ? undefined : ms && ms > 0 ? `Wait ${waitWords(ms)}, then try again.` : "Wait a moment, then try again.",
        action: retry, waitMs,
      };
    }
    case "unreachable": return {
      ...base, title: "Can’t reach the portal",
      happened: "Mini can’t reach the portal right now.",
      todo: o.canRetry ? "Check your connection, then try again. Mini also tries again once this computer is back online." : "Check your connection.",
      action: retry, againOnline: !!o.canRetry,
    };
    case "host": return {
      ...base, title: "Can’t reach Mini’s host",
      happened: "The Portal can’t reach Mini’s host on this computer.",
      todo: o.canRetry ? "Check that Mini is still running, then try again." : "Check that Mini is still running.",
      action: retry,
    };
    case "down": return {
      ...base, title: "The portal had a problem",
      happened: "The portal had a problem and could not answer.",
      todo: o.canRetry ? "Try again in a moment. If it keeps happening, ask whoever runs the portal." : "If it keeps happening, ask whoever runs the portal.",
      action: retry,
    };
    case "timeout": return {
      ...base, title: "The portal took too long",
      happened: "The portal took too long to answer, so Mini stopped waiting.",
      todo: o.canRetry ? "Try again." : undefined,
      action: retry,
    };
    case "session": return {
      ...base, title: "Your portal sign-in ended",
      happened: "Your sign-in to this portal has ended, so Mini could not load this.",
      todo: "Sign in again in Settings, under Accounts.",
      action: "accounts",
    };
    case "forbidden": return {
      ...base, title: "Not open to your role",
      // The Portal's own words for a bare 403 already end in the one thing to do; it is said once, below.
      happened: e.message.replace(/\s*Ask an organisation admin\.$/, "") || "Your role in this organisation does not let you see this.",
      todo: "Ask an organisation admin if you need it.",
    };
    case "older": {
      // Asking again cannot add a route, so there is no button and no promise to try again.
      const rest = "The rest of the Portal is not affected.";
      return {
        ...base, title: "Not on this portal yet",
        happened: "The portal your organisation uses is older than this part of Mini, so it does not have this yet.",
        safe: [safe, o.read ? rest : undefined].filter(Boolean).join(" ") || undefined,
        todo: "Ask whoever runs your portal to update it.",
        tone: "warn",
        details: [details, "route not on this portal"].filter(Boolean).join(" · "),
      };
    }
    case "notfound": return {
      ...base, title: "No longer there",
      happened: e.message || "That is no longer in the portal. It may have been deleted.",
      todo: o.canRetry ? "Try again to load what is there now." : undefined,
      action: retry,
    };
    case "other": return {
      ...base, title: o.read ? "This could not be loaded" : "That did not work",
      happened: e.message || "The portal could not do that.",
      todo: o.canRetry ? "Try again." : undefined,
      action: retry,
    };
  }
}
