import { mini } from "./host";
import type { RehearsalPublication } from "./portal";

export type PendingRehearsalShare = {
  v: 1; serviceId: string; revision: number; requestId: string;
  reviewerId: string; reviewerWorkspaceId: string; comparisonDigest: string; reviewBinding: string; respondingTo?: string;
};
const id = (x: unknown): x is string => typeof x === "string" && /^[a-zA-Z0-9_-]{16,80}$/.test(x);
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);

export function rehearsalShareReceipt(account: string, person: string, workspace: string, serviceId: string, hostWorkspace?: string) {
  const key = (async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account,person,workspace,serviceId])));
    return `agent-rehearsal-share:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("")}`;
  });
  return {
    async read(): Promise<PendingRehearsalShare | undefined> {
      const raw = await mini.kv.get<PendingRehearsalShare>(await key(), hostWorkspace);
      if (raw == null) return undefined;
      if (raw.v !== 1 || raw.serviceId !== serviceId || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
          !id(raw.requestId) || !id(raw.reviewerId) || !id(raw.reviewerWorkspaceId) ||
          !hash(raw.comparisonDigest) || !hash(raw.reviewBinding) || (raw.respondingTo !== undefined && !id(raw.respondingTo))) {
        throw new Error("The private share receipt could not be read. Check Sent rehearsals before sharing again.");
      }
      return raw;
    },
    async exchange(expected: PendingRehearsalShare | undefined, next: PendingRehearsalShare | undefined) {
      const changed = await mini.kv.compareExchange?.(await key(), expected, next, hostWorkspace);
      if (typeof changed !== "boolean") throw new Error("Update Mini to save a private receipt before sharing.");
      return changed;
    },
  };
}

export function matchesRehearsalShare(value: RehearsalPublication, pending: PendingRehearsalShare, person: string, workspace: string) {
  return value?.published === true && id(value.id) && value.portalVerifiedReplay === false &&
    value.author?.id === person && value.providerWorkspace?.id === workspace &&
    value.service?.id === pending.serviceId && value.service.revision === pending.revision &&
    value.reviewer?.id === pending.reviewerId && value.reviewerWorkspace?.id === pending.reviewerWorkspaceId &&
    value.comparisonDigest === pending.comparisonDigest && value.reviewBinding === pending.reviewBinding &&
    value.previousReview?.publicationId === pending.respondingTo;
}
