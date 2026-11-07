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

export interface ConnectForm { mode: "signin" | "invite"; portal: string; email: string; password: string; name: string; invite: string }

export function validateConnect(f: ConnectForm): Partial<Record<keyof ConnectForm, string>> {
  const e: Partial<Record<keyof ConnectForm, string>> = {};
  const inv = f.mode === "invite" ? parseInvite(f.invite) : undefined;
  if (f.mode === "invite" && !inv) e.invite = "Paste the invite link or token you were sent.";
  if (!normalisePortalUrl(f.portal) && !inv?.portalUrl) e.portal = "Enter the portal address, like acme.mini.host.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = "Enter your email address.";
  if (f.password.length < (f.mode === "invite" ? 8 : 1)) e.password = f.mode === "invite" ? "Use at least 8 characters." : "Enter your password.";
  if (f.mode === "invite" && !f.name.trim()) e.name = "Enter your name.";
  return e;
}

/** Body for POST /api/v1/accounts. */
export function connectBody(f: ConnectForm) {
  const inv = f.mode === "invite" ? parseInvite(f.invite) : undefined;
  const portalUrl = normalisePortalUrl(f.portal) ?? inv?.portalUrl ?? "";
  const base = { portalUrl, email: f.email.trim(), password: f.password };
  return inv ? { ...base, inviteToken: inv.token, name: f.name.trim() } : base;
}
