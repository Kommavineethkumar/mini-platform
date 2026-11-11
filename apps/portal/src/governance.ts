// Enterprise governance rules mirrored for the UI: single sign-on (OIDC), SIEM webhooks and access reviews. The portal
// stays the authority; these explain problems before it refuses. Pure, unit-tested in governance.test.ts.
import type { AccessReview, AccessReviewItem, MeOrg, ReviewDecision, SsoConfig } from "./types";
import { isAdminRole } from "./perms";
import { bare } from "./util";

/** An https URL, or http on this computer (for trying an identity provider locally). */
export function secureUrl(s: string): boolean {
  try {
    const u = new URL(s.trim());
    if (u.username || u.password) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch { return false; }
}

export const SSO_ROLES = ["member", "developer", "guest"] as const;

export interface SsoDraft { enabled: boolean; issuer: string; authorizationEndpoint: string; tokenEndpoint: string; clientId: string; clientSecret: string; defaultRole: string; jitProvisioning: boolean }
export const ssoDraft = (c: SsoConfig | null | undefined): SsoDraft => ({
  enabled: c?.enabled ?? false, issuer: c?.issuer ?? "", authorizationEndpoint: c?.authorizationEndpoint ?? "", tokenEndpoint: c?.tokenEndpoint ?? "",
  clientId: c?.clientId ?? "", clientSecret: "", defaultRole: c?.defaultRole ?? "member", jitProvisioning: c?.jitProvisioning ?? true,
});

/**
 * Field errors. The issuer and client id are needed to turn sign-on on; the two endpoints are optional (the portal
 * reads them from the issuer's discovery document when empty) but must be secure URLs when given. A client secret is
 * needed the first time; afterwards leaving it empty keeps the saved one.
 */
export function ssoErrors(d: SsoDraft, secretSaved: boolean): Partial<Record<keyof SsoDraft, string>> {
  const e: Partial<Record<keyof SsoDraft, string>> = {};
  const need = d.enabled;
  if (d.issuer.trim() ? !secureUrl(d.issuer) : need) e.issuer = d.issuer.trim() ? "Use an https address, for example https://login.example.com." : "Enter the issuer URL from your identity provider.";
  for (const k of ["authorizationEndpoint", "tokenEndpoint"] as const) if (d[k].trim() && !secureUrl(d[k])) e[k] = "Use an https address.";
  if (need && !d.clientId.trim()) e.clientId = "Enter the client ID your identity provider gave you.";
  if (need && !secretSaved && !d.clientSecret) e.clientSecret = "Enter the client secret.";
  if (!(SSO_ROLES as readonly string[]).includes(d.defaultRole)) e.defaultRole = "Pick member, developer or guest.";
  return e;
}

/** The `PUT /orgs/{o}/sso` body: the secret goes only when typed, so saving other fields keeps the saved one. */
export function ssoBody(d: SsoDraft) {
  return {
    enabled: d.enabled, issuer: d.issuer.trim(), authorizationEndpoint: d.authorizationEndpoint.trim(), tokenEndpoint: d.tokenEndpoint.trim(),
    clientId: d.clientId.trim(), defaultRole: d.defaultRole, jitProvisioning: d.jitProvisioning, ...(d.clientSecret ? { clientSecret: d.clientSecret } : {}),
  };
}

export const ssoDirty = (d: SsoDraft, c: SsoConfig | null | undefined) => JSON.stringify(ssoBody(d)) !== JSON.stringify(ssoBody(ssoDraft(c)));

export function webhookUrlError(url: string): string | null {
  if (!url.trim()) return "Enter the address your SIEM collects events on.";
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:") return "Webhooks are sent over https only.";
    if (u.username || u.password) return "Put credentials in the receiver, not in the address. Each delivery is signed.";
  } catch { return "That is not a web address."; }
  return null;
}

// ---------------------------------------------------------------- access reviews

/** Org owners and admins review the organisation; a workspace admin may review their own workspace. */
export function reviewScopes(org: Pick<MeOrg, "role" | "workspaces">): { value: string; label: string }[] {
  const admin = isAdminRole(String(org.role));
  return [
    ...(admin ? [{ value: "org", label: "Whole organisation" }] : []),
    ...org.workspaces.filter((w) => admin || w.role === "admin").map((w) => ({ value: `ws:${bare(w.id)}`, label: `Workspace · ${w.name}` })),
  ];
}

export function reviewProgress(items: AccessReviewItem[] | undefined, r?: Pick<AccessReview, "total" | "decided">) {
  const list = items ?? [];
  const keep = list.filter((i) => i.decision === "keep").length;
  const remove = list.filter((i) => i.decision === "remove").length;
  const total = items ? list.length : r?.total ?? 0;
  const decided = items ? keep + remove : r?.decided ?? 0;
  return { total, decided, keep, remove, left: Math.max(0, total - decided), pct: total ? Math.round((decided / total) * 100) : 0 };
}

export const REVIEW_NOTE_MAX = 500;
/** Every decision needs a reason a later auditor can read. */
export function decisionError(decision: ReviewDecision | "", note: string): string | null {
  if (decision !== "keep" && decision !== "remove") return "Pick keep or remove.";
  const n = note.trim();
  if (n.length < 3) return decision === "remove" ? "Say why this person should lose access." : "Say why this person still needs access.";
  if (n.length > REVIEW_NOTE_MAX) return `Keep the reason under ${REVIEW_NOTE_MAX} characters.`;
  return null;
}

/** A review can close once every member has a decision. */
export const canCloseReview = (r: Pick<AccessReview, "status">, items: AccessReviewItem[] | undefined) => r.status !== "closed" && !!items && items.length > 0 && items.every((i) => i.decision);

export function reviewScopeLabel(r: Pick<AccessReview, "scopeKind" | "scopeId">, org: Pick<MeOrg, "workspaces">): string {
  if (r.scopeKind !== "workspace") return "Whole organisation";
  const w = org.workspaces.find((x) => bare(x.id) === bare(r.scopeId));
  return w ? `Workspace · ${w.name}` : "A workspace";
}
