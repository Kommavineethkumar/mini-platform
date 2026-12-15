// App-owned, read-only discovery for a held private draft shipment. Legacy pending addresses do not identify an author.
import type { Mini } from "@mini/sdk";
import { hasDraftPreparation, readDraftPreparation, readPacketDraftSendHold, releasePacketDraftSend, type DraftPreparation } from "./packetDraftJournal";
import { readPacketSend, type PacketSendScope } from "./packetSendJournal";
import { closeManagedPacket, isManagedPacketId, lookupManagedPacketOutcome, lookupPacket, lookupPacketPreparation, projectChoices, type ManagedPacketOutcome, type PacketAddress } from "./portalShare";

type Host = Pick<Mini, "kv" | "portal" | "cap">;
type PacketCheckScope = PacketSendScope & { project?: string; org?: string };
export type OwnedPacketCheck = { address: PacketAddress; author: string; canClose?: true };
const changed = () => new Error("The Browser workspace or saved check changed.");
const sameAddress = (a: PacketAddress, b: PacketAddress) =>
  a.projectId === b.projectId && a.packetId === b.packetId && a.submissionId === b.submissionId && a.baseRevision === b.baseRevision;

const accountRecord = (host: Host, scope: PacketSendScope) =>
  host.portal.request<{ user?: { id?: string }; researchPacketRevisions?: boolean; researchPacketClosure?: number }>(scope.account, "GET", "/me");

export async function findOwnedPacketCheck(
  host: Host, scope: PacketCheckScope, current: () => boolean, expectedAddress?: PacketAddress,
): Promise<OwnedPacketCheck | undefined> {
  if (!current()) throw changed();
  const address = await readPacketSend(host.kv, scope);
  if (!current()) throw changed();
  if (!address || (scope.project !== undefined && scope.project !== address.projectId) ||
      (expectedAddress && !sameAddress(expectedAddress, address))) return;
  const me = await accountRecord(host, scope);
  const author = me?.user?.id;
  if (!current()) throw changed();
  if (!author) return;
  const held = await readPacketDraftSendHold(host.kv, { ...scope, author }, address);
  if (!current()) throw changed();
  const canClose = isManagedPacketId(address.submissionId)
    && me?.researchPacketRevisions === true && me.researchPacketClosure === 1;
  return held ? { address, author, ...(canClose ? { canClose: true } : {}) } : undefined;
}

export async function settleOwnedPacketCheck(
  host: Host, scope: PacketCheckScope, expected: OwnedPacketCheck, current: () => boolean,
  action: "check" | "close",
): Promise<ManagedPacketOutcome> {
  const pending = await findOwnedPacketCheck(host, scope, current, expected.address);
  if (!pending || pending.author !== expected.author || !sameAddress(pending.address, expected.address) || !current()) throw changed();
  if (action === "close" && !pending.canClose) throw new Error("Portal does not support closing this saved send.");
  const result = action === "close" ? await closeManagedPacket(host.portal, scope.account, pending.address)
    : isManagedPacketId(pending.address.submissionId) ? await lookupManagedPacketOutcome(host.portal, scope.account, pending.address)
    : { state: "published" as const, receipt: await lookupPacket(host.portal, scope.account, pending.address) };
  if (!current() || (await accountRecord(host, scope))?.user?.id !== pending.author || !current()) throw changed();
  // Closure is authoritative proof that this reservation did not publish. Retain the original
  // draft (or any newer replacement) and atomically release only its exact pending send.
  const outcome = result.state === "published" ? "confirmed" : "not-posted";
  if (!await releasePacketDraftSend(host, { ...scope, author: pending.author }, pending.address, outcome)) throw changed();
  return result;
}

export async function finishOwnedPacketCheck(host: Host, scope: PacketCheckScope, expected: OwnedPacketCheck, current: () => boolean) {
  if (isManagedPacketId(expected.address.submissionId)) throw new Error("Use the managed packet outcome check.");
  const result = await settleOwnedPacketCheck(host, scope, expected, current, "check");
  if (result.state !== "published") throw changed();
  return result.receipt;
}

export async function findOwnedPreparation(host: Host, scope: PacketCheckScope, current: () => boolean): Promise<DraftPreparation | undefined> {
  if (!current()) throw changed();
  if (!await hasDraftPreparation(host.kv, scope)) return;
  if (!current()) throw changed();
  const choices = await projectChoices(host.portal, scope.account);
  const author = choices[0]?.draftOwner;
  if (!current()) throw changed();
  if (!author) return;
  const marker = await readDraftPreparation(host.kv, { ...scope, author });
  if (!current()) throw changed();
  if (!marker || (scope.project !== undefined && scope.project !== marker.scope.projectId)) return;
  return choices.some(choice => choice.projectId === marker.scope.projectId
    && (scope.org === undefined || choice.orgId === scope.org) && choice.recoverablePacketPrepare) ? marker : undefined;
}

export async function checkOwnedPreparation(host: Host, scope: PacketCheckScope, expected: DraftPreparation, current: () => boolean) {
  const matches = (marker: DraftPreparation | undefined) => marker?.digest === expected.digest
    && marker.scope.author === expected.scope.author
    && marker.request.prepareKey === expected.request.prepareKey
    && marker.request.projectId === expected.request.projectId && marker.request.packetId === expected.request.packetId
    && marker.request.baseRevision === expected.request.baseRevision;
  if (!matches(await findOwnedPreparation(host, scope, current)) || !current()) throw changed();
  await lookupPacketPreparation(host.portal, scope.account, expected.request);
  if (!matches(await findOwnedPreparation(host, scope, current)) || !current()) throw changed();
}
