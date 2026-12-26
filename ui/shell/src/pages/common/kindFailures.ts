// Kind failures: the copy rules (design hub settings.html#kind; CRITIQUE row "Kind failures", folded into Pre-mended as the
// three-sentence card). One catalogue that turns any failure the shell meets into plain sentences: ① what happened, ② what is
// safe (only when that is true for every failure of the kind), ③ the one thing to do, and at most one fix Mini can make
// itself, safely and on this computer. The raw code and the system's own words never lead; they go behind Details.
//
// Used by the shell's error toasts (state/kindToast.ts `failToast`) and its error cards (ErrorState in ui.tsx), both only with
// the lab on (labs.kind). Pre-mended's staged fixes (fixPlanners.ts) still come first on a card; for the failures no planner
// can stage, this catalogue reads the error the same way Pre-mended does (`classifyMessage`, `failureNote`), so a full disk or
// a lost host says the same words everywhere.
//
// The fixes, all of them local and none of them a change on their own: try the same thing again (only when the caller hands
// over its retry), reload the window (the host lost the shell's session, so nothing can be saved until it reconnects), open
// a Settings section at the row that decides (Models, Agent and access, Diagnostics for disk use), or open an app's Library
// page. Never a fix that spends, sends anything off this computer, signs in, deletes, changes a security setting or a rule,
// or lets the agent do more: opening a page only shows where the person can decide.
//
// Pure: no preact, no store. The shell registers how a fix runs (`setKindFixRunner`); where nothing is registered (an app
// that draws ErrorState on its own) only Try again is offered.
import { HostError } from "../../api/client";
import { portalSlowDown, waitWords } from "./errors";
import { classifyMessage, failureNote, slowDownWait } from "./fixPlanners";

/** What kind of failure it is. One set of sentences per kind. */
export type FailureKind =
  | "session" | "host" | "offline" | "storage" | "locked" | "timeout" | "rate" | "rule" | "forbidden" | "grant" | "declined"
  | "expired" | "notfound" | "conflict" | "invalid" | "model" | "key" | "upstream" | "app" | "unsupported" | "internal" | "unknown";

/** A fix Mini can make itself. Each one only re-runs, reloads or opens a page; none changes anything by itself. */
export type KindFix =
  | { id: "retry"; label: string }
  | { id: "reload"; label: string }
  | { id: "settings"; label: string; section: string; row?: string; /** A Trust ledger line to open there ("rule:<id>"). */ line?: string }
  | { id: "library"; label: string; appId: string };

export interface KindFailure {
  kind: FailureKind;
  /** ① What happened, in plain words. Never a code. */
  happened: string;
  /** ② What is safe: said only where it holds for every failure of this kind. */
  safe?: string;
  /** ③ The one thing to do. */
  todo?: string;
  /** The one fix Mini can make, when there is one. */
  fix?: KindFix;
  /** Trying the same thing again may work (so a caller's Try again is the right button). */
  retryHelps: boolean;
  /** The technical words, for Details: the code, the HTTP status and the system's own message. */
  details?: string;
  /** The kind was read from the error itself; false when it is only the caller's own words, shown as they are. */
  known: boolean;
}

export interface KindOptions {
  /** The caller can try the same thing again (a Try again button, or a toast's retry). */
  canRetry?: boolean;
  /** The caller tries again by itself until it works (ErrorState does for a lost link), so the words may say so. */
  autoRetry?: boolean;
}

// ---------------------------------------------------------------- reading the error

interface Read { code?: string; status?: number; message: string; detail?: Record<string, unknown>; network?: boolean }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function read(e: unknown): Read {
  if (e instanceof HostError) return { code: e.code, status: e.status, message: e.message ?? "", detail: isRecord(e.detail) ? e.detail : undefined };
  if (e instanceof TypeError) return { message: e.message, network: true };
  if (e instanceof Error) return { message: e.message };
  if (typeof e === "string") return { message: e };
  if (isRecord(e) && typeof e.code === "string") return { code: e.code, message: typeof e.message === "string" ? e.message : "", detail: isRecord(e.detail) ? e.detail : undefined };
  return { message: "" };
}

/**
 * The sentences the shell already says for an error (`explain` in api/client.ts, `humanError` in errors.ts), read back to
 * their kind. ErrorState is handed only those words by most pages, so this is how a card finds its kind without the error.
 * Each pattern is the start of one fixed sentence; text a host or an app wrote is never matched here.
 */
const SAID: [RegExp, FailureKind][] = [
  [/^Mini lost its (?:session with this computer|connection to the host)\b/, "session"],
  [/^Cannot reach Mini on this computer\b|^Mini cannot reach its host\b/, "host"],
  [/^That took too long\b/, "timeout"],
  [/^The request was declined\.$/, "declined"],
  [/^(?:The request expired before anyone answered it|That request expired)\b/, "expired"],
  [/^(?:You do not have permission to do that|You are not allowed to do that here)\.$/, "forbidden"],
  [/^A rule blocks this(?: action)?\b/, "rule"],
  [/^(?:This app is not allowed to do that|That permission has not been granted)\.$/, "grant"],
  [/^That (?:item )?no longer exists\b/, "notfound"],
  [/^The (?:portal|service on the other end) did not answer properly\b/, "upstream"],
  [/^The app failed\b/, "app"],
  [/^Something went wrong inside Mini\b/, "internal"],
];

/** The host's words for a model that is not there (no provider at all, or none by that name) or a key it lacks. */
const NO_MODEL = /no (?:model )?provider (?:is )?(?:configured|connected|named)\b|no model (?:is )?(?:configured|connected)\b/i;
const NO_KEY = /has no API key\b|invalid (?:x-)?api[ -]?key|incorrect api key/i;

/** Host or app words plain enough to be the headline: one or two short sentences, no code, path, stack or system number. */
export function plainEnough(s: string): boolean {
  const t = s.trim();
  if (!t || t.length > 180) return false;
  if (/\n|`|[{}<>]|\bat \S+:\d+|os error \d+|\berrno\b|^[A-Za-z]*Error\b|^[a-z]+(?:_[a-z]+)+$|\bE[A-Z]{3,}\b|\bHTTP \d{3}\b|^\d{3}\b|:\/\//.test(t)) return false;
  return /^[A-Z“"']/.test(t);
}

const sentence = (s: string) => { const t = s.trim(); return /[.!?”"]$/.test(t) ? t : `${t}.`; };

function detailsOf(r: Read): string | undefined {
  const head = [r.code, r.status ? `HTTP ${r.status}` : undefined].filter(Boolean).join(" · ");
  const msg = r.message.trim();
  if (!head && !msg) return undefined;
  return head && msg ? `${head}: ${msg}` : head || msg;
}

function kindOf(r: Read): FailureKind {
  if (r.detail?.reason === "sealed_locked") return "locked";
  // The system's words come first: a full disk arrives as `internal`, a lost portal as `upstream_error`.
  const said = classifyMessage(r.message);
  if (said === "storage") return "storage";
  // A portal 429 in the shell's own words (errors.ts `portalSlowDown`), which is what most pages hand ErrorState.
  if (said === "limit") return "rate";
  if (r.network) return "host";
  switch (r.code) {
    case "unauthenticated": return "session";
    case "forbidden": return "forbidden";
    case "denied_by_rule": return "rule";
    case "capability_not_granted": case "capability_not_declared": return "grant";
    case "request_denied": return "declined";
    case "request_expired": return "expired";
    case "not_found": return NO_MODEL.test(r.message) ? "model" : "notfound";
    case "conflict": return "conflict";
    case "timeout": return "timeout";
    case "unsupported_role": return "unsupported";
    case "worker_error": return "app";
    case "rate_limited": return "rate";
    case "invalid_input": return NO_MODEL.test(r.message) ? "model" : NO_KEY.test(r.message) ? "key" : "invalid";
    case "upstream_error": {
      const st = typeof r.detail?.status === "number" ? r.detail.status : typeof r.detail?.portalStatus === "number" ? r.detail.portalStatus : undefined;
      if (st === 429) return "rate";
      if ((st === 401 || st === 403) && typeof r.detail?.provider === "string") return "key";
      if (said) return said === "host" ? "host" : "offline";
      return "upstream";
    }
    case "internal":
      if (NO_MODEL.test(r.message)) return "model";
      if (NO_KEY.test(r.message)) return "key";
      return said === "host" ? "host" : said === "net" ? "offline" : "internal";
  }
  if (r.status === 429) return "rate";
  if (said) return said === "host" ? "host" : "offline";
  if (NO_MODEL.test(r.message)) return "model";
  if (NO_KEY.test(r.message)) return "key";
  if (!r.code) for (const [re, k] of SAID) if (re.test(r.message)) return k;
  return "unknown";
}

// ---------------------------------------------------------------- the catalogue

const RETRY: KindFix = { id: "retry", label: "Try again" };
const MODELS: KindFix = { id: "settings", label: "Open Models", section: "models" };

/** The kind's sentences. `own`: the host's or app's message when it is plain enough to say (the rule's own words, say). */
function words(kind: FailureKind, r: Read, o: KindOptions): Omit<KindFailure, "kind" | "details" | "known"> {
  const own = plainEnough(r.message) ? sentence(r.message) : undefined;
  const again = o.canRetry ? RETRY : undefined;
  switch (kind) {
    case "session": return {
      happened: "Mini lost its connection to its own host on this computer, so it could not do that.",
      safe: "Nothing was changed.",
      todo: "Reload the window to reconnect.",
      fix: { id: "reload", label: "Reload the window" }, retryHelps: false,
    };
    case "host": case "offline": {
      const happened = kind === "host" ? "Mini can’t reach its host on this computer." : "Mini can’t reach the internet or the service it needs.";
      // Where the caller tries again by itself, Pre-mended's words for a link that is down, so a toast and a card agree.
      if (o.autoRetry && o.canRetry) {
        const note = failureNote(kind === "host" ? "Mini cannot reach its host" : "Could not reach the portal", { canRetry: true });
        return { happened, safe: note?.safe, todo: note?.todo, fix: again, retryHelps: true };
      }
      const check = kind === "host" ? "Check that Mini is still running" : "Check your internet connection";
      return { happened, todo: o.canRetry ? `${check}, then try again.` : `${check}.`, fix: again, retryHelps: true };
    }
    case "storage": {
      const note = failureNote("no space left on device", { canRetry: !!o.canRetry });
      return {
        happened: "This computer’s disk is full, so Mini could not write what it needed to.",
        todo: note?.todo,
        fix: { id: "settings", label: "See what uses space", section: "diagnostics" }, retryHelps: false,
      };
    }
    case "locked": return { happened: "Mini is locked, so it could not do that.", safe: "Nothing was changed.", todo: "Unlock Mini, then try again.", retryHelps: false };
    case "timeout": return { happened: "That took too long, so Mini stopped waiting.", todo: "Try again.", fix: again, retryHelps: true };
    case "rate": {
      const ms = typeof r.detail?.retryAfterMs === "number" && r.detail.retryAfterMs > 0 ? r.detail.retryAfterMs : slowDownWait(r.message);
      const happened = "The service asked Mini to slow down for a moment.";
      // Where the caller counts the wait down and tries again by itself (ErrorState for a portal 429), Pre-mended's words.
      if (o.autoRetry && o.canRetry && ms) {
        const note = failureNote(portalSlowDown(ms), { canRetry: true });
        return { happened, safe: note?.safe, todo: note?.todo, fix: again, retryHelps: true };
      }
      return { happened, todo: ms ? `Wait ${waitWords(ms)}, then try again.` : "Wait a moment, then try again.", fix: again, retryHelps: true };
    }
    case "rule": return {
      happened: own ?? "A rule in Settings › Agent › Access blocks this.",
      safe: "Nothing was done.",
      todo: "You can see the rule in Settings › Agent › Access.",
      fix: { id: "settings", label: "Open agent access", section: "agent" }, retryHelps: false,
    };
    case "forbidden": return { happened: own ?? "You don’t have permission to do that here.", safe: "Nothing was changed.", todo: "Ask whoever manages this Mini or your organisation.", retryHelps: false };
    case "grant": {
      const app = typeof r.detail?.appId === "string" ? r.detail.appId : typeof r.detail?.app === "string" ? r.detail.app : undefined;
      return {
        happened: own ?? "This app isn’t allowed to do that.",
        safe: "Nothing was done.",
        todo: app ? "You can see what the app may do on its Library page." : "You can see what an app may do on its Library page.",
        fix: app ? { id: "library", label: "Open its Library page", appId: app } : undefined, retryHelps: false,
      };
    }
    case "declined": return { happened: "The request was declined.", safe: "Nothing was done.", retryHelps: false };
    case "expired": return { happened: "Nobody answered the request in time, so it expired.", safe: "Nothing was done.", todo: "Ask again.", fix: again, retryHelps: true };
    case "notfound": return { happened: own ?? "That no longer exists. It may have been removed.", todo: o.canRetry ? "Try again to load what is there now." : undefined, fix: again, retryHelps: true };
    case "conflict": return { happened: own ?? "Something changed this at the same time.", todo: "Try again with what is there now.", fix: again, retryHelps: true };
    case "invalid": return { happened: own ?? "Mini could not use what was given.", todo: "Check what you entered, then try again.", retryHelps: false };
    case "model": return { happened: "No model is connected, so the agent has nothing to answer with.", todo: "Connect one in Settings › Agent › Models.", fix: MODELS, retryHelps: false };
    case "key": return { happened: "The model provider refused Mini’s key, or there is no key for it.", todo: "Check the provider’s key in Settings › Agent › Models.", fix: MODELS, retryHelps: false };
    case "upstream": return { happened: "The service on the other end didn’t answer properly.", todo: "Try again in a moment.", fix: again, retryHelps: true };
    case "app": return { happened: "The app failed while running that.", todo: "Try again. If it keeps failing, the app may need an update.", fix: again, retryHelps: true };
    case "unsupported": return { happened: own ?? "This Mini can’t do that.", retryHelps: false };
    case "internal": return { happened: "Something inside Mini failed.", todo: "Try again.", fix: again, retryHelps: true };
    case "unknown": return { happened: own ?? "That didn’t work.", todo: o.canRetry ? "Try again." : undefined, fix: again, retryHelps: true };
  }
}

/** The plain sentences and the one fix for any error the shell meets (a HostError, a network TypeError, an Error, or the
 *  shell's own sentence for one). Never throws; an error it does not know keeps its own words when they are plain enough. */
export function kindFailure(e: unknown, o: KindOptions = {}): KindFailure {
  const r = read(e);
  const kind = kindOf(r);
  const w = words(kind, r, o);
  // Details hold what the headline does not say: the code and the system's words. The shell's own plain sentence for an
  // error (what most pages hand ErrorState) is not technical, so it is not repeated there.
  const msg = r.message.trim();
  const shellSaid = SAID.some(([re]) => re.test(msg)) && plainEnough(msg);
  const details = r.code || r.network ? detailsOf(r) : msg && w.happened !== sentence(msg) && !shellSaid ? msg : undefined;
  return { kind, ...w, details, known: kind !== "unknown" };
}

/** One line for a toast: what happened, what is safe, and the one thing to do (the fix is the toast's button). `lead`: what
 *  the caller was doing when it failed ("Could not remember that"), said first. */
export function kindLine(f: Pick<KindFailure, "happened" | "safe" | "todo">, lead?: string): string {
  const first = lead ? sentence(lead.trim().replace(/[:.\s]+$/, "")) : "";
  return [first, f.happened, f.safe, f.todo].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------- running a fix

/** How the shell runs a fix (other than retry, which the caller owns). Set once by the shell frame (state/kindToast.ts). */
export type KindFixRunner = (fix: Exclude<KindFix, { id: "retry" }>) => void;
let runner: KindFixRunner | null = null;
export function setKindFixRunner(r: KindFixRunner | null): void { runner = r; }

/** The runnable form of `fix`: retry runs the caller's `retry`; the others need the shell's runner. Undefined when it cannot run here. */
export function fixAction(fix: KindFix | undefined, retry?: () => unknown): { label: string; run: () => void } | undefined {
  if (!fix) return undefined;
  if (fix.id === "retry") return retry ? { label: fix.label, run: () => { void retry(); } } : undefined;
  const r = runner;
  return r ? { label: fix.label, run: () => r(fix) } : undefined;
}
