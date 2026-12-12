// A single unresolved versioned send per account in Browser's workspace-scoped app storage.
// Its address is enough to check a Portal receipt. Never store the reviewed title, pages or text here.
import type { Kv } from "@mini/sdk";
import { isManagedPacketId, type PacketAddress } from "./portalShare";

export interface PacketSendScope { account: string; workspace: string }
type Store = Pick<Kv, "compareExchange" | "get">;
export const packetSendKey = (scope: PacketSendScope) => `browser.packet.pending.${encodeURIComponent(scope.account)}`;
const validId = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(value);
const validProject = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value);

export function isPacketAddress(value: unknown): value is PacketAddress {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<PacketAddress>;
  return Object.keys(v).length === 4 && validProject(v.projectId) && validId(v.packetId) && (validId(v.submissionId) || isManagedPacketId(v.submissionId))
    && typeof v.baseRevision === "number" && Number.isSafeInteger(v.baseRevision) && v.baseRevision >= 0;
}

export async function readPacketSend(kv: Store, scope: PacketSendScope): Promise<PacketAddress | undefined> {
  const value = await kv.get(packetSendKey(scope), scope.workspace);
  if (value === undefined || isPacketAddress(value)) return value;
  throw new Error("Mini couldn't read the previous packet check. Nothing was sent.");
}

export async function reservePacketSend(kv: Store, scope: PacketSendScope, address: PacketAddress): Promise<boolean> {
  if (!isPacketAddress(address)) throw new Error("Mini couldn't prepare this packet check. Nothing was sent.");
  const swapped = await kv.compareExchange?.(packetSendKey(scope), undefined, address, scope.workspace);
  if (swapped === undefined) throw new Error("This version of Mini can't save the packet check. Nothing was sent.");
  return swapped;
}

export async function clearPacketSend(kv: Store, scope: PacketSendScope, address: PacketAddress): Promise<void> {
  // If another view already handled this send and stored a different one, leave it alone.
  const swapped = await kv.compareExchange?.(packetSendKey(scope), address, undefined, scope.workspace);
  if (swapped === undefined) throw new Error("Mini couldn't clear the packet check.");
}
