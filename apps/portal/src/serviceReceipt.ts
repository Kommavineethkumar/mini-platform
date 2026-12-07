import { mini } from "./host";

export interface PendingServiceReceipt { v: 1; id: string; revision: number; team: string; key: string; digest: string }
const id = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(x);
const hash = /^[0-9a-f]{64}$/;

async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export const serviceRequestDigest = (objective: string, acceptance: string, key: string) =>
  digest(["mini.service-request.v1", key, objective, acceptance]);

export function privateReceiptStore(account: string, person: string, workspace: string, hostWorkspace: string | undefined) {
  const name = () => digest([account, person, workspace]).then(s => `agent-service-receipt:${s}`);
  return {
    async read(): Promise<PendingServiceReceipt | undefined> {
      const raw = await mini.kv.get<Partial<PendingServiceReceipt>>(await name(), hostWorkspace);
      if (raw == null) return undefined;
      if (raw.v !== 1 || !id(raw.id) || !id(raw.team) || !id(raw.key) ||
          typeof raw.revision !== "number" || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
          typeof raw.digest !== "string" || !hash.test(raw.digest)) {
        throw new Error("The saved request receipt could not be opened. Check your work orders before sending another.");
      }
      return { v: 1, id: raw.id, revision: raw.revision, team: raw.team, key: raw.key, digest: raw.digest };
    },
    async exchange(expected: PendingServiceReceipt | undefined, replacement: PendingServiceReceipt | undefined) {
      const changed = await mini.kv.compareExchange?.(await name(), expected, replacement, hostWorkspace);
      if (typeof changed !== "boolean") throw new Error("Update Mini so Portal can save a private request receipt before sending.");
      return changed;
    },
  };
}

export interface PendingOwnershipDecision {
  v: 1; service: string; offer: string; revision: number; action: "accept" | "decline"; retryId?: string;
}

export function ownershipDecisionStore(account: string, person: string, team: string, hostWorkspace?: string) {
  const key = () => digest(["mini.service-ownership-decision.v1", account, person, team]).then(s => `agent-service-ownership:${s}`);
  return {
    async read(): Promise<PendingOwnershipDecision | undefined> {
      if (!hostWorkspace) throw new Error("Open the original Mini workspace to check your ownership decision.");
      const raw = await mini.kv.get<Partial<PendingOwnershipDecision>>(await key(), hostWorkspace);
      if (raw == null) return undefined;
      if (raw.v !== 1 || !id(raw.offer) || !id(raw.service) || !Number.isSafeInteger(raw.revision) ||
        typeof raw.revision !== "number" || raw.revision < 1 || (raw.action !== "accept" && raw.action !== "decline") ||
        (raw.retryId !== undefined && !id(raw.retryId))) {
        throw new Error("The private ownership decision could not be read. Nothing was sent again.");
      }
      return { v: 1, service: raw.service, offer: raw.offer, revision: raw.revision, action: raw.action,
        ...(raw.retryId ? { retryId: raw.retryId } : {}) };
    },
    async exchange(before: PendingOwnershipDecision | undefined, after: PendingOwnershipDecision | undefined) {
      if (!hostWorkspace) throw new Error("Open the original Mini workspace before deciding.");
      const done = await mini.kv.compareExchange?.(await key(), before, after, hostWorkspace);
      if (typeof done !== "boolean") throw new Error("Update Mini so Portal can keep a private decision receipt.");
      return done;
    },
  };
}
