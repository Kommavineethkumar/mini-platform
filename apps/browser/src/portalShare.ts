// Send a research packet through the Portal (docs/PORTAL_API.md "Shared snapshots"). The calls go through the host proxy
// as the signed-in person (capability `portal.api`); this file only shapes them, so it is tested with a fake client.
import type { PacketTarget } from "./core/share";

export interface PortalApi { request: <T = any>(account: string, method: string, path: string, body?: unknown) => Promise<T> }
export interface ProjectChoice extends PacketTarget { orgId: string; orgName: string; workspaceName: string }
export interface Sent { id: string; path: string; url: string | null; expiresAt: number | null }

const enc = encodeURIComponent;

/** The Portal projects this person belongs to (the only places a packet can go). */
export async function projectChoices(api: PortalApi, account: string): Promise<ProjectChoice[]> {
  const me = await api.request<{ orgs?: { id: string; name: string; workspaces?: { id: string; name: string; projects?: { id: string; name: string }[] }[] }[] }>(account, "GET", "/me");
  const out: ProjectChoice[] = [];
  for (const o of me?.orgs ?? []) for (const w of o.workspaces ?? []) for (const p of w.projects ?? []) out.push({ orgId: o.id, orgName: o.name, workspaceName: w.name, projectId: p.id, projectName: p.name });
  return out;
}

/** Create the snapshot. The link is in this response only (the Portal keeps a hash), so the caller shows it now. */
export async function sendPacket(api: PortalApi, account: string, orgId: string, request: { kind: string; title: string; visibility: string; projectId: string; content: string }): Promise<Sent> {
  const r = await api.request<{ snapshot: { id: string; expiresAt?: number }; path: string; url?: string | null }>(account, "POST", `/orgs/${enc(orgId)}/snapshots`, request);
  return { id: r.snapshot.id, path: r.path, url: r.url ?? null, expiresAt: r.snapshot.expiresAt ?? null };
}
