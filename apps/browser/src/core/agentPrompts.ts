// What an agent may do about a page's prompt (JavaScript dialog, permission, HTTP sign-in, file chooser), as pure rules.
//
// The page's words (dialog text, origin, realm …) are untrusted data; the rules here never look at them, only at the kind.
//
//   alert                           the agent may accept it (nothing to decide)               browser.prompt.dismiss.v1 (no approval)
//   confirm / prompt / beforeunload the agent may answer; the effect is external, so the      browser.prompt.answer.v1 (external:
//                                   dispatcher mode applies and the person may be asked        Ask mode asks, with the text on the card)
//   permission                      the agent may only DENY; allowing needs the person
//   HTTP sign-in                    cancel, a vault fill (the vault asks the person per use) or hand off to the person
//   file chooser                    cancel or hand off; the agent never picks files
import { isBlocking, type Prompt } from "./prompts";

export type ViewKind = "alert" | "confirm" | "prompt" | "beforeunload" | "permission" | "auth" | "file";
export interface Login { id: string; title: string; username?: string }

/** A pending prompt as the agent sees it. Strings that came from the page are `message`, `defaultText`, `origin`, `realm`, `host`, `accept`. */
export interface PromptView {
  id: string; tabId: string; kind: ViewKind; blocking: boolean;
  message?: string; defaultText?: string;
  origin?: string; permission?: string;
  host?: string; realm?: string; scheme?: string; isProxy?: boolean; logins?: Login[];
  multiple?: boolean; accept?: string[];
  /** An agent run asked the person to answer it; the agent waits with ask_user. */
  waitingForPerson?: boolean;
  /** Fixed guidance (never page text): what the agent may do about it. */
  howTo: string;
}

const HOW: Record<ViewKind, string> = {
  alert: "Read it, then close it with browser.prompt.dismiss.v1 (it only says OK).",
  confirm: "Decide with browser.prompt.answer.v1 {accept: true|false}; the person may be asked first. Or hand it over: browser.prompt.dismiss.v1 {handOff: true}, then ask_user with waitFor.",
  prompt: "Answer with browser.prompt.answer.v1 {accept: true, text} or {accept: false}; the person may be asked first. Or hand it over: browser.prompt.dismiss.v1 {handOff: true}, then ask_user with waitFor.",
  beforeunload: "Leaving loses unsaved changes. browser.prompt.answer.v1 {accept: true} leaves (the person may be asked first), {accept: false} stays.",
  permission: "You may only block it: browser.prompt.dismiss.v1. Allowing needs the person: browser.prompt.dismiss.v1 {handOff: true}, then ask_user with waitFor.",
  auth: "Cancel it with browser.prompt.dismiss.v1, sign in from the vault with browser.prompt.answer.v1 {vaultItemId} (the person approves each use), or hand it over with {handOff: true} and ask_user with waitFor. Never ask for a password in chat.",
  file: "You cannot choose files. Cancel it with browser.prompt.dismiss.v1, or hand it over with {handOff: true} and ask_user with waitFor.",
};

export const viewKindOf = (p: Prompt): ViewKind => (p.kind === "dialog" ? p.dialog : p.kind);

export function promptView(p: Prompt, logins?: Login[]): PromptView {
  const kind = viewKindOf(p);
  const base: PromptView = { id: p.requestId, tabId: p.tabId, kind, blocking: isBlocking(p), howTo: HOW[kind], ...(p.waiting ? { waitingForPerson: true } : {}) };
  switch (p.kind) {
    case "dialog": return { ...base, message: p.message, ...(p.dialog === "prompt" ? { defaultText: p.defaultText } : {}) };
    case "permission": return { ...base, origin: p.origin, permission: p.permission };
    case "auth": return { ...base, host: p.host, ...(p.realm ? { realm: p.realm } : {}), scheme: p.scheme, isProxy: p.isProxy, ...(logins?.length ? { logins } : {}) };
    case "file": return { ...base, multiple: p.multiple, accept: p.accept };
  }
}

/** Everything in the views that a page chose, for the injection scan. */
export const pageWords = (v: readonly PromptView[]): string[] => v.flatMap((x) => [x.message, x.defaultText, x.origin, x.host, x.realm, ...(x.accept ?? [])].filter((s): s is string => !!s));

// ---------------------------------------------------------------- the rules

export type Decision =
  | { do: "dialog"; accept: boolean; text?: string }
  | { do: "permission"; allow: false }
  | { do: "auth-cancel" }
  | { do: "auth-vault"; itemId: string }
  | { do: "file-cancel" }
  /** Leave it to the person: keep the prompt alive and show it with the run's name. `refused` is set when the agent asked for something it may not do. */
  | { do: "handoff"; refused?: string }
  | { do: "refuse"; code: "invalid_input" | "forbidden"; message: string };

export interface AnswerArgs { accept?: unknown; text?: unknown; allow?: unknown; cancel?: unknown; vaultItemId?: unknown; handOff?: unknown }
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const bad = (message: string): Decision => ({ do: "refuse", code: "invalid_input", message });

/** `browser.prompt.answer.v1`: any answer the rules allow. */
export function decideAnswer(p: Prompt, a: AnswerArgs): Decision {
  switch (p.kind) {
    case "dialog": {
      const accept = bool(a.accept);
      if (accept === undefined) return bad("accept is required for a dialog: true to press OK / Continue / Leave, false to cancel / stay.");
      if (p.dialog === "alert") return { do: "dialog", accept: true };
      const text = typeof a.text === "string" ? a.text.slice(0, 2000) : undefined;
      return { do: "dialog", accept, ...(p.dialog === "prompt" && accept && text !== undefined ? { text } : {}) };
    }
    case "permission": {
      const allow = bool(a.allow);
      if (allow === undefined) return bad("allow is required for a permission request: false blocks it.");
      return allow ? { do: "handoff", refused: "The agent cannot allow a permission on its own. It is the person's to allow, for this task only." } : { do: "permission", allow: false };
    }
    case "auth": {
      if (typeof a.vaultItemId === "string" && a.vaultItemId.trim()) return { do: "auth-vault", itemId: a.vaultItemId.trim().slice(0, 120) };
      if (a.cancel === true) return { do: "auth-cancel" };
      return bad("Give vaultItemId (a login from the prompt's logins, the person approves each use) or cancel: true. The agent never types a password.");
    }
    case "file":
      if (a.cancel === true) return { do: "file-cancel" };
      return { do: "handoff", refused: "The agent never chooses files. Cancel the request, or let the person choose." };
  }
}

/** `browser.prompt.dismiss.v1`: only the safe answers (the ones the engine itself gives when nobody answers, plus OK on an alert), or a hand-off. */
export function decideDismiss(p: Prompt, a: { handOff?: unknown }): Decision {
  if (a.handOff === true) return { do: "handoff" };
  switch (p.kind) {
    case "dialog":
      if (p.dialog === "alert") return { do: "dialog", accept: true };
      return { do: "refuse", code: "forbidden", message: `A ${p.dialog === "beforeunload" ? "leave-page" : p.dialog} dialog is a decision: answer it with browser.prompt.answer.v1 (the person may be asked first), or hand it over with handOff: true.` };
    case "permission": return { do: "permission", allow: false };
    case "auth": return { do: "auth-cancel" };
    case "file": return { do: "file-cancel" };
  }
}

// ---------------------------------------------------------------- per-run permits (the person's yes, kept for the task)

/** The person allowed a permission an agent run had handed over, after the engine had already given up on it: the page is allowed when it asks again. */
export type Permits = Readonly<Record<string, number>>;
export const PERMIT_MS = 15 * 60_000;
export const permitKey = (tabId: string, origin: string, permission: string) => `${tabId}|${origin}|${permission}`;
export const grantPermit = (p: Permits, key: string, now: number): Permits => ({ ...Object.fromEntries(Object.entries(p).filter(([, at]) => now - at < PERMIT_MS)), [key]: now });
export const hasPermit = (p: Permits, key: string, now: number): boolean => typeof p[key] === "number" && now - p[key]! < PERMIT_MS;
