// A Portal Shared handoff carries only the address of the revision that the author chose.
import { signal } from "@preact/signals";
import type { ResearchPacket } from "./core/share";
import type { PortalApi } from "./portalShare";

export interface PacketRevisionLink {
  account: string;
  projectId: string;
  packetId: string;
  snapshotId: string;
  revision: number;
}

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(v);
export function packetRevisionLink(value: unknown): PacketRevisionLink | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<PacketRevisionLink>;
  if (!id(v.account) || !id(v.projectId) || !id(v.snapshotId) || !id(v.packetId) || v.packetId.length < 16 || v.packetId.length > 80
    || typeof v.revision !== "number" || !Number.isSafeInteger(v.revision) || v.revision < 1) return null;
  return { account: v.account, projectId: v.projectId, packetId: v.packetId, snapshotId: v.snapshotId, revision: v.revision };
}

export const incomingPacketRevision = signal<PacketRevisionLink | null>(null);

export async function loadPacketBase(api: PortalApi, link: PacketRevisionLink): Promise<ResearchPacket> {
  const { account, projectId, packetId, snapshotId, revision } = link;
  const enc = encodeURIComponent;
  const [me, data, history] = await Promise.all([
    api.request<{ user?: { id: string } }>(account, "GET", "/me"),
    api.request<{
      snapshot?: { id: string; projectId: string; createdBy?: { id: string }; packetLineage?: { packetId: string; revision: number } };
      content?: string;
    }>(account, "GET", `/snapshots/${enc(snapshotId)}`),
    api.request<{ packetId: string; revisions: { snapshotId: string; revision: number; readable: boolean }[] }>(
      account, "GET", `/projects/${enc(projectId)}/research-packets/${enc(packetId)}`,
    ),
  ]);
  const meta = data?.snapshot;
  if (!me?.user?.id || meta?.createdBy?.id !== me.user.id || meta.id !== snapshotId || meta.projectId !== projectId
    || meta.packetLineage?.packetId !== packetId || meta.packetLineage.revision !== revision) {
    throw new Error("Portal could not confirm that this is your saved packet revision.");
  }
  const latest = history?.revisions?.[0];
  if (history?.packetId !== packetId || latest?.snapshotId !== snapshotId || latest.revision !== revision || latest.readable !== true) {
    throw new Error("A newer revision is available or this one can no longer be opened. Review the latest copy in Portal Shared before revising.");
  }
  let body: ResearchPacket | undefined;
  try { if (typeof data.content === "string") body = JSON.parse(data.content); } catch { /* reported below */ }
  if (body?.type !== "research-packet" || body.version !== 1 || body.revision !== revision || typeof body.title !== "string"
    || !Array.isArray(body.entries) || !body.entries.length || body.entries.length > 25
    || body.entries.some((entry) => !entry || typeof entry.url !== "string" || typeof entry.title !== "string")) {
    throw new Error("Portal could not load the reviewed pages of this revision.");
  }
  return body;
}
