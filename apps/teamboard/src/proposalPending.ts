import type { Kv } from "@mini/sdk";

type ProposalScope = { account: string; workspace: string; project: string; actor: string; task: string };
export type PendingProposal = { requestId: string; mergeRevision: string };

function valid(value: unknown): value is PendingProposal {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return false;
  const entry = value as Partial<PendingProposal>;
  return typeof entry.requestId === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(entry.requestId) &&
    typeof entry.mergeRevision === "string" && /^[a-f0-9]{64}$/.test(entry.mergeRevision);
}

/** A private pointer, not a draft: never saves task content, proposals or choices. */
export function proposalPending(kv: Pick<Kv, "get" | "compareExchange">, scope: ProposalScope) {
  const { account, workspace, project, actor, task } = scope;
  const key = `teamboard.proposal-pending.v1:${JSON.stringify([account,workspace,project,actor,task])}`;
  return {
    async read(): Promise<PendingProposal | undefined> {
      const entry = await kv.get(key, workspace);
      if (entry === undefined) return undefined;
      if (!valid(entry)) throw new Error("Mini could not read this saved merge check.");
      return entry;
    },
    async save(entry: PendingProposal) {
      if (!valid(entry)) throw new Error("Mini could not save this exact merge check.");
      return await kv.compareExchange?.(key, undefined, entry, workspace) === true;
    },
    async clear(entry: PendingProposal) {
      return await kv.compareExchange?.(key, entry, undefined, workspace) === true;
    },
  };
}

export type ProposalReceiptStore = ReturnType<typeof proposalPending>;
