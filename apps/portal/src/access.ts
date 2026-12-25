// Org access settings (join mode, domains, SSO): form logic. Pure (unit-tested).
import type { JoinMode, OrgAccess, SsoProvider } from "./types";

export const JOIN_MODES: { value: JoinMode; label: string; sub: string }[] = [
  { value: "invite_only", label: "Invitation only", sub: "People join with an invitation from an admin. Each has its own code and expiry." },
  { value: "domain_auto_join", label: "Auto-join by email domain", sub: "Anyone who registers with an address at a listed domain joins as a member." },
  { value: "domain_request", label: "Request to join by email domain", sub: "People with a listed domain could ask to join, and an admin decides. Not in use yet: they still need an invitation." },
];
export const joinModeLabel = (m: string) => JOIN_MODES.find((x) => x.value === m)?.label ?? m;

/** Public mail providers the portal refuses: anyone can hold an address there. */
export const PUBLIC_MAIL = [
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com",
  "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "yandex.com", "qq.com",
  "163.com", "126.com", "fastmail.com", "hey.com", "tutanota.com",
];

const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/** "@Acme.com, eng.acme.com" -> `["acme.com", "eng.acme.com"]`, split into good and bad entries. */
export function parseDomains(text: string): { domains: string[]; invalid: string[] } {
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const d = raw.trim().replace(/^@/, "").toLowerCase();
    if (!d) continue;
    if (!DOMAIN.test(d) || PUBLIC_MAIL.includes(d)) { if (!invalid.includes(d)) invalid.push(d); continue; }
    if (!domains.includes(d)) domains.push(d);
  }
  return { domains, invalid };
}

export interface AccessDraft {
  joinMode: JoinMode; domains: string;
  sso: boolean; ssoKind: "oidc" | "saml"; issuerUrl: string; clientId: string; enforceSso: boolean;
}
export function draftFromAccess(a: OrgAccess): AccessDraft {
  return {
    joinMode: a.joinMode, domains: a.allowedDomains.join(", "),
    sso: !!a.ssoProvider, ssoKind: a.ssoProvider?.kind ?? "oidc", issuerUrl: a.ssoProvider?.issuerUrl ?? "", clientId: a.ssoProvider?.clientId ?? "", enforceSso: a.ssoProvider?.enforceSso ?? false,
  };
}

export type AccessErrors = Partial<Record<"domains" | "issuerUrl" | "clientId", string>>;
export function validateAccess(d: AccessDraft): AccessErrors {
  const e: AccessErrors = {};
  const { domains, invalid } = parseDomains(d.domains);
  const publicOnes = invalid.filter((x) => PUBLIC_MAIL.includes(x));
  if (publicOnes.length) e.domains = `${publicOnes.join(", ")} ${publicOnes.length > 1 ? "are public mail providers" : "is a public mail provider"}: anyone could join. Use your company domain.`;
  else if (invalid.length) e.domains = `Not a valid domain: ${invalid.join(", ")}. Use something like acme.com.`;
  else if (d.joinMode !== "invite_only" && domains.length === 0) e.domains = "Add at least one email domain.";
  else if (domains.length > 20) e.domains = "At most 20 domains.";
  if (d.sso) {
    const url = d.issuerUrl.trim();
    if (!(/^https:\/\/[^\s@]+$/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s@]*)?$/.test(url))) e.issuerUrl = "Use the https:// address of your identity provider.";
    if (!d.clientId.trim()) e.clientId = "Enter the client id from your identity provider.";
  }
  return e;
}

/** The body of `PUT /orgs/{org}/access`. */
export function accessBody(d: AccessDraft): { joinMode: JoinMode; allowedDomains: string[]; ssoProvider: SsoProvider | null } {
  return {
    joinMode: d.joinMode,
    allowedDomains: parseDomains(d.domains).domains,
    ssoProvider: d.sso ? { kind: d.ssoKind, issuerUrl: d.issuerUrl.trim(), clientId: d.clientId.trim(), enforceSso: d.enforceSso } : null,
  };
}

export type AccessBody = ReturnType<typeof accessBody>;

/** Only what differs from `saved`, and what `saved` had there: a teammate's change to the rest stays. */
export function accessChange(d: AccessDraft, saved: OrgAccess): { body: Partial<AccessBody>; base: Partial<AccessBody> } {
  const mine = accessBody(d), was = accessBody(draftFromAccess(saved));
  const keys = (Object.keys(mine) as (keyof AccessBody)[]).filter((k) => JSON.stringify(mine[k]) !== JSON.stringify(was[k]));
  const only = (from: Partial<Record<keyof AccessBody, unknown>>) => Object.fromEntries(keys.map((k) => [k, from[k] ?? null])) as Partial<AccessBody>;
  return { body: only(mine), base: only(saved) };
}

export function accessDirty(d: AccessDraft, saved: OrgAccess): boolean {
  return JSON.stringify(accessBody(d)) !== JSON.stringify(accessBody(draftFromAccess(saved)));
}

export const DEFAULT_ACCESS: OrgAccess = { joinMode: "invite_only", allowedDomains: [], ssoProvider: null };
