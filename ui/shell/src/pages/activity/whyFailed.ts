// Pre-mended in Activity (design hub settings.html#premended; FLOWS.md STA-14, STA-17 and STA-21, whose last steps land in
// Activity). A failed action's row keeps the host's error in `detail.error` (crates/mini-host/src/dispatch.rs, `log_invoke`
// with result "error"), and until now the event sheet showed only "Failed" and that error as raw JSON. Here the same error is
// read the way the shell's error cards read it (kindFailures.ts `kindFailure`), and said again as a record: what happened,
// what is safe where that is true for every failure of the kind, and the one thing the person can do now.
//
// The words are in the past tense because the row is a record, often of something the agent or an app did, not a thing
// the person just tried. So there is never a Try again: running an action again from its log would be the person doing
// what someone else asked for. The one fix only opens a page (Settings at the section that decides, or an app's Library
// page); the person makes any change there. Nothing here changes a rule, a grant, a mode or a setting.
//
// Pure: no preact, no store, no api.
import type { ActivityEvent } from "@mini/types";
import { kindFailure, plainEnough, type FailureKind } from "../common/kindFailures";

/** The one fix: a page to open. Never a retry. */
export type PastFix =
  | { label: string; page: "settings"; params: { section: string } }
  | { label: string; page: "library"; params: { appId: string } };

export interface WhyFailed {
  kind: FailureKind;
  /** ① What happened, said as a record. */
  happened: string;
  /** ② What is safe, only where it holds for every failure of the kind. */
  safe?: string;
  /** ③ The one thing the person can do now, when there is one. */
  todo?: string;
  fix?: PastFix;
  /** The code and the host's or app's own words, for Details. */
  details?: string;
  tone: "error" | "warn" | "blocked";
  /** A shorter result for the list than "Failed", where "Failed" would be wrong (Mini refused it while locked). */
  pill?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sentence = (s: string) => { const t = s.trim(); return /[.!?”"]$/.test(t) ? t : `${t}.`; };

/** The error a failed row kept, when it kept one the shell can read. */
function keptError(e: ActivityEvent): Record<string, unknown> | undefined {
  if (e.result !== "error") return undefined;
  const err = isRecord(e.detail) ? e.detail.error : undefined;
  return isRecord(err) && (typeof err.code === "string" || typeof err.message === "string") ? err : undefined;
}

/** The app the row is about: the event's own app, or the one the error names. */
function appOf(e: ActivityEvent, err: Record<string, unknown>): string | undefined {
  const d = isRecord(err.detail) ? err.detail : {};
  const named = typeof d.appId === "string" ? d.appId : typeof d.app === "string" ? d.app : undefined;
  return named ?? e.appId;
}

const MODELS: PastFix = { label: "Open Models", page: "settings", params: { section: "models" } };

/**
 * What a failed row says on its sheet, or undefined when the row did not fail or kept no error Mini can read (the sheet then
 * shows only what it showed before). A refusal the Trust ledger can name (STA-07, STA-08) is the DenialCard's, not this.
 */
export function whyFailed(e: ActivityEvent): WhyFailed | undefined {
  const err = keptError(e);
  if (!err) return undefined;
  const message = typeof err.message === "string" ? err.message : "";
  // A kept error with no code is read by its words alone, as the shell reads its own sentences.
  const f = kindFailure(typeof err.code === "string" ? err : message);
  // The host's or app's own words, when they are plain enough to lead (they are theirs, so they stay as they were said).
  const own = plainEnough(message) ? sentence(message) : undefined;
  const app = appOf(e, err);
  const library = (label: string): PastFix | undefined => (app ? { label, page: "library", params: { appId: app } } : undefined);
  const base = { kind: f.kind, details: f.details };
  switch (f.kind) {
    case "locked": return {
      ...base, tone: "blocked", pill: "Refused",
      happened: "Mini was locked, so it refused this. Sealed content opens only while Mini is unlocked.",
      safe: "Mini kept sealed content closed.",
      todo: "If it was meant to run, ask for it again now that Mini is unlocked.",
    };
    case "session": return { ...base, tone: "error", happened: "Mini had lost its connection to its own host on this computer, so this did not finish.", todo: "Nothing to do here. Mini is connected again." };
    case "host": return { ...base, tone: "error", happened: "Mini could not reach its host on this computer, so this did not finish.", todo: "If it keeps happening, check that Mini is still running." };
    case "offline": return { ...base, tone: "error", happened: "Mini could not reach the internet or the service it needed, so this did not finish.", todo: "If it keeps happening, check your internet connection." };
    case "storage": return {
      ...base, tone: "error",
      happened: "This computer’s disk was full, so Mini could not write what this needed.",
      todo: "Free some space on this computer.",
      fix: { label: "See what uses space", page: "settings", params: { section: "diagnostics" } },
    };
    case "timeout": return { ...base, tone: "error", happened: "This took too long, so Mini stopped waiting for it." };
    case "rate": return { ...base, tone: "warn", happened: "The service asked Mini to slow down, so this did not run.", todo: "Wait a little before asking for it again." };
    case "rule": return {
      ...base, tone: "blocked",
      happened: own ?? "A rule in Settings › Agent › Access blocked this.",
      safe: "Mini did not let it through.",
      todo: "You can see the rule in Settings › Agent › Access.",
      fix: { label: "Open agent access", page: "settings", params: { section: "agent" } },
    };
    case "forbidden": return { ...base, tone: "blocked", happened: own ?? "This was not allowed here.", safe: "Mini did not let it through.", todo: "Ask whoever manages this Mini or your organisation." };
    case "grant": return {
      ...base, tone: "blocked",
      happened: own ?? "The app was not allowed to do this.",
      safe: "Mini did not let the app use what it was not allowed.",
      todo: "You can see what the app may do on its Library page.",
      fix: library("Open its Library page"),
    };
    case "declined": return { ...base, tone: "blocked", happened: "The request for this was declined, so it did not run." };
    case "expired": return { ...base, tone: "blocked", happened: "Nobody answered the request for this in time, so it expired and did not run.", todo: "If it is still needed, it can be asked for again." };
    case "notfound": return { ...base, tone: "error", happened: own ?? "What this needed no longer existed." };
    case "conflict": return { ...base, tone: "error", happened: own ?? "Something else changed the same thing at the same time." };
    case "invalid": return { ...base, tone: "error", happened: own ?? "The app could not use what it was given." };
    case "model": return {
      ...base, tone: "error",
      happened: "No model was connected, so the agent had nothing to answer with.",
      safe: "Nothing was sent to a model.",
      todo: "Connect one in Settings › Agent › Models.", fix: MODELS,
    };
    case "key": return {
      ...base, tone: "error",
      happened: "The model provider refused Mini’s key, or there was no key for it.",
      todo: "Check the provider’s key in Settings › Agent › Models.", fix: MODELS,
    };
    case "upstream": return { ...base, tone: "error", happened: "The service on the other end did not answer properly." };
    case "app": return {
      ...base, tone: "error",
      happened: "The app failed while running this.",
      todo: "If it keeps failing, the app may need an update. Its Library page shows updates.",
      fix: library("Open its Library page"),
    };
    case "unsupported": return { ...base, tone: "error", happened: own ?? "This Mini can’t do that." };
    case "internal": return { ...base, tone: "error", happened: "Something inside Mini failed while running this." };
    case "unknown": return { ...base, tone: "error", happened: own ?? "This did not finish, and what failed did not say why in plain words." };
  }
}

/** The list's result word for a row: "Refused" where Mini refused it, else undefined (the row keeps its own). */
export function failedPill(e: ActivityEvent): string | undefined {
  return whyFailed(e)?.pill;
}
