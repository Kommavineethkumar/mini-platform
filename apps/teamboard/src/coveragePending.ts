import type { Kv } from "@mini/sdk";
import type { CoverageSubmission } from "./portal";

type CoverageScope = { account: string; workspace: string; project: string; sender: string; task: string };
const FIELDS = ["toUserId", "requestId", "workflowRevision", "reviewedTaskRevision"] as const;

function valid(value: unknown): value is CoverageSubmission {
  if (!value || typeof value !== "object" || Object.keys(value).length !== FIELDS.length) return false;
  const item = value as Partial<CoverageSubmission>;
  const { requestId, reviewedTaskRevision } = item;
  return FIELDS.every(field => { const text = item[field]; return typeof text === "string" && text.length > 0 && text.length <= 256; })
    && typeof requestId === "string" && /^[A-Za-z0-9_-]{16,80}$/.test(requestId)
    && typeof reviewedTaskRevision === "string" && /^[a-f0-9]{64}$/.test(reviewedTaskRevision);
}

/** Private metadata only. One recoverable in-flight offer for the same signed-in person and task. */
export function coveragePending(kv: Pick<Kv, "get" | "compareExchange">, scope: CoverageScope) {
  const { account, workspace, project, sender, task } = scope;
  const key = `teamboard.coverage-pending.v1:${JSON.stringify([account, workspace, project, sender, task])}`;
  return {
    async read(): Promise<CoverageSubmission | undefined> {
      const value = await kv.get(key, workspace);
      if (value === undefined) return undefined;
      if (!valid(value)) throw new Error("Mini could not read the saved review offer check.");
      return value;
    },
    async save(entry: CoverageSubmission) {
      if (!valid(entry)) throw new Error("Mini could not save the exact review offer.");
      return await kv.compareExchange?.(key, undefined, entry, workspace) === true;
    },
    async clear(entry: CoverageSubmission) {
      return await kv.compareExchange?.(key, entry, undefined, workspace) === true;
    },
  };
}

export type CoverageReceiptStore = ReturnType<typeof coveragePending>;
