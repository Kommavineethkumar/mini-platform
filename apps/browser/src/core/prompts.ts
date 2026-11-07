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

export const PERMISSION_TTL_MS = 60_000;
export const DIALOG_TTL_MS = 60_000;
export const AUTH_TTL_MS = 120_000;
export const FILE_TTL_MS = 120_000;

export interface PermissionPrompt { kind: "permission"; requestId: string; wvId: string; tabId: string; origin: string; permission: string; at: number }
export interface AuthPrompt { kind: "auth"; requestId: string; wvId: string; tabId: string; host: string; realm: string; scheme: string; isProxy: boolean; at: number }
export type DialogKind = "alert" | "confirm" | "prompt" | "beforeunload";
export interface DialogPrompt { kind: "dialog"; requestId: string; wvId: string; tabId: string; dialog: DialogKind; message: string; defaultText: string; at: number }
export interface FilePrompt { kind: "file"; requestId: string; wvId: string; tabId: string; multiple: boolean; accept: string[]; at: number }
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
    return { kind: "permission", requestId, wvId: ctx.wvId, tabId: ctx.tabId, origin, permission, at: ctx.now };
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
/** Prompts whose answer the engine has already stopped waiting for. */
export const dropExpired = (q: Prompt[], now: number): Prompt[] => (q.some((p) => now - p.at >= ttlOf(p)) ? q.filter((p) => now - p.at < ttlOf(p)) : q);
export const dropPrompt = (q: Prompt[], requestId: string): Prompt[] => q.filter((p) => p.requestId !== requestId);
/** A tab that closed or moved to another site takes its questions with it. */
export const dropForTab = (q: Prompt[], tabId: string): Prompt[] => q.filter((p) => p.tabId !== tabId);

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

export function originLabel(origin: string): string {
  try { return new URL(origin).host.replace(/^www\./, "") || origin; } catch { return origin.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, ""); }
}

export type SitePerms = Record<string, Record<string, "allow" | "deny">>;
export const remembered = (p: SitePerms, origin: string, permission: string): "allow" | "deny" | null => p[origin]?.[permission] ?? null;
export function remember(p: SitePerms, origin: string, permission: string, decision: "allow" | "deny"): SitePerms {
  const keys = Object.keys(p);
  const base = keys.length > 200 && !p[origin] ? Object.fromEntries(keys.slice(-150).map((k) => [k, p[k]!])) : p;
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
