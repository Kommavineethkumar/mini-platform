// Account connection helpers (pure, unit tested).
import { platformKind, type PlatformKind } from "@mini/kit";
import { PERSONAL_ACCOUNT_ID } from "@mini/types/workspace";

export interface InviteParts { portalUrl?: string; token: string }

/** Accept a bare token, an https invite link (?token=...), a mini:// link (?portal=...&token=...), or the whole message one came in. */
export function parseInvite(input: string): InviteParts | undefined {
  const s = input.trim();
  if (!s) return undefined;
  return /\s/.test(s) ? parseMessage(s)?.invite : parseOne(s);
}

/** What typed or pasted text puts in the form: of a whole message only the invite stays in the field, so it can be read, and the
    portal's address goes in its own. */
export function inviteFields(text: string): { invite: string; portal?: string } {
  const portal = parseInvite(text)?.portalUrl, word = /\s/.test(text.trim()) ? parseMessage(text.trim())?.word : undefined;
  return { invite: word ?? text, ...(portal ? { portal } : {}) };
}

/** The first link in a message that is an invite. Without one, a code (a long word with letters and digits, which no plain word is)
    and the address written beside it. */
function parseMessage(s: string): { word: string; invite: InviteParts } | undefined {
  const words = s.split(/\s+/).map((w) => w.replace(/^[<("'“‘[]+|[>)"'”’\].,;:!?]+$/g, "")).filter(Boolean);
  const links = words.filter((w) => /^[a-z][a-z0-9+.-]*:\/\//i.test(w));
  for (const w of links) {
    const found = parseOne(w);
    // A link to a place on some page (`#pricing`) reads as one too.
    if (found && /^[A-Za-z0-9_\-.~]+$/.test(found.token)) return { word: w, invite: found };
  }
  const codes = [...new Set(words.filter((w) => /^[A-Za-z0-9_-]{32,}$/.test(w) && /\d/.test(w) && /[A-Za-z]/.test(w)))];
  const portalUrl = links.map((w) => (/^https?:/i.test(w) ? normalisePortalUrl(w) : undefined)).find(Boolean);
  return codes.length === 1 ? { word: codes[0], invite: { ...(portalUrl ? { portalUrl } : {}), token: codes[0] } } : undefined;
}

function parseOne(s: string): InviteParts | undefined {
  if (/^[A-Za-z0-9_\-.~]{16,}$/.test(s) && !s.includes("://")) return { token: s };
  try {
    const u = new URL(s);
    const token = u.searchParams.get("token") ?? u.searchParams.get("invite") ?? u.hash.replace(/^#\/?(?:invite|join)\/?/, "").split(/[?&]/)[0] ?? "";
    const pathTok = u.pathname.match(/\/(?:invite|invites|join)\/([^/]+)/)?.[1];
    const t = token || pathTok;
    if (!t) return undefined;
    const portal = u.searchParams.get("portal") ?? (u.protocol === "http:" || u.protocol === "https:" ? u.origin : undefined);
    return { portalUrl: portal ?? undefined, token: decodeURIComponent(t) };
  } catch {
    return undefined;
  }
}

/** Normalise a portal address typed by a person: add https:// (http:// for localhost), drop paths and trailing slashes. */
export function normalisePortalUrl(input: string): string | undefined {
  let s = input.trim();
  if (!s) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `${/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(s) ? "http" : "https"}://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    if (!u.hostname) return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

/** Loopback IP literals accepted by the local portal listener, including expanded IPv6. */
export function isLoopbackIp(host: string): boolean {
  if (host.startsWith("[")) {
    try { return new URL(`http://${host}`).hostname === "[::1]"; } catch { return false; }
  }
  const octets = host.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every((v) => /^(0|[1-9]\d{0,2})$/.test(v) && Number(v) <= 255);
}

/** Create registers without an invite and can use a setup code for the first operator. */
export interface ConnectForm { mode: "signin" | "invite" | "create" | "recover"; portal: string; email: string; password: string; name: string; invite: string; setupCode?: string; recoveryCode?: string }

/** A form another place asks for ({join: "invite", n}); `key` tells one opening from the next. */
export function joinFrom(params: Record<string, unknown> | undefined): { mode: "signin" | "invite"; key: string } | null {
  const mode = params?.join;
  if (mode !== "invite" && mode !== "signin") return null;
  return { mode, key: `${mode}|${typeof params?.n === "number" ? params.n : ""}` };
}

export function validateConnect(f: ConnectForm): Partial<Record<keyof ConnectForm, string>> {
  const e: Partial<Record<keyof ConnectForm, string>> = {};
  const inv = f.mode === "invite" ? parseInvite(f.invite) : undefined;
  if (f.mode === "invite" && !inv) e.invite = "Paste the invite link or code you were sent.";
  const portal = normalisePortalUrl(f.portal);
  if (!portal && !inv?.portalUrl) e.portal = "Enter the portal address, like acme.mini.host.";
  if (((f.mode === "create" && f.setupCode?.trim()) || f.mode === "recover") && portal?.startsWith("http://")) {
    const { hostname } = new URL(portal);
    if (hostname !== "localhost" && !isLoopbackIp(hostname)) e.portal = f.mode === "recover"
      ? "Use your portal’s HTTPS address for account recovery."
      : "Use your portal’s HTTPS address to register its first operator.";
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = "Enter your email address.";
  const registering = f.mode !== "signin";
  if (f.password.length < (registering ? 8 : 1)) e.password = registering ? "Use at least 8 characters." : "Enter your password.";
  if ((f.mode === "create" || f.mode === "invite") && !f.name.trim()) e.name = "Enter your name.";
  if (f.mode === "recover" && !f.recoveryCode?.trim()) e.recoveryCode = "Enter the recovery code.";
  return e;
}

/** Body for POST /api/v1/accounts. */
export function connectBody(f: ConnectForm) {
  const inv = f.mode === "invite" ? parseInvite(f.invite) : undefined;
  const portalUrl = normalisePortalUrl(f.portal) ?? inv?.portalUrl ?? "";
  const base = { portalUrl, email: f.email.trim(), password: f.password };
  if (f.mode === "recover") return { ...base, recoveryCode: f.recoveryCode?.trim() };
  if (f.mode === "create") {
    const setupCode = f.setupCode?.trim();
    return { ...base, name: f.name.trim(), register: true, ...(setupCode ? { setupCode } : {}) };
  }
  return inv ? { ...base, inviteToken: inv.token, name: f.name.trim() } : base;
}

/** Label of the main button for a connect form. */
export const connectLabel = (mode: ConnectForm["mode"], busy = false): string =>
  busy ? "Connecting…" : mode === "invite" ? "Join and register" : mode === "create" ? "Create account" : mode === "recover" ? "Reset password and sign in" : "Sign in";

/** Toast shown after connecting. */
export const connectDoneText = (mode: ConnectForm["mode"]): string => (mode === "invite" ? "You joined the organisation" : mode === "create" ? "Account created" : "Signed in");

/**
 * How an account's status reads in Settings. `pending_approval` is a device an administrator has not approved yet: it is signed in, so
 * it is not an error and not "offline", but nothing of the organisation is shown until it is approved.
 */
export function accountStatus(status: string): { label: string; kind: "ok" | "warn"; hint?: string } {
  switch (status) {
    case "connected":
    case "online": return { label: status === "online" ? "Online" : "Connected", kind: "ok" };
    case "pending_approval": return { label: "Waiting for approval", kind: "warn", hint: "An administrator of this organisation has to approve this computer before you see its workspaces, policy and apps. You are signed in; this page updates when they do." };
    case "signed_out": return { label: "Signed out", kind: "warn", hint: "Sign in again to keep using this organisation's workspaces." };
    case "offline": return { label: "Offline", kind: "warn" };
    default: return { label: status ? status[0].toUpperCase() + status.slice(1).replace(/_/g, " ") : "Unknown", kind: "warn" };
  }
}

// ---------------------------------------------------------------- sign out everywhere else
// `POST /me/sessions/revoke-others` on the account's portal (docs/PORTAL_API.md § Auth and me). Changing the password is
// further down (`validatePasswordChange`), through the host's own endpoint.

/** Whether the person can end this account's other sessions from here: signed in, and not Mini's own account. */
export const canChangeSessions = (a: { id: string; status?: string }): boolean =>
  a.id !== PERSONAL_ACCOUNT_ID && a.status !== "signed_out" && a.status !== "pending_approval";

const places = (n: number): string => `${n} other ${n === 1 ? "place" : "places"}`;

/** Toast after signing out everywhere else; `n` is how many sessions the portal ended. */
export const signedOutElsewhereText = (n: number | undefined): string =>
  typeof n !== "number" ? "Signed out everywhere else." : n === 0 ? "You were not signed in anywhere else." : `Signed out in ${places(n)}.`;

interface Refusal { code?: unknown; message?: unknown; detail?: unknown }
const refusalOf = (e: unknown): Refusal | undefined => (e && typeof e === "object" && typeof (e as Refusal).code === "string" ? (e as Refusal) : undefined);
const detailOf = (r: Refusal): { code?: unknown; retryAfterSec?: unknown; retryAfterMs?: unknown } => (r.detail && typeof r.detail === "object" ? r.detail : {});
function waitText(r: Refusal): string {
  const d = detailOf(r);
  const secs = typeof d.retryAfterSec === "number" ? d.retryAfterSec : typeof d.retryAfterMs === "number" ? Math.ceil(d.retryAfterMs / 1000) : 0;
  if (secs <= 0) return "Wait a little";
  const mins = Math.ceil(secs / 60);
  return secs < 60 ? `Wait ${secs} ${secs === 1 ? "second" : "seconds"}` : `Wait ${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

/** Why "Sign out everywhere else" did not go through. */
export function signOutElsewhereError(e: unknown): string {
  const r = refusalOf(e);
  if (!r || r.code === "upstream_error" || r.code === "timeout" || r.code === "internal")
    return "Mini could not reach the portal, so it cannot tell whether the other places were signed out. Try again.";
  if (detailOf(r).code === "device_pending") return "This computer is waiting for approval by an administrator. Nothing was changed.";
  switch (r.code) {
    case "rate_limited": return `Too many attempts. ${waitText(r)}, then try again. Nothing was changed.`;
    case "unauthenticated": return "This computer is signed out of the portal. Nothing was changed. Sign in to the portal again, then try again.";
    case "not_found": return "This portal cannot sign out other places from here yet. Nothing was changed.";
    default: return `${typeof r.message === "string" && r.message ? r.message : "The portal refused."} Nothing was changed.`;
  }
}

// ---------------------------------------------------------------- the demo organisation (FLOWS.md SET-42)
// `mini portal --seed-demo` builds the Acme demo org (crates/mini-portal/src/seed.rs) and prints its one-time passwords in the
// terminal. Mini never starts it or reads those passwords: Settings › Accounts shows the command and opens the usual sign-in
// with the demo address and admin filled in. The demo listens on 7421 so it does not collide with a local portal on 7420.

/** Where the demo portal listens: the port in `DEMO_COMMAND`. */
export const DEMO_PORTAL_URL = "http://127.0.0.1:7421";
/** The demo's operator account (`admin@` + `DEMO_DOMAIN` in seed.rs). */
export const DEMO_ADMIN_EMAIL = "admin@acme.test";
/**
 * Its own data folder, so the demo never mixes with a real portal's data. Neither Command Prompt nor Windows PowerShell turns `~` into the
 * home folder for a program (the folder would really be called "~"), so on Windows it is a folder where the terminal is.
 */
export const demoCommand = (platform: PlatformKind = platformKind()): string =>
  `mini portal --data ${platform === "windows" ? "mini-demo-portal" : "~/mini-demo-portal"} --listen 127.0.0.1:7421 --seed-demo`;
export const DEMO_COMMAND = demoCommand();

/** The sign-in form, filled in for the demo admin. The password is the one the terminal printed; it is never filled in. */
export const demoConnectInitial = (): Partial<ConnectForm> => ({ mode: "signin", portal: DEMO_PORTAL_URL, email: DEMO_ADMIN_EMAIL, password: "" });

/** The portal's new-password length rule (crates/mini-portal `hash_password`): 8 to 256 characters. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 256;

/** What is wrong with a change-password form before it is sent, per field; empty when it can be sent. */
export function validatePasswordChange(f: { current: string; next: string; confirm: string }): Partial<Record<"current" | "next" | "confirm", string>> {
  const errs: Partial<Record<"current" | "next" | "confirm", string>> = {};
  if (!f.current) errs.current = "Enter your current password.";
  if (f.next.length < PASSWORD_MIN) errs.next = `Use at least ${PASSWORD_MIN} characters.`;
  else if (f.next.length > PASSWORD_MAX) errs.next = `Use at most ${PASSWORD_MAX} characters.`;
  else if (f.current && f.next === f.current) errs.next = "Choose a password different from your current one.";
  if (!errs.next && f.confirm !== f.next) errs.confirm = "The two new passwords do not match.";
  return errs;
}

/** What the person reads after a change: other devices signed out, in plain words. */
export const passwordChangedText = (revoked: number): string =>
  revoked === 0 ? "Password changed." : `Password changed. Signed out ${revoked === 1 ? "1 other session" : `${revoked} other sessions`}.`;

/** True when one of the accounts is already signed in to the demo portal (same origin, whatever was typed). */
export const connectedToDemo = (accounts: readonly { portalUrl: string }[]): boolean =>
  accounts.some((a) => normalisePortalUrl(a.portalUrl) === DEMO_PORTAL_URL);

/** A role as a person reads it beside the organisation's name: "Owner", "Guest". */
export const roleWord = (role: string): string => role.charAt(0).toUpperCase() + role.slice(1).replace(/_/g, " ");
