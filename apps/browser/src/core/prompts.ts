// Questions a page asks, shown in the Browser's own UI: permissions, HTTP sign-in, JavaScript dialogs and file choosers.
//
// The engine sends these as `webview.event`s (CONTRACT § 3.1.1) and takes the answer through an op:
//   permission  {requestId, origin, permission}                 -> answerPermission {id, requestId, allow, remember?}
//   authRequest {requestId, host, realm?, scheme, isProxy}      -> answerAuth {id, requestId, username?, password?, cancel?}
//   dialog      {requestId, kind, message, defaultText?}        -> answerDialog {id, requestId, accept, text?}
//   fileChooser {requestId, multiple, accept[]}                 -> answerFileChooser {id, requestId, pick?|cancel?}
// Each goes unanswered for a while and then the engine decides for itself (60 s: denied / dismissed, 120 s: cancelled), so a
// prompt carries its own deadline and is dropped from the list when it passes. Everything here is validation and bookkeeping,
// so it can be tested without a window. A password typed into the sign-in dialog is never kept here.

import type { AskFrom } from "./askAnchor";

export const PERMISSION_TTL_MS = 60_000;
export const DIALOG_TTL_MS = 60_000;
export const AUTH_TTL_MS = 120_000;
export const FILE_TTL_MS = 120_000;

/** Set when an agent run is waiting for the person to answer this prompt: the prompt is kept alive for it and shown with the run's name. */
export interface Waiting { run: string; label: string; since: number }
/** Fields every prompt has. `agent` is set when the prompt came up on a tab an agent was driving. */
interface Base { requestId: string; wvId: string; tabId: string; at: number; agent?: boolean; waiting?: Waiting }
/**
 * `origin` is the origin the engine says asked: the frame's own origin (Chromium takes it from the asking frame's execution
 * context, WebView2 from the request's address), which can be an embedded frame from another site than the page. `top` is the
 * page's own origin when the engine reports it (none does in the event today; the Browser then uses the tab's address).
 * `includes` lists every permission one request covers when the engine asks for several at once (WebKitGTK: camera and
 * microphone); answering applies to all of them.
 */
export interface PermissionPrompt extends Base { kind: "permission"; origin: string; permission: string; top?: string; includes?: string[] }
export interface AuthPrompt extends Base { kind: "auth"; host: string; realm: string; scheme: string; isProxy: boolean }
export type DialogKind = "alert" | "confirm" | "prompt" | "beforeunload";
export interface DialogPrompt extends Base { kind: "dialog"; dialog: DialogKind; message: string; defaultText: string }
export interface FilePrompt extends Base { kind: "file"; multiple: boolean; accept: string[] }
export type Prompt = PermissionPrompt | AuthPrompt | DialogPrompt | FilePrompt;

export const ttlOf = (p: Pick<Prompt, "kind">): number => (p.kind === "auth" ? AUTH_TTL_MS : p.kind === "file" ? FILE_TTL_MS : p.kind === "dialog" ? DIALOG_TTL_MS : PERMISSION_TTL_MS);

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

const SCHEMES = ["basic", "digest", "ntlm", "negotiate", "other"];
const DIALOGS: DialogKind[] = ["alert", "confirm", "prompt", "beforeunload"];

export function parsePrompt(e: Record<string, unknown>, ctx: { wvId: string; tabId: string; now: number }): Prompt | null {
  const requestId = clip(e.requestId, 120);
  if (!requestId) return null;
  if (e.event === "permission") {
    const permission = clip(e.permission, 60);
    const origin = clip(e.origin ?? e.url, 300);
    if (!permission || !origin) return null;
    const top = clip(e.top ?? e.topOrigin, 300);
    const includes = Array.isArray(e.includes) ? [...new Set(e.includes.filter((x): x is string => typeof x === "string" && x.length > 0).map((x) => x.slice(0, 60)))].slice(0, 8) : [];
    return {
      kind: "permission", requestId, wvId: ctx.wvId, tabId: ctx.tabId, origin, permission, at: ctx.now,
      ...(top ? { top } : {}), ...(includes.length > 1 ? { includes: includes.includes(permission) ? includes : [permission, ...includes] } : {}),
    };
  }
  if (e.event === "authRequest") {
    const host = clip(e.host ?? e.url, 300);
    if (!host) return null;
    const scheme = typeof e.scheme === "string" && SCHEMES.includes(e.scheme) ? e.scheme : "basic";
    return { kind: "auth", requestId, wvId: ctx.wvId, tabId: ctx.tabId, host, realm: clip(e.realm, 200), scheme, isProxy: e.isProxy === true, at: ctx.now };
  }
  if (e.event === "dialog") {
    const dialog = DIALOGS.find((d) => d === e.kind);
    if (!dialog) return null;
    return { kind: "dialog", requestId, wvId: ctx.wvId, tabId: ctx.tabId, dialog, message: clip(e.message, 2000), defaultText: clip(e.defaultText, 2000), at: ctx.now };
  }
  if (e.event === "fileChooser") {
    const accept = Array.isArray(e.accept) ? e.accept.filter((a): a is string => typeof a === "string").map((a) => a.slice(0, 80)).slice(0, 20) : [];
    return { kind: "file", requestId, wvId: ctx.wvId, tabId: ctx.tabId, multiple: e.multiple === true, accept, at: ctx.now };
  }
  return null;
}

export const MAX_PROMPTS = 8;
export const addPrompt = (q: Prompt[], p: Prompt): Prompt[] => (q.some((x) => x.requestId === p.requestId) ? q : [...q, p].slice(-MAX_PROMPTS));
/** How long a prompt an agent run is waiting on for the person is kept (the length of a question inside a task, CONTRACT § 4). */
export const REARM_MAX_MS = 30 * 60_000;
/** The moment a prompt is dropped from the list: the engine's backstop, or, while a run waits for the person, up to REARM_MAX_MS from when the wait began. */
export const dueAt = (p: Prompt): number => (p.waiting ? Math.max(p.at + ttlOf(p), p.waiting.since + REARM_MAX_MS) : p.at + ttlOf(p));
/** Prompts that are over: the engine stopped waiting, unless an agent run is waiting for the person (then they are kept, re-armed). */
export const dropExpired = (q: Prompt[], now: number): Prompt[] => (q.some((p) => now >= dueAt(p)) ? q.filter((p) => now < dueAt(p)) : q);
/** True for prompts that pause the page's JavaScript until answered (alert, confirm, prompt, leave-page). */
export const isBlocking = (p: Pick<Prompt, "kind">): boolean => p.kind === "dialog";
export const dropPrompt = (q: Prompt[], requestId: string): Prompt[] => q.filter((p) => p.requestId !== requestId);
/** A tab that closed or moved to another site takes its questions with it: all of them, or those that `over` says nobody waits for. */
export const dropForTab = (q: Prompt[], tabId: string, over: (p: Prompt) => boolean = () => true): Prompt[] => {
  const left = q.filter((p) => p.tabId !== tabId || !over(p));
  return left.length === q.length ? q : left;
};

const PHRASES: Record<string, string> = {
  geolocation: "know your location",
  location: "know your location",
  camera: "use your camera",
  microphone: "use your microphone",
  notifications: "show notifications",
  clipboard: "see text you copy",
  "clipboard-read": "see text you copy",
  "clipboard-write": "put text on your clipboard",
  midi: "use your MIDI devices",
  "display-capture": "share your screen",
  screen: "share your screen",
};
export const permissionPhrase = (p: string) => PHRASES[p.toLowerCase()] ?? `use "${p.replace(/[-_]/g, " ")}"`;

/** Everything one request covers, in words: "use your camera and use your microphone" reads "use your camera and microphone". */
export function permissionsPhrase(p: Pick<PermissionPrompt, "permission" | "includes">): string {
  const all = p.includes && p.includes.length > 1 ? p.includes : [p.permission];
  const phrases = [...new Set(all.map(permissionPhrase))];
  if (phrases.length === 1) return phrases[0];
  // "use your camera" + "use your microphone" share the verb: say it once.
  const verb = /^use your /.test(phrases[0]) && phrases.every((x) => x.startsWith("use your ")) ? "use your " : "";
  const rest = phrases.map((x) => (verb ? x.slice(verb.length) : x));
  return verb + (rest.length === 2 ? `${rest[0]} and ${rest[1]}` : `${rest.slice(0, -1).join(", ")} and ${rest[rest.length - 1]}`);
}

/** What a request is kept under for the task: its permission, or every permission it covers ("camera+microphone"). */
export const permissionKey = (p: Pick<PermissionPrompt, "permission" | "includes">): string =>
  p.includes && p.includes.length > 1 ? [...p.includes].sort().join("+") : p.permission;

export function originLabel(origin: string): string {
  try { return new URL(origin).host.replace(/^www\./, "") || origin; } catch { return origin.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, ""); }
}

export type SitePerms = Record<string, Record<string, "allow" | "deny">>;
export const remembered = (p: SitePerms, origin: string, permission: string): "allow" | "deny" | null => p[origin]?.[permission] ?? null;
export function remember(p: SitePerms, origin: string, permission: string, decision: "allow" | "deny"): SitePerms {
  const keys = Object.keys(p);
  const base = keys.length > 200 && !p[origin] ? Object.fromEntries(keys.slice(-150).map((k) => [k, p[k]])) : p;
  return { ...base, [origin]: { ...base[origin], [permission]: decision } };
}
export function forget(p: SitePerms, origin: string): SitePerms { const { [origin]: _o, ...rest } = p; return rest; }
/** Take back one answer for a site (it is asked again next time). The site disappears from the list when it has none left. */
export function forgetOne(p: SitePerms, origin: string, permission: string): SitePerms {
  const cur = p[origin];
  if (!cur || !(permission in cur)) return p;
  const { [permission]: _x, ...left } = cur;
  if (Object.keys(left).length === 0) return forget(p, origin);
  return { ...p, [origin]: left };
}

// ---------------------------------------------------------------- Labs: Ask from where it asked (browse.html#ask-where)
//
// With `labsAskWhere` on, a permission is answered with one of three words instead of Allow / Block plus a remember box:
//   Allow once           this request only; the next request asks again (engines remember nothing: CONTRACT § 3.1.1).
//   Allow for this task  this tab, while it stays on the site it was on, and (on a tab an agent run drives) while that run drives it.
//   Don't allow          this request only. A lasting block is set from site information, never from the prompt.
// The engines have no time- or tab-scoped grant and no revoke op, so "for this task" lives here, in the Browser: the page is
// allowed once by the engine each time it asks again inside the task, and the Browser forgets the grant when the task ends.

/** Second-level labels under a country code that are sold as a suffix themselves (`example.co.uk`). Not the Public Suffix List. */
const SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "or", "ne", "go", "gob", "nic", "mil", "ltd", "plc", "sch", "nhs"]);

/**
 * The registrable part of a host (eTLD+1): `maps.example.com` → `example.com`, `news.bbc.co.uk` → `bbc.co.uk`. An approximation:
 * two labels, or three under a two-letter country code whose second level is a common public suffix. IP addresses, `localhost`
 * and single labels are returned as they are.
 */
export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
  if (!h || /^\[.*\]$/.test(h) || /^\d+(\.\d+){3}$/.test(h)) return h;
  const parts = h.split(".");
  if (parts.length <= 2) return h;
  const tld = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  const n = tld.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  return parts.slice(-n).join(".");
}

/** The site of an origin or address (its registrable domain), or "" for anything that is not a web address. */
export function siteOfAddress(originOrUrl: string): string {
  try {
    const u = new URL(originOrUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return registrableDomain(u.hostname);
  } catch { return ""; }
}

/** The milliseconds the card's Allow buttons ignore clicks after it appears, so a click meant for the page can't approve it. */
export const ASK_GUARD_MS = 600;

/**
 * When the request came from an embedded frame of another site than the page: that frame's site and the page's. The page is the
 * engine's `top` when it sent one, else the tab's address. Null when the asker is the page's own site (a subdomain counts as the
 * same site) or either is not a web address, so nothing extra is said.
 */
export function embeddedAsker(p: Pick<PermissionPrompt, "origin" | "top">, pageUrl?: string): { frame: string; page: string } | null {
  const frame = siteOfAddress(p.origin);
  const page = siteOfAddress(p.top || pageUrl || "");
  return frame && page && frame !== page ? { frame, page } : null;
}

/** The asking origin split for drawing: the part before the site, shown quietly, and the site itself, shown in bold. */
export function originParts(origin: string): { lead: string; site: string } {
  let host = "";
  try { host = new URL(origin).hostname.toLowerCase(); } catch { host = originLabel(origin); }
  const site = registrableDomain(host) || host || origin;
  const lead = host.endsWith(site) ? host.slice(0, host.length - site.length).replace(/^www\./, "") : "";
  return { lead, site };
}

export type TaskDecision = "allow" | "deny";
/**
 * One answer given for the task: `site` is the site the tab was on when it was given (the task ends when the tab leaves it), `run`
 * the agent run driving the tab then (the task ends when that run stops driving it). Only "allow" is ever applied; a "deny" is kept
 * so site information can offer to make it lasting.
 */
export interface TaskAnswer { tabId: string; origin: string; permission: string; site: string; run?: string; decision: TaskDecision; at: number; from?: AskFrom }
export type TaskAnswers = readonly TaskAnswer[];
/** The tab facts a task answer is checked against. */
export interface TaskTab { id: string; url: string; agent?: boolean; run?: { id: string } }

export const MAX_TASK_ANSWERS = 100;
const sameKey = (a: Pick<TaskAnswer, "tabId" | "origin" | "permission">, b: Pick<TaskAnswer, "tabId" | "origin" | "permission">) =>
  a.tabId === b.tabId && a.origin === b.origin && a.permission === b.permission;

/** The task an answer given now on this tab belongs to. Null when the tab is on no web site (nothing to scope it to). */
export function taskScope(tab: TaskTab): { site: string; run?: string } | null {
  const site = siteOfAddress(tab.url);
  if (!site) return null;
  return tab.agent && tab.run?.id ? { site, run: tab.run.id } : { site };
}

/** Keep an answer for the task (replacing an earlier one for the same tab, origin and permission). `from` is where it asked from. */
export function answerForTask(a: TaskAnswers, tab: TaskTab, origin: string, permission: string, decision: TaskDecision, now: number, from?: AskFrom): TaskAnswers {
  const scope = taskScope(tab);
  if (!scope) return a;
  const next: TaskAnswer = { tabId: tab.id, origin, permission, site: scope.site, ...(scope.run ? { run: scope.run } : {}), decision, at: now, ...(from ? { from } : {}) };
  return [...a.filter((x) => !sameKey(x, next)), next].slice(-MAX_TASK_ANSWERS);
}

/** True while an answer's task is still going on this tab: same site, and the same agent run driving it (or none, for the person's own). */
export function inTask(x: TaskAnswer, tab: TaskTab): boolean {
  if (x.tabId !== tab.id || siteOfAddress(tab.url) !== x.site) return false;
  return x.run ? !!tab.agent && tab.run?.id === x.run : !tab.agent;
}

/** The task's "allow" for this request, if the person gave one and the task is still going. */
export const taskAllows = (a: TaskAnswers, tab: TaskTab, origin: string, permission: string): boolean =>
  a.some((x) => x.decision === "allow" && x.origin === origin && x.permission === permission && inTask(x, tab));

/** Answers whose task has ended: the tab closed, moved to another site, or the run that drove it let go. Same array when nothing ended. */
export function endTasks(a: TaskAnswers, tabs: readonly TaskTab[]): TaskAnswers {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const keep = a.filter((x) => { const t = byId.get(x.tabId); return !!t && inTask(x, t); });
  return keep.length === a.length ? a : keep;
}

/** Take one answer back (site information's Stop). */
export const dropTaskAnswer = (a: TaskAnswers, tabId: string, origin: string, permission: string): TaskAnswers =>
  a.some((x) => sameKey(x, { tabId, origin, permission })) ? a.filter((x) => !sameKey(x, { tabId, origin, permission })) : a;

/**
 * Round eighteen: an Allow once, listed in site information with where it asked from. It applies to nothing (the engine already
 * answered that one request, and has no revoke): it is only shown, from the yes until the tab navigates (same-document moves
 * included), the same life the mark it leaves on the button has. `url` is the tab's address when the yes was given.
 */
export interface OnceAnswer { tabId: string; url: string; origin: string; permission: string; at: number; from?: AskFrom }
export type OnceAnswers = readonly OnceAnswer[];

/** Note an Allow once (replacing an earlier one for the same tab, origin and permission). Nothing for a tab on no web site. */
export function answerOnce(a: OnceAnswers, tab: TaskTab, origin: string, permission: string, now: number, from?: AskFrom): OnceAnswers {
  if (!siteOfAddress(tab.url)) return a;
  const next: OnceAnswer = { tabId: tab.id, url: tab.url, origin, permission, at: now, ...(from ? { from } : {}) };
  return [...a.filter((x) => !sameKey(x, next)), next].slice(-MAX_TASK_ANSWERS);
}

/** Allow once answers whose page is gone: the tab closed or its address changed. Same array when none is. */
export function endOnce(a: OnceAnswers, tabs: readonly Pick<TaskTab, "id" | "url">[]): OnceAnswers {
  if (a.length === 0) return a;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  const keep = a.filter((x) => byId.get(x.tabId) === x.url);
  return keep.length === a.length ? a : keep;
}
