import { mini } from "./host";

const submissionId = /^\d{13}-[a-f0-9]{32}$/;
export type ComputeSubmissionReceipt =
  | { state: "admitted"; jobId: string; admittedAt: number }
  | { state: "unconfirmed"; canClose: boolean }
  | { state: "closed_without_admission"; closedAt: number }
  | { state: "expired" };
export type PendingComputeSubmission =
  | { v: 1; id: string }
  | { v: 2; id: string; fingerprint: string; retryId?: string };
type NumericBody = { kind: string; input: Record<string, unknown> };
const nonce = () => crypto.randomUUID().replaceAll("-", "");
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const digest = async (value: unknown) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))));
export const computeSubmissionFingerprint = (id: string, body: NumericBody) =>
  digest(["mini.compute-numeric-review.v2", id, body.kind, body.input.op, body.input.values]);
export const retryComputeSubmission = (marker: Extract<PendingComputeSubmission, { v: 2 }>) => ({ ...marker, retryId: nonce() });
export const computeSubmissionCanRetry = (id: string, now = Date.now()) => now < Number(id.slice(0, 13)) + 10 * 60_000;

export async function newComputeSubmission(body: NumericBody): Promise<PendingComputeSubmission> {
  const id = `${Date.now()}-${nonce()}`;
  return { v: 2, id, fingerprint: await computeSubmissionFingerprint(id, body) };
}

export function computeSubmissionReceipt(value: unknown, pool: string, id: string): ComputeSubmissionReceipt {
  const r = value as Record<string, unknown> | null;
  if (r?.receiptVersion === 1 && r.poolId === pool && r.submissionId === id) {
    if (r.state === "unconfirmed") return { state: r.state, canClose: r.canClose === true };
    if (r.state === "expired") return { state: r.state };
    if (r.state === "closed_without_admission" && typeof r.closedAt === "number" &&
        Number.isSafeInteger(r.closedAt) && r.closedAt > 0 && r.jobId === undefined) {
      return { state: r.state, closedAt: r.closedAt };
    }
    if (r.state === "admitted" && typeof r.jobId === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(r.jobId)
        && typeof r.admittedAt === "number" && Number.isSafeInteger(r.admittedAt) && r.admittedAt > 0) {
      return { state: "admitted", jobId: r.jobId, admittedAt: r.admittedAt };
    }
  }
  throw new Error("Portal could not verify this exact submission.");
}

export function computeSubmissionStore(account: string, person: string, org: string, pool: string, workspace: string | undefined) {
  const key = async () => {
    if (!workspace) throw new Error("Open a Mini workspace before submitting a numeric job with a receipt.");
    return `compute-submission:${await digest(["mini.compute-submission.v1", account, person, org, pool])}`;
  };
  return {
    async read(): Promise<PendingComputeSubmission | undefined> {
      const raw = await mini.kv.get<Record<string, unknown>>(await key(), workspace);
      if (raw == null) return undefined;
      if (typeof raw.id === "string" && submissionId.test(raw.id)) {
        if (raw.v === 1) return { v: 1, id: raw.id };
        if (raw.v === 2 && typeof raw.fingerprint === "string" && /^[a-f0-9]{64}$/.test(raw.fingerprint)
          && (raw.retryId === undefined || typeof raw.retryId === "string" && /^[a-f0-9]{32}$/.test(raw.retryId))) {
          return { v: 2, id: raw.id, fingerprint: raw.fingerprint, ...(raw.retryId ? { retryId: raw.retryId } : {}) };
        }
      }
      throw new Error("The saved compute submission cannot be opened. Check the queue before submitting again.");
    },
    async exchange(before: PendingComputeSubmission | undefined, after: PendingComputeSubmission | undefined): Promise<boolean> {
      const result = await mini.kv.compareExchange?.(await key(), before, after, workspace);
      if (typeof result !== "boolean") throw new Error("Update Mini so Portal can save an exact submission check before sending.");
      return result;
    },
  };
}
