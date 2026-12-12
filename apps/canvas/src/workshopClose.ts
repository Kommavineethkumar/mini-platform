import type { CollabScope } from "@mini/types";
import { ownSession, sessionId, type Stored } from "./workshop";
import type { PortalRequest } from "./workshopIo";

const record = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const seq = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
export const workshopSeal = (v: unknown): v is string => typeof v === "string" && /^voteclose_[0-9a-f]{32}$/.test(v);
const workshopId = /^[a-z0-9]{12}$/;

export function workshopRoomPath(scope: CollabScope, actor: string, action = "", extra: Record<string, string> = {}) {
  if (!scope.capabilities.canRead || scope.self?.id !== actor || !scope.account || !scope.orgId) return null;
  const id = scope.kind === "project" ? scope.projectId : scope.kind === "workspace" ? scope.workspaceId : undefined;
  if (!id) return null;
  const query = new URLSearchParams({ account: scope.account, org: scope.orgId, ...extra });
  return `/api/v1/collab/${scope.kind}/${encodeURIComponent(id)}/canvas-workshop${action}?${query}`;
}

export async function workshopCloseSnapshot(request: PortalRequest, scope: CollabScope, actor: string, workshop: string) {
  const path = workshopRoomPath(scope, actor);
  if (!path) throw new Error("Reconnect the Portal account that owns this workshop.");
  const raw = record(await request<unknown>("GET", path));
  const entries = record(raw?.entries);
  const entry = record(entries?.[sessionId(actor)]);
  if (raw?.v !== 1 || raw.room !== "canvas-workshop" || !seq(raw.head) || !seq(entry?.seq) ||
    entry.seq > raw.head || entry.tomb || entry.by !== actor) throw new Error("Could not verify the current workshop.");
  const session = ownSession({ ...entry, id: sessionId(actor) } as unknown as Stored<unknown>);
  if (!session || session.id !== workshop) throw new Error("This workshop changed. Review the current workshop.");
  const epoch = raw.canvasWorkshopCloseEpoch;
  if (epoch !== undefined && !seq(epoch)) throw new Error("Could not verify the Portal that will close this vote.");
  return { head: raw.head, epoch, seq: entry.seq, session };
}

export async function readCountedBallot(request: PortalRequest, scope: CollabScope, actor: string, workshop: string, seal: string) {
  if (!workshopId.test(workshop) || !workshopSeal(seal)) throw new Error("This result has no confirmed voting close.");
  const path = workshopRoomPath(scope, actor, "/workshop-ballot-receipt", { workshop, seal });
  if (!path) throw new Error("Reconnect to this workshop before checking your ballot.");
  const result = record(await request<unknown>("GET", path));
  if (!result || result.workshopId !== workshop || result.seal !== seal ||
    (result.countedBallotSeq !== null && !seq(result.countedBallotSeq))) throw new Error("Mini could not verify the receipt.");
  return result.countedBallotSeq;
}
