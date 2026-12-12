import { mini } from "./host";
import type { DeliverySubmissionReceipt } from "./portal";

export const submissionDigest = /^[a-f0-9]{64}$/;
export type PendingDelivery = {
  v: 1; deliverableId: string; reviewBinding: string; artifactDigest: string; expectedRevision: number;
};
export function deliveryReceiptStore(account:string,person:string,workspace:string,order:string,hostWorkspace?:string) {
  const key = async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([account,person,workspace,order])));
    return `delivery-submit:${Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")}`;
  };
  return {
    async read(): Promise<PendingDelivery | undefined> {
      const raw = await mini.kv.get<PendingDelivery>(await key(),hostWorkspace);
      if (raw == null) return undefined;
      if (raw.v !== 1 || typeof raw.deliverableId !== "string" || !raw.deliverableId ||
          !submissionDigest.test(raw.reviewBinding) || !submissionDigest.test(raw.artifactDigest) ||
          !Number.isSafeInteger(raw.expectedRevision) || raw.expectedRevision < 1) {
        throw new Error("Could not read this device's delivery check. Look at shared reports before submitting again.");
      }
      return raw;
    },
    async exchange(expected:PendingDelivery|undefined,next:PendingDelivery|undefined) {
      const ok = await mini.kv.compareExchange?.(await key(),expected,next,hostWorkspace);
      if (typeof ok !== "boolean") throw new Error("Update Mini to save a private submission check before sending.");
      return ok;
    },
  };
}
export const isDeliveryReceipt = (value:DeliverySubmissionReceipt, record:PendingDelivery, order:string) =>
  value?.workOrderId === order && value.deliverableId === record.deliverableId &&
  value.reviewBinding === record.reviewBinding && value.artifactDigest === record.artifactDigest &&
  value.revision === record.expectedRevision;
