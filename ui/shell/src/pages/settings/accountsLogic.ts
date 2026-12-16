// Account connection helpers (pure, unit tested).
export interface InviteParts { portalUrl?: string; token: string }

/** Accept a bare token, an https invite link (?token=...), or a mini:// link (?portal=...&token=...). */
export function parseInvite(input: string): InviteParts | undefined {
  const s = input.trim();
  if (!s) return undefined;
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

export function validateConnect(f: ConnectForm): Partial<Record<keyof ConnectForm, string>> {
  const e: Partial<Record<keyof ConnectForm, string>> = {};
  const inv = f.mode === "invite" ? parseInvite(f.invite) : undefined;
  if (f.mode === "invite" && !inv) e.invite = "Paste the invite link or token you were sent.";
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
    default: return { label: status ? status[0]!.toUpperCase() + status.slice(1).replace(/_/g, " ") : "Unknown", kind: "warn" };
  }
}

// ---------------------------------------------------------------- change password, sign out everywhere else
// `POST /me/password` and `POST /me/sessions/revoke-others` on the account's portal (docs/PORTAL_API.md § Auth and me).

/** The account Mini signs in to by itself (`PERSONAL_ACCOUNT_ID`, crates/mini-store): its password is Mini's, kept in the vault. */
const PERSONAL_ACCOUNT_ID = "acct_personal";

/** Whether the person can change this account's password or end its other sessions from here: signed in, and not Mini's own account. */
export const canChangeSessions = (a: { id: string; status?: string }): boolean =>
  a.id !== PERSONAL_ACCOUNT_ID && a.status !== "signed_out" && a.status !== "pending_approval";

export interface PasswordForm { current: string; next: string; again: string }

/** The portal's own rule (at least 8 characters, at most 256 bytes), checked before anything is sent. */
export function validatePasswordChange(f: PasswordForm): Partial<Record<keyof PasswordForm, string>> {
  const e: Partial<Record<keyof PasswordForm, string>> = {};
  if (!f.current) e.current = "Enter your current password.";
  if ([...f.next].length < 8) e.next = "Use at least 8 characters.";
  else if (new TextEncoder().encode(f.next).length > 256) e.next = "Use 256 characters or fewer.";
  else if (f.current && f.next === f.current) e.next = "Choose a new password that is different from the current one.";
  else if (f.again !== f.next) e.again = "The two new passwords do not match.";
  return e;
}

/** Body for `POST /me/password`. */
export const passwordBody = (f: PasswordForm) => ({ currentPassword: f.current, newPassword: f.next });

const places = (n: number): string => `${n} other ${n === 1 ? "place" : "places"}`;

/** Toast after signing out everywhere else; `n` is how many sessions the portal ended. */
export const signedOutElsewhereText = (n: number | undefined): string =>
  typeof n !== "number" ? "Signed out everywhere else." : n === 0 ? "You were not signed in anywhere else." : `Signed out in ${places(n)}.`;

/** Toast after a password change. */
export const passwordDoneText = (n: number | undefined): string => (typeof n === "number" && n > 0 ? `Password changed. Signed out in ${places(n)}.` : "Password changed.");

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

/**
 * Why a password change did not go through, in plain words, and the field to look at. A refusal from the portal changed
 * nothing and says so. An answer that never arrived is different: the portal may have made the change, and the text says that.
 */
export function passwordChangeError(e: unknown): { message: string; field?: "current" | "next" } {
  const unchanged = "Your password was not changed.";
  const r = refusalOf(e);
  if (!r || r.code === "upstream_error" || r.code === "timeout" || r.code === "internal")
    return { message: "Mini could not reach the portal, so it cannot tell whether the password changed. Try again. If your current password is then refused, the new one is already in place." };
  const d = detailOf(r);
  const said = typeof r.message === "string" ? r.message : "";
  if (d.code === "wrong_password") return { message: `The current password is not right. ${unchanged}`, field: "current" };
  if (d.code === "same_password") return { message: `Choose a new password that is different from the current one. ${unchanged}`, field: "next" };
  if (d.code === "no_local_password") return { message: "This account signs in through your organisation, so it has no password to change here." };
  if (d.code === "device_pending") return { message: `This computer is waiting for approval by an administrator. ${unchanged}` };
  switch (r.code) {
    case "rate_limited": return { message: `Too many attempts. ${waitText(r)}, then try again. ${unchanged}` };
    case "unauthenticated": return { message: `This computer is signed out of the portal. ${unchanged} Sign in to the portal again, then change it.` };
    case "invalid_input": return { message: `${said || "The portal did not accept the new password."} ${unchanged}`, field: "next" };
    case "not_found": return { message: `This portal cannot change a password from here yet. ${unchanged}` };
    default: return { message: `${said || "The portal refused."} ${unchanged}` };
  }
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
/** Its own data folder, so the demo never mixes with a real portal's data. */
export const DEMO_COMMAND = "mini portal --data ~/mini-demo-portal --listen 127.0.0.1:7421 --seed-demo";

/** The sign-in form, filled in for the demo admin. The password is the one the terminal printed; it is never filled in. */
export const demoConnectInitial = (): Partial<ConnectForm> => ({ mode: "signin", portal: DEMO_PORTAL_URL, email: DEMO_ADMIN_EMAIL, password: "" });

/** True when one of the accounts is already signed in to the demo portal (same origin, whatever was typed). */
export const connectedToDemo = (accounts: readonly { portalUrl: string }[]): boolean =>
  accounts.some((a) => normalisePortalUrl(a.portalUrl) === DEMO_PORTAL_URL);
