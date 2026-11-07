// Permission prompts and HTTP authentication asked by a page, shown in the Browser's own UI.
//
// The desktop host is expected to send these as `webview.event`s and take the answer through an op (see
// docs/CHANGE_REQUESTS.md, B6): `permission {id, requestId, permission, origin}` -> `permissionDecision {id, requestId, allow}`,
// and `authRequest {id, requestId, host, realm?}` -> `authRespond {id, requestId, username?, password?, cancel?}`.
// Everything here is validation and bookkeeping, so it can be tested without a window.

export interface PermissionPrompt { kind: "permission"; requestId: string; wvId: string; tabId: string; origin: string; permission: string; at: number }
export interface AuthPrompt { kind: "auth"; requestId: string; wvId: string; tabId: string; host: string; realm: string; at: number }
export type Prompt = PermissionPrompt | AuthPrompt;

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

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
    return { kind: "auth", requestId, wvId: ctx.wvId, tabId: ctx.tabId, host, realm: clip(e.realm, 200), at: ctx.now };
  }
  return null;
}

export const MAX_PROMPTS = 8;
export const addPrompt = (q: Prompt[], p: Prompt): Prompt[] => (q.some((x) => x.requestId === p.requestId) ? q : [...q, p].slice(-MAX_PROMPTS));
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
