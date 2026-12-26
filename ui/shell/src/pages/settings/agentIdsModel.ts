// Agent IDs (Labs, `labs.agentids`): what Settings › MCP servers shows about the grants Mini signs. The host does the
// signing (crates/mini-host/src/wag.rs); this file only shapes its answer for the page.
import type { ContextsTree } from "@mini/types";

export interface AgentIdGrant {
  at: number; jti: string; sub: string; agentId: string; nickname?: string; server: string; audience: string; scope?: string | null; workspace?: string | null; expiresAt: number;
}

export interface AgentIdsStatus {
  enabled: boolean;
  issuer?: string | null;
  ttlSeconds: number;
  recent: AgentIdGrant[];
  kid?: string;
  /** How long a retired key stays in the published keys after a rotation. */
  graceSeconds?: number;
  /** The retired key while it is still published. */
  previous?: AgentIdsPreviousKey;
  /** A key made ahead of the next rotation: published now, signs after the next planned rotation. */
  next?: AgentIdsNextKey;
  jwks?: unknown;
  discovery?: unknown;
  discoveryUrl?: string;
  jwksUrl?: string;
}

export interface AgentIdsPreviousKey { kid: string; retiredAt: number; until: number }
export interface AgentIdsNextKey { kid: string; preparedAt: number }

/** When a key retired at `now` would drop out of the published keys (the host's grace period, 24 hours if unsaid). */
export const rotationUntil = (now: number, graceSeconds?: number): number => now + (graceSeconds ?? 24 * 60 * 60) * 1000;

/**
 * What the rotate confirmation says. Planned: the old key stays published until `until`; with a key published ahead,
 * that key signs and servers that read the keys since already have it. Leaked: the old key leaves the public keys now,
 * the key published ahead is thrown away too, and servers refuse every ID until they read the republished keys.
 */
export function rotateConfirmText(until: string, jwksUrl?: string, opts: { leaked?: boolean; nextKid?: string } = {}): string {
  const where = jwksUrl ? ` at ${jwksUrl}` : " where you host them";
  if (opts.leaked) {
    const thrown = opts.nextKid ? ` The key published ahead (${opts.nextKid}) is thrown away too, since it was kept in the same place.` : "";
    return `The current key stops signing and leaves the public keys at once, with no grace period.${thrown} Copy the public keys again and republish them${where} now: until servers read them, they refuse every new ID.`;
  }
  if (opts.nextKid) {
    return `The key published ahead (${opts.nextKid}) signs from now on, so servers that read the public keys since then already have it. The current key stops signing at once; its public half stays in the public keys until ${until}, then drops out. Copy the public keys again and republish them${where}.`;
  }
  return `The current key stops signing at once. Its public half stays in the public keys until ${until}, then drops out. Copy the public keys again and republish them${where}, or servers will refuse the new IDs.`;
}

/** What Publish next key's toast says: the next key is in the public keys now, to republish ahead of the rotation. */
export function nextKeyText(kid: string, jwksUrl?: string): string {
  const where = jwksUrl ? ` at ${jwksUrl}` : " where you host them";
  return `Key ${kid} is in the public keys now and signs after the next rotation. Copy the public keys and republish them${where}.`;
}

/** The line under "Signing key": the current key id, a key published ahead, and the retired one while still published. */
export function keyLine(kid: string | undefined, previous: AgentIdsPreviousKey | undefined, now: number, fmt: (ms: number) => string, next?: AgentIdsNextKey): string {
  const cur = kid ? `Key ${kid} signs every ID.` : "Mini makes a key the first time it signs an ID.";
  const ahead = kid && next ? ` Key ${next.kid} is published ahead and signs after the next rotation.` : "";
  if (!previous || previous.until <= now) return cur + ahead;
  return `${cur}${ahead} The old key ${previous.kid} stays published until ${fmt(previous.until)}.`;
}

/** The issuer address rule the host applies: https, a host, no credentials, query, fragment or trailing slash. */
export function issuerProblem(raw: string): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  let u: URL;
  try { u = new URL(s); } catch { return "Enter a full address, like https://ids.example.com/mini."; }
  if (u.protocol !== "https:") return "The address must start with https://.";
  if (u.username || u.password) return "Leave the user name and password out of the address.";
  if (u.search || u.hash || s.includes("?") || s.includes("#")) return "Leave out ? and # parts.";
  if (s.endsWith("/")) return "Leave off the / at the end.";
  return undefined;
}

/** Pretty JSON for a document the person publishes. */
export const docText = (v: unknown): string => JSON.stringify(v, null, 2);

/** One line for a recent grant: who, which server, which scope. */
export function grantLine(g: AgentIdGrant): string {
  const who = g.nickname || g.agentId;
  return g.scope ? `${who} → ${g.server} (${g.scope})` : `${who} → ${g.server}`;
}

/** Group recent grants by agent, newest agent first, with a count and the newest time for each. */
export function byAgent(recent: AgentIdGrant[]): { sub: string; name: string; count: number; last: number; servers: string[] }[] {
  const m = new Map<string, { sub: string; name: string; count: number; last: number; servers: string[] }>();
  for (const g of recent) {
    const row = m.get(g.sub) ?? { sub: g.sub, name: g.nickname || g.agentId, count: 0, last: 0, servers: [] };
    row.count += 1;
    row.last = Math.max(row.last, g.at);
    if (!row.servers.includes(g.server)) row.servers.push(g.server);
    m.set(g.sub, row);
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}

/** What the setup steps say is still missing, in order. */
export function nextStep(s: Pick<AgentIdsStatus, "enabled" | "issuer">, wagServers: number): string | undefined {
  if (!s.enabled) return undefined;
  if (!s.issuer) return "Add the address where you will publish Mini's keys.";
  if (wagServers === 0) return "Edit a server above and choose \"Sign agents in with their own ID\".";
  return undefined;
}

/** Grants still alive at `now`, with the share of their life left (1 = just made, 0 = gone), newest first. */
export function liveGrants(recent: AgentIdGrant[], now: number): { grant: AgentIdGrant; left: number; seconds: number }[] {
  return recent
    .filter((g) => g.expiresAt > now)
    .map((g) => { const life = Math.max(1, g.expiresAt - g.at); const ms = g.expiresAt - now; return { grant: g, left: Math.min(1, ms / life), seconds: Math.ceil(ms / 1000) }; })
    .sort((a, b) => b.grant.at - a.grant.at);
}

/** Every workspace an agent can work in, by the id the host uses, with a label. */
export function workspaceChoices(tree: ContextsTree | null | undefined): { id: string; label: string }[] {
  if (!tree) return [];
  const out = tree.local.map((l) => ({ id: l.id, label: l.name }));
  for (const a of tree.accounts ?? []) for (const o of a.orgs ?? []) for (const w of o.workspaces ?? []) out.push({ id: w.id, label: `${o.name} › ${w.name}` });
  return out;
}

/** A fenced workspace list in words. */
export function fenceText(ids: string[], choices: { id: string; label: string }[]): string {
  if (!ids.length) return "Agents in any workspace";
  const names = ids.map((id) => choices.find((c) => c.id === id)?.label ?? id);
  return `Only agents in ${names.join(", ")}`;
}
