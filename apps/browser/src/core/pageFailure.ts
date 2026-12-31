// Pre-mended in the Browser (Labs, core setting `labs.premended`; design hub settings.html#premended and the flows STA-02 "Page
// failed to open" and STA-03 "Page crashed twice"; LABS-BUILT.md "Pre-mended"). Today a page that did not open shows the
// engine's own words ("Could not open https://docs.example/: net::ERR_NAME_NOT_RESOLVED", or a bare "crashed"). With the lab
// on, the page area shows the three-part card instead, and these are its words, read from the failure alone:
//   ① what happened, by kind: the address could not be looked up, no network, a certificate Mini could not trust, no secure
//     connection, the site refused or closed the connection, too slow, the proxy, a redirect loop, a blocked or impossible
//     address, a crash (and a second one soon after a reload), an engine that stopped or could not open the page;
//   ② what is safe, only where it holds for every failure of that kind (nothing was sent to a site Mini never connected to;
//     no cookies went to a site whose certificate failed, since the request is never sent; other tabs keep working after a
//     page's own load failed). An engine that failed or stopped says nothing there: other tabs in it may be gone too;
//   ③ the one thing to do, and the buttons that do exactly what they say, each only on a press: Try again or Reload (ask for
//     the same address again), Open in Built-in (this tab only). A certificate never gets a way around it, and an address no
//     engine can open gets no button at all.
// The raw words stay behind Details. Pure: no preact, no SDK.

import { unicodeHost } from "./url";

export type PageFailureKind =
  | "dns" | "youStopped" | "offline" | "interrupted" | "refused" | "timeout" | "reset" | "cert" | "tls" | "proxy" | "redirects" | "blocked" | "invalid"
  | "crash" | "stopped" | "closed" | "engine" | "grant" | "app" | "other";

/** What a button does. Each runs only on the person's press. */
export type PageFix = "retry" | "reload" | "builtin";

export interface PageFailureButton { fix: PageFix; label: string }

export interface PageFailure {
  kind: PageFailureKind;
  title: string;
  /** ① What happened. */
  happened: string;
  /** ② What is safe; only where it is true for this kind. */
  safe?: string;
  /** ③ The one thing to do. */
  todo: string;
  /** The one primary button, when pressing something can help. */
  action?: PageFailureButton;
  /** A quieter second button (the other way forward), never a way around a check. */
  secondary?: PageFailureButton;
  /** The engine's own words, behind Details. */
  details?: string;
  tone: "error" | "warn" | "info" | "blocked";
}

export interface PageFailureInput {
  /** The words the Browser keeps for the failed page (PageInfo.failed). */
  failed: string;
  /** The tab's address. */
  url?: string;
  /** The engine's short name ("Chromium") when the page ran in an engine other than Built-in. */
  engineName?: string;
  /** The page ran in an engine other than Built-in, so this tab can be opened in Built-in instead. */
  offerBuiltIn?: boolean;
  /** This tab crashed again soon after the last crash (crashedAgain in this file). */
  crashedAgain?: boolean;
  /** The computer's own word on the network (navigator.onLine); false turns a failed look-up into "offline". */
  online?: boolean;
}

/** The site's host as a person reads it, for the words ("docs.example", "bücher.de", "localhost:3000"); undefined for an address that is not a web page. */
export function hostOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return unicodeHost(u.host.replace(/^www\./, "")) || undefined;
  } catch { return undefined; }
}

/** A server on this computer itself: it needs no network, and only a program that is running answers for it. */
const THIS_COMPUTER = /^(?:(?:.+\.)?localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?::\d+)?$/i;

// The engines' own words. Chromium says "net::ERR_…" (CDP's errorText, wrapped by the host as "Could not open <url>: …");
// WebKit (macOS) and WebKitGTK say a sentence, matched only by these fixed starts.
const DNS = /\bERR_NAME_NOT_RESOLVED\b|\bERR_NAME_RESOLUTION_FAILED\b|hostname could not be found|Error resolving\b|Name or service not known|nodename nor servname/i;
const OFFLINE = /\bERR_INTERNET_DISCONNECTED\b|appears to be offline|Network is unreachable/i;
const NETWORK_INTERRUPTED = /^(?:Could not open \S+: )?(?:net::)?ERR_(?:NETWORK_CHANGED|NETWORK_IO_SUSPENDED)$/i;
const REFUSED = /\bERR_CONNECTION_REFUSED\b|\bERR_ADDRESS_UNREACHABLE\b|Could not connect to the server|Connection refused/i;
const TIMEOUT = /\bERR_(?:CONNECTION_)?TIMED_OUT\b|request timed out|Connection timed out/i;
const RESET = /\bERR_CONNECTION_(?:RESET|CLOSED|ABORTED)\b|\bERR_EMPTY_RESPONSE\b|network connection was lost|Connection reset/i;
const CERT = /\bERR_CERT_[A-Z_]+\b|\bERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN\b|certificate for this server is invalid|Unacceptable TLS certificate/i;
const TLS = /\bERR_SSL_[A-Z_]+\b|\bERR_BAD_SSL_CLIENT_AUTH_CERT\b|secure connection to the server cannot be made|TLS handshake failed/i;
const PROXY = /\bERR_PROXY_[A-Z_]+\b|\bERR_TUNNEL_CONNECTION_FAILED\b/;
const REDIRECTS = /\bERR_TOO_MANY_REDIRECTS\b|too many redirects/i;
const BLOCKED = /\bERR_BLOCKED_BY_(?:CLIENT|ADMINISTRATOR|RESPONSE)\b/;
const INVALID = /\bERR_(?:INVALID_URL|UNKNOWN_URL_SCHEME|DISALLOWED_URL_SCHEME|ADDRESS_INVALID|UNSAFE_PORT|FILE_NOT_FOUND|INVALID_REDIRECT)\b|unsupported URL/i;

/** A private, agent or project tab where Mini runs without its desktop app (pages.ts `iframeIsolationError`). */
const NEEDS_APP = /only in the Mini desktop app/;
/** The Browser's own sentence for a missing grant (pages.ts GRANT_HINT). */
const GRANT = /^Mini hasn't allowed the Browser to show web pages\b/;
/** The advice engineFailureText (engines/model.ts) puts after an engine's failure; the card gives it as buttons instead. */
const ENGINE_ADVICE = /\s*(?:You can try again, or open this tab in Built-in\.|Try again, or open this tab in Built-in\.|Try again or open it in Built-in\.)\s*$/;

/** The engine's code alone ("net::ERR_NAME_NOT_RESOLVED"), for Details. */
function codeOf(s: string): string | undefined {
  return /(?:net::)?ERR_[A-Z_]+/.exec(s)?.[0];
}

/** Words plain enough to be said as they are: a sentence or two, no code, path or address. */
function plain(s: string): boolean {
  const t = s.trim();
  return !!t && t.length <= 200 && /^(?:[A-Z“"']|mac|iOS)/.test(t) && !/\b[a-z]+_[a-z_]+\b|ERR_|:\/\/|\bos error\b|^[A-Za-z]*Error\b|\bcode \d+\b|[{}<>`]|\n/.test(t);
}

const sentence = (s: string) => { const t = s.trim(); return /[.!?”"]$/.test(t) ? t : `${t}.`; };

/** Engine reasons the host gives a page that closed (crates/mini-host/src/engines/chromium.rs `closed`). */
export const CRASHED = "crashed";
/** The person pressed Stop before the site answered (pages.ts `control`). */
export const STOPPED_BY_YOU = "You stopped it before the site answered.";
const STOPPED = "engine_stopped", TARGET_CLOSED = "target_closed";

/** What a `loadError` leaves in PageInfo.failed. When the engine went away under the page (CEF's `helper_restarted`,
 *  `crashed: true`), it is a crash, so the card says so and offers Reload. Otherwise it is the engine's own words. */
export function loadErrorFailed(e: { crashed?: boolean; error?: string; message?: string }): string {
  if (e.crashed) return CRASHED;
  return e.error || e.message || "The page could not load.";
}

function certWhy(s: string): string {
  if (/DATE_INVALID|expired/i.test(s)) return "has expired or is not valid yet";
  if (/COMMON_NAME_INVALID|NAME_CONSTRAINT/i.test(s)) return "is for a different site";
  if (/AUTHORITY_INVALID|untrusted|unknown issuer/i.test(s)) return "is not from an authority this computer trusts";
  if (/REVOKED/i.test(s)) return "was withdrawn by whoever issued it";
  return "is not valid";
}

/** The card's words for a page that did not open. */
export function pageFailure(input: PageFailureInput): PageFailure {
  const raw = (input.failed ?? "").trim();
  const host = hostOf(input.url);
  const site = host ?? "the site";
  const Site = host ?? "The site";
  const engine = input.engineName ?? "The engine";
  const builtIn = !!input.offerBuiltIn;
  const retry: PageFailureButton = { fix: "retry", label: "Try again" };
  const toBuiltIn: PageFailureButton = { fix: "builtin", label: "Open in Built-in" };
  const otherTabs = "Your other tabs keep working.";
  const nothingSent = host ? `Nothing was sent to ${host}, and your other tabs keep working.` : "Nothing was sent to the site, and your other tabs keep working.";
  const details = raw || undefined;
  /** Another engine is worth offering only where the site was reached and the engine may be what failed. */
  const alsoBuiltIn = builtIn ? { secondary: toBuiltIn } : {};

  // A page that closed: the reason is a bare word from the host.
  if (raw === CRASHED) {
    if (input.crashedAgain) {
      return {
        kind: "crash", tone: "error", title: "This page crashed twice",
        happened: `${host ? `The page from ${host}` : "This page"} stopped again soon after it was reloaded.`,
        safe: "Mini and your other apps keep running.",
        todo: builtIn ? "Try again later, or open this tab in Built-in." : "Try again later.",
        ...(builtIn ? { action: toBuiltIn, secondary: { fix: "reload", label: "Reload" } as PageFailureButton } : { action: { fix: "reload", label: "Reload" } }),
        details: `${input.engineName ? `${input.engineName}: ` : ""}the page's process ended (crashed), twice.`,
      };
    }
    return {
      kind: "crash", tone: "error", title: "This page crashed",
      happened: `${host ? `The page from ${host}` : "This page"} stopped unexpectedly${input.engineName ? ` in ${input.engineName}` : ""}. Anything typed on it and not sent may need typing again.`,
      safe: "Mini and your other apps keep running.",
      todo: "Reload the page.",
      action: { fix: "reload", label: "Reload" },
      details: `${input.engineName ? `${input.engineName}: ` : ""}the page's process ended (crashed).`,
    };
  }
  if (raw === STOPPED) {
    return {
      kind: "stopped", tone: "error", title: `${input.engineName ?? "The engine"} stopped`,
      happened: `${engine} stopped, so this page closed.`,
      safe: builtIn ? "Your tabs in Built-in keep working." : undefined,
      todo: builtIn ? "Try again to start it, or open this tab in Built-in." : "Try again.",
      action: retry, ...alsoBuiltIn, details: "The engine stopped (engine_stopped).",
    };
  }
  if (raw === TARGET_CLOSED) {
    return {
      kind: "closed", tone: "error", title: "This page closed",
      happened: `${engine} closed this page unexpectedly.`,
      todo: "Try again.", action: retry, ...alsoBuiltIn, details: "The engine closed the page (target_closed).",
    };
  }

  if (raw === STOPPED_BY_YOU) {
    return {
      kind: "youStopped", tone: "info", title: "You stopped this page",
      happened: `${Site} had not answered yet, so there is nothing to show.`,
      todo: "Try again, or go to another address.",
      action: retry,
    };
  }

  const code = codeOf(raw);
  const withCode = (d?: string) => (code && d && !d.includes(code) ? `${d} (${code})` : d);

  if (NETWORK_INTERRUPTED.test(raw)) {
    return {
      kind: "interrupted", tone: "warn", title: "The page load was interrupted",
      happened: "A change or pause in the network kept the page from loading.",
      todo: "Check your connection, then try again.",
      action: retry, details: withCode(details),
    };
  }
  const here = !!host && THIS_COMPUTER.test(host);
  if (OFFLINE.test(raw) || (input.online === false && !here && (DNS.test(raw) || REFUSED.test(raw) || TIMEOUT.test(raw)))) {
    return {
      kind: "offline", tone: "warn", title: "This computer is offline",
      happened: `This computer has no network, so Mini could not reach ${site}.`,
      safe: nothingSent,
      todo: "Check the network, then try again.",
      action: retry, details: withCode(details),
    };
  }
  if (DNS.test(raw)) {
    return {
      kind: "dns", tone: "error", title: `${Site} can’t be found`,
      happened: `Mini could not find a site at the address ${site}, so the page did not open.`,
      safe: nothingSent,
      todo: "Check the spelling of the address, or try again once your connection is back.",
      action: retry, details: withCode(details),
    };
  }
  if (CERT.test(raw)) {
    return {
      kind: "cert", tone: "blocked", title: `Mini didn’t open ${site}`,
      happened: `${host ? `The security certificate of ${host}` : "This site’s security certificate"} ${certWhy(raw)}, so Mini could not confirm it is really ${site} and stopped before the page loaded.`,
      safe: `Mini stopped before asking for the page, so no cookies or sign-ins for ${site} were shared.`,
      todo: "Check the address, and that this computer’s date and time are right. If they are, only the site can fix its certificate.",
      action: retry, details: withCode(details),
    };
  }
  if (TLS.test(raw)) {
    return {
      kind: "tls", tone: "error", title: `No secure connection to ${site}`,
      happened: `Mini and ${site} could not agree on a secure connection, so the page did not open.`,
      safe: `Mini stopped before asking for the page, so no cookies or sign-ins for ${site} were shared.`,
      todo: "The site may be set up in an old or broken way. Try again later.",
      action: retry, ...alsoBuiltIn, details: withCode(details),
    };
  }
  if (PROXY.test(raw)) {
    return {
      kind: "proxy", tone: "error", title: `Mini couldn’t get through the proxy`,
      happened: `This computer sends web pages through a proxy, and Mini could not get through it to ${site}.`,
      safe: nothingSent,
      todo: "Check the proxy in this computer’s network settings, or ask whoever runs your network.",
      action: retry, details: withCode(details),
    };
  }
  if (here && REFUSED.test(raw)) {
    return {
      kind: "refused", tone: "error", title: `${Site} didn’t answer`,
      happened: `No program on this computer is answering at ${site}.`,
      safe: nothingSent,
      todo: "Start the app or server this address belongs to, then try again.",
      action: retry, details: withCode(details),
    };
  }
  if (REFUSED.test(raw)) {
    return {
      kind: "refused", tone: "error", title: `${Site} didn’t answer`,
      happened: `${Site} refused the connection, so the page did not open. The site may be down.`,
      safe: nothingSent,
      todo: "Try again in a little while.",
      action: retry, details: withCode(details),
    };
  }
  if (TIMEOUT.test(raw)) {
    return {
      kind: "timeout", tone: "error", title: `${Site} took too long`,
      happened: `${Site} took too long to answer, so Mini stopped waiting.`,
      safe: otherTabs,
      todo: "Try again. If it keeps happening, the site may be busy.",
      action: retry, ...alsoBuiltIn, details: withCode(details),
    };
  }
  if (RESET.test(raw)) {
    return {
      kind: "reset", tone: "error", title: `${Site} closed the connection`,
      happened: `${Site} closed the connection before the page arrived.`,
      safe: otherTabs,
      todo: "Try again. If it keeps happening, the site may be having trouble.",
      action: retry, ...alsoBuiltIn, details: withCode(details),
    };
  }
  if (REDIRECTS.test(raw)) {
    return {
      kind: "redirects", tone: "error", title: `${Site} sent Mini round in a loop`,
      happened: `${Site} kept sending Mini from one address to another and never showed a page.`,
      safe: otherTabs,
      todo: `Try again later. If it keeps happening, signing out of ${site} and in again often helps.`,
      action: retry, details: withCode(details),
    };
  }
  if (BLOCKED.test(raw)) {
    const byResponse = /BLOCKED_BY_RESPONSE/.test(raw);
    return {
      kind: "blocked", tone: "blocked", title: byResponse ? `${Site} can’t be shown here` : `${Site} was blocked`,
      happened: byResponse ? `${Site} does not let its page be shown this way.` : `Something on this computer blocked ${site}, so Mini did not open it.`,
      safe: otherTabs,
      todo: byResponse ? "Only the site can change this." : "If you need this site, ask whoever manages this computer.",
      details: withCode(details),
    };
  }
  if (INVALID.test(raw)) {
    const file = /FILE_NOT_FOUND/.test(raw);
    return {
      kind: "invalid", tone: "error", title: file ? "There’s no file at this address" : "Mini can’t open this address",
      happened: file ? "Nothing is saved at this address, so there was nothing to open." : "This is not an address a web page can be opened from.",
      safe: "Nothing was sent anywhere, and your other tabs keep working.",
      todo: "Check the address.",
      details: withCode(details),
    };
  }
  if (NEEDS_APP.test(raw)) {
    return {
      kind: "app", tone: "blocked", title: "This tab needs the Mini desktop app",
      happened: raw,
      safe: nothingSent,
      todo: input.url ? "Open this page in the Mini desktop app, or in an ordinary tab here." : "Open the Mini desktop app.",
    };
  }
  if (GRANT.test(raw)) {
    return {
      kind: "grant", tone: "blocked", title: "The Browser can’t show web pages yet",
      happened: "Mini hasn’t allowed the Browser to show web pages.",
      todo: "Open Library › Installed › Browser and allow “Show web pages”. Then try again.",
      action: retry,
    };
  }
  if (builtIn) {
    const said = raw.replace(ENGINE_ADVICE, "").trim();
    return {
      kind: "engine", tone: "error", title: `${input.engineName ?? "This engine"} could not open this page`,
      happened: plain(said) ? sentence(said) : `${engine} could not open this page.`,
      todo: "Open this tab in Built-in, or try again. Settings › Advanced › Browser engine can switch every tab back to Built-in.",
      action: toBuiltIn, secondary: retry,
      details: plain(said) ? undefined : details,
    };
  }
  return {
    kind: "other", tone: "error", title: "This page didn’t open",
    happened: plain(raw) ? sentence(raw) : "The page could not be opened.",
    todo: "Try again.",
    action: retry,
    details: plain(raw) ? undefined : details,
  };
}

// ---------------------------------------------------------------- a second crash

/** A crash this soon after the last one in the same tab is "crashed again" (the hub's STA-03 counts a crash right after
 *  the reload; Mini never reloads by itself, so the window covers the person's own Reload). */
export const CRASH_AGAIN_MS = 2 * 60_000;

const lastCrash = new Map<string, number>();
const again = new Set<string>();

/** Note a crash in a tab (pages.ts, on the host's `closed` with reason "crashed", or a `crashed` loadError). Returns whether it crashed again. */
export function noteCrash(tabId: string, now = Date.now()): boolean {
  const before = lastCrash.get(tabId);
  const twice = before !== undefined && now - before <= CRASH_AGAIN_MS;
  lastCrash.set(tabId, now);
  if (twice) again.add(tabId); else again.delete(tabId);
  // Keep the map small: a tab that has not crashed for a while is forgotten.
  if (lastCrash.size > 200) for (const [id, at] of lastCrash) if (now - at > CRASH_AGAIN_MS) { lastCrash.delete(id); again.delete(id); }
  return twice;
}

/** Whether the tab's latest crash came soon after an earlier one. */
export const crashedAgain = (tabId: string): boolean => again.has(tabId);

/** Tests: forget every crash. */
export function resetCrashes(): void { lastCrash.clear(); again.clear(); }
