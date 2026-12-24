// Federation settings (docs/design/company-and-federation.md § 3, docs/PORTAL_API.md § Federation): which portals and
// orgs this org exchanges mail with, and where a person's mail from outside arrives. Form logic only. Pure (unit-tested).

export interface FederationPortal {
  /** The operator turned federation on (`--federation`). */
  enabled: boolean;
  /** This portal's public host, when it can reach other portals; `null` when only its own orgs mail each other. */
  host: string | null;
}

export interface FederationPolicy {
  enabled: boolean;
  allow: string[];
  deny: string[];
  updatedAt?: number;
  updatedBy?: string;
}

export interface OrgFederation {
  portal: FederationPortal;
  policy: FederationPolicy;
  canEdit: boolean;
}

export interface MyFederation {
  portal: FederationPortal;
  receiveOrg: { id: string; slug: string; name: string } | null;
  /** The org the person chose, or `null` for the default (the oldest one they are active in). */
  chosen: string | null;
  /** Their address as other portals write it. */
  address: string;
}

export const DEFAULT_POLICY: FederationPolicy = { enabled: false, allow: [], deny: [] };

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const SLUG = /^[a-z0-9]([a-z0-9-]{0,46}[a-z0-9])?$/;

/** The portal's own grammar (crates/mini-portal/src/federation/policy.rs): `*`, `host[:port]`, `host/slug`, `local`, `local/slug`. */
export function isEntry(e: string): boolean {
  if (e === "*") return true;
  const [portal, org, ...rest] = e.split("/");
  if (rest.length || (org !== undefined && !SLUG.test(org))) return false;
  if (portal === "local") return true;
  const [name, port, ...more] = (portal ?? "").split(":");
  if (more.length || !name || name.length > 253 || !name.split(".").every((l) => LABEL.test(l))) return false;
  return port === undefined || (/^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535);
}

/** "Portal.example.com/, local/acme" -> entries, lowercased and deduplicated, with the ones that are not entries apart. */
export function parseEntries(text: string): { entries: string[]; invalid: string[] } {
  const entries: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const e = raw.trim().toLowerCase().replace(/\/+$/, "");
    if (!e) continue;
    const list = isEntry(e) ? entries : invalid;
    if (!list.includes(e)) list.push(e);
  }
  return { entries, invalid };
}

export interface PolicyDraft { enabled: boolean; allow: string; deny: string }

export const draftFromPolicy = (p: FederationPolicy): PolicyDraft => ({ enabled: p.enabled, allow: p.allow.join("\n"), deny: p.deny.join("\n") });

export function validatePolicy(d: PolicyDraft): { allow?: string; deny?: string } {
  const e: { allow?: string; deny?: string } = {};
  for (const k of ["allow", "deny"] as const) {
    const bad = parseEntries(d[k]).invalid;
    if (bad.length) e[k] = `Not a portal or org: ${bad.slice(0, 3).join(", ")}${bad.length > 3 ? "…" : ""}`;
  }
  return e;
}

/** The body of `PUT /orgs/{org}/federation`. */
export const policyBody = (d: PolicyDraft) => ({ enabled: d.enabled, allow: parseEntries(d.allow).entries, deny: parseEntries(d.deny).entries });

export function policyDirty(d: PolicyDraft, p: FederationPolicy): boolean {
  const b = policyBody(d);
  return b.enabled !== p.enabled || b.allow.join("\n") !== p.allow.join("\n") || b.deny.join("\n") !== p.deny.join("\n");
}

/** One line on what the policy lets through, for people who cannot edit it. */
export function policySummary(portal: FederationPortal, p: FederationPolicy): string {
  if (!portal.enabled) return "This portal does not exchange mail with other organisations.";
  if (!p.enabled || !p.allow.length) return "This organisation exchanges mail with nobody outside it.";
  if (p.allow.includes("*")) return p.deny.length ? `Mail with any organisation except ${p.deny.join(", ")}.` : "Mail with any organisation.";
  return `Mail with ${p.allow.join(", ")}${p.deny.length ? `, except ${p.deny.join(", ")}` : ""}.`;
}

/** One row of the peers table (PTL-41): an allow entry as saved, what it covers, and what the saved policy does with it. */
export interface PeerRow { entry: string; peer: string; covers: string; policy: string; tone: "ok" | "warn" | "neutral" }

const portalOf = (e: string) => e.split("/")[0];

/**
 * The saved policy's allow list as peers, with a Policy column that applies the portal's own rule (policy.rs): a deny
 * entry wins over an allow entry, `*` covers every portal, a portal entry with no org covers every org there. Mail
 * delivery and a test send are not shown: the portal reports neither per peer.
 */
export function peerRows(p: FederationPolicy): PeerRow[] {
  return p.allow.map((entry) => {
    const [portal, org] = entry.split("/");
    const local = portal === "local";
    const peer = entry === "*" ? "Anyone" : local ? (org ? `${org} (this portal)` : "This portal") : entry;
    const covers = entry === "*" ? "Every organisation anywhere" : org ? (local ? "One organisation on this portal" : "One organisation there")
      : local ? "Every other organisation on this portal" : "Every organisation there";
    const blocked = p.deny.some((d) => d === "*" || d === entry || (!d.includes("/") && d === portalOf(entry) && entry !== "*"));
    const except = blocked ? [] : p.deny.filter((d) => entry === "*" || (!org && d.includes("/") && portalOf(d) === portal));
    const policy = !p.enabled ? "Off: nothing is exchanged" : blocked ? "Denied: a deny entry wins"
      : except.length ? `Allowed, except ${except.join(", ")}` : "Allowed";
    return { entry, peer, covers, policy, tone: !p.enabled ? "neutral" : blocked ? "warn" : "ok" };
  });
}

export function normOrgFederation(r: any): OrgFederation {
  const p = r?.policy ?? {};
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
  return {
    portal: normPortal(r?.portal),
    canEdit: !!r?.canEdit,
    policy: { enabled: !!p.enabled, allow: list(p.allow), deny: list(p.deny), ...(typeof p.updatedAt === "number" ? { updatedAt: p.updatedAt } : {}), ...(typeof p.updatedBy === "string" ? { updatedBy: p.updatedBy } : {}) },
  };
}

export function normMyFederation(r: any): MyFederation {
  const o = r?.receiveOrg;
  return {
    portal: normPortal(r?.portal),
    receiveOrg: o && typeof o.id === "string" ? { id: o.id, slug: String(o.slug ?? ""), name: String(o.name ?? o.slug ?? o.id) } : null,
    chosen: typeof r?.chosen === "string" ? r.chosen : null,
    address: typeof r?.address === "string" ? r.address : "",
  };
}

const normPortal = (p: any): FederationPortal => ({ enabled: !!p?.enabled, host: typeof p?.host === "string" ? p.host : null });
