// Send a research packet through the Portal (docs/PORTAL_API.md "Shared snapshots"). The calls go through the host proxy
// as the signed-in person (capability `portal.api`); this file only shapes them, so it is tested with a fake client.
import type { PacketEntry, PacketTarget } from "./core/share";

export interface PortalApi { request: <T = any>(account: string, method: string, path: string, body?: unknown) => Promise<T> }
export interface ProjectChoice extends PacketTarget { orgId: string; orgName: string; workspaceId: string; workspaceName: string; versionedPackets?: true; managedPacketClosure?: true; recoverablePacketPrepare?: true; draftOwner?: string; /** This person is a guest of the organisation, which takes no pack from a guest. */ guest?: true }
export interface Sent { id: string; path: string; url: string | null; expiresAt: number | null }

const enc = encodeURIComponent;

/** The Portal projects this person belongs to (the only places a packet can go, but for those where they are a guest). */
export async function projectChoices(api: PortalApi, account: string): Promise<ProjectChoice[]> {
  const me = await api.request<{ researchPacketRevisions?: boolean; researchPacketClosure?: number; researchPacketPrepareReceipt?: number; user?: { id?: string }; orgs?: { id: string; name: string; role?: string; workspaces?: { id: string; name: string; projects?: { id: string; name: string }[] }[] }[] }>(account, "GET", "/me");
  const out: ProjectChoice[] = [];
  for (const o of me?.orgs ?? []) for (const w of o.workspaces ?? []) for (const p of w.projects ?? []) out.push({ orgId: o.id, orgName: o.name, workspaceId: w.id, workspaceName: w.name, projectId: p.id, projectName: p.name, ...(o.role === "guest" ? { guest: true as const } : {}), ...(typeof me.user?.id === "string" && me.user.id ? { draftOwner: me.user.id } : {}), ...(me.researchPacketRevisions === true ? { versionedPackets: true as const } : {}), ...(me.researchPacketRevisions === true && me.researchPacketClosure === 1 ? { managedPacketClosure: true as const } : {}), ...(me.researchPacketRevisions === true && me.researchPacketClosure === 1 && me.researchPacketPrepareReceipt === 1 ? { recoverablePacketPrepare: true as const } : {}) });
  return out;
}

/** Create the snapshot. The link is in this response only (the Portal keeps a hash), so the caller shows it now. */
export async function sendPacket(api: PortalApi, account: string, orgId: string, request: { kind: string; title: string; visibility: string; projectId: string; content: string }): Promise<Sent> {
  const r = await api.request<{ snapshot: { id: string; expiresAt?: number }; path: string; url?: string | null }>(account, "POST", `/orgs/${enc(orgId)}/snapshots`, request);
  return { id: r.snapshot.id, path: r.path, url: r.url ?? null, expiresAt: r.snapshot.expiresAt ?? null };
}

export interface PacketAddress { projectId: string; packetId: string; submissionId: string; baseRevision: number }
export interface PacketReceipt { snapshotId: string; revision: number; publishedAt: number; readable: boolean }

const packetPath = (a: Pick<PacketAddress, "projectId" | "packetId">) => `/projects/${enc(a.projectId)}/research-packets/${enc(a.packetId)}`;

function confirmedReceipt(reply: { packetId: string; receipt?: PacketReceipt } | null, address: PacketAddress): PacketReceipt {
  const r = reply?.receipt;
  if (reply?.packetId !== address.packetId || !r || r.revision !== address.baseRevision + 1
    || typeof r.snapshotId !== "string" || !r.snapshotId || typeof r.readable !== "boolean" || !Number.isFinite(r.publishedAt)) {
    throw new Error("The Portal did not confirm which pack it saved.");
  }
  return r;
}

/** Send one reviewed version. The address is chosen once, before sending. No automatic fallback or retry. */
export async function publishPacket(api: PortalApi, account: string, address: PacketAddress, packet: { title: string; entries: readonly PacketEntry[] }): Promise<PacketReceipt> {
  const { baseRevision, submissionId } = address;
  const response = await api.request<{ packetId: string; receipt: PacketReceipt }>(account, "POST", packetPath(address), { baseRevision, submissionId, title: packet.title, entries: packet.entries });
  return confirmedReceipt(response, address);
}

/** Check a lost receipt without sending the packet again. */
export async function lookupPacket(api: PortalApi, account: string, address: PacketAddress): Promise<PacketReceipt> {
  const response = await api.request<{ packetId: string; receipt: PacketReceipt }>(account, "GET", `${packetPath(address)}/submissions/${enc(address.submissionId)}`);
  return confirmedReceipt(response, address);
}

export type ReviewedPacket = Omit<PacketAddress, "submissionId">;
export type ManagedPacketReservation = { address: PacketAddress; expiresAt: number };
export type PacketPreparation = ReviewedPacket & { prepareKey: string };
export type PreparedPacketReservation = ManagedPacketReservation & { prepareKey: string };
export type ManagedPacketOutcome =
  | { state: "published"; receipt: PacketReceipt }
  | { state: "closed_without_publication"; closedAt: number };

const positiveTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const matchesReview = (reply: Partial<ReviewedPacket> | null, address: ReviewedPacket) =>
  reply?.projectId === address.projectId && reply.packetId === address.packetId && reply.baseRevision === address.baseRevision;
export const isManagedPacketId = (id: unknown): id is string => typeof id === "string" && /^r1\.[A-Za-z0-9_-]{16,80}$/.test(id);

export async function reserveReviewedPacket(api: PortalApi, account: string, review: ReviewedPacket): Promise<ManagedPacketReservation> {
  const reply = await api.request<(Partial<PacketAddress> & { expiresAt?: unknown }) | null>(
    account, "POST", `${packetPath(review)}/reservations`, { baseRevision: review.baseRevision });
  if (!matchesReview(reply, review) || !isManagedPacketId(reply?.submissionId) || !positiveTime(reply?.expiresAt)) {
    throw new Error("Portal did not reserve this exact pack review.");
  }
  return { address: { ...review, submissionId: reply.submissionId }, expiresAt: reply.expiresAt };
}

export const isPacketPrepareKey = (key: unknown): key is string =>
  typeof key === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(key);

async function keyedPreparation(api: PortalApi, account: string, preparation: PacketPreparation, submit: boolean): Promise<PreparedPacketReservation> {
  const { prepareKey, projectId, packetId, baseRevision } = preparation;
  if (!isPacketPrepareKey(prepareKey)) throw new Error("Mini could not verify the pack preparation key.");
  const path = `${packetPath(preparation)}/reservations`;
  type Reply = Partial<PacketAddress> & { prepareKey?: unknown; expiresAt?: unknown };
  const reply = submit
    ? await api.request<Reply | null>(account, "POST", path, { baseRevision, prepareKey })
    : await api.request<Reply | null>(account, "GET", `${path}/${enc(prepareKey)}`);
  if (!matchesReview(reply, preparation) || reply?.prepareKey !== prepareKey
    || !isManagedPacketId(reply.submissionId) || !positiveTime(reply.expiresAt)) {
    throw new Error("Portal did not confirm this exact pack preparation.");
  }
  return { prepareKey, address: { projectId, packetId, baseRevision, submissionId: reply.submissionId }, expiresAt: reply.expiresAt };
}

export const requestPacketPreparation = (api: PortalApi, account: string, preparation: PacketPreparation) =>
  keyedPreparation(api, account, preparation, true);

export const lookupPacketPreparation = (api: PortalApi, account: string, preparation: PacketPreparation) =>
  keyedPreparation(api, account, preparation, false);

async function managedOutcome(api: PortalApi, account: string, address: PacketAddress, close: boolean): Promise<ManagedPacketOutcome> {
  if (!isManagedPacketId(address.submissionId)) throw new Error("This saved send does not support Portal closure.");
  const path = `${packetPath(address)}/submissions/${enc(address.submissionId)}`;
  type Reply = PacketAddress & { state?: unknown; closedAt?: unknown; receipt?: PacketReceipt };
  const reply = close
    ? await api.request<Reply | null>(account, "POST", `${path}/close`, { baseRevision: address.baseRevision })
    : await api.request<Reply | null>(account, "GET", path);
  if (reply && matchesReview(reply, address) && reply.submissionId === address.submissionId) {
    if (reply.state === "published" && !("closedAt" in reply)) return { state: "published", receipt: confirmedReceipt(reply, address) };
    if (reply.state === "closed_without_publication" && positiveTime(reply.closedAt) && !("receipt" in reply)) {
      return { state: "closed_without_publication", closedAt: reply.closedAt };
    }
  }
  throw new Error("Portal did not confirm the outcome of this exact pack send.");
}

export const lookupManagedPacketOutcome = (api: PortalApi, account: string, address: PacketAddress) =>
  managedOutcome(api, account, address, false);

export const closeManagedPacket = (api: PortalApi, account: string, address: PacketAddress) =>
  managedOutcome(api, account, address, true);
