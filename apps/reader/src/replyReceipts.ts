import type { DraftKv } from "./reviewDrafts";
import type { ReplyReceipt } from "./review";

export type PendingReply = Omit<ReplyReceipt, "replyId"> & { reviewId: string; body: string };

const MAX_PENDING_REPLIES = 16;
const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const sameThread = (a: PendingReply, b: PendingReply) => a.reviewId === b.reviewId && a.commentId === b.commentId;
const positiveInt = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

function isPending(value: unknown): value is PendingReply {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<PendingReply>;
  return validId(p.reviewId) && validId(p.commentId) && validId(p.requestId) && p.requestId.length >= 16
    && positiveInt(p.revision) && positiveInt(p.page) && typeof p.contentHash === "string" && /^[a-f0-9]{64}$/.test(p.contentHash)
    && typeof p.body === "string" && p.body.length <= 4000 && !!p.body.trim();
}

export function matchesReply(pending: PendingReply, receipt: ReplyReceipt | undefined) {
  return !!receipt && validId(receipt.replyId) && pending.requestId === receipt.requestId
    && pending.commentId === receipt.commentId && pending.revision === receipt.revision
    && pending.contentHash === receipt.contentHash && pending.page === receipt.page;
}

export function replyReceiptStore(kv: DraftKv, account: string, workspace: string) {
  const key = `reader.pending-replies.v1:${encodeURIComponent(account)}`;
  async function read(): Promise<PendingReply[] | undefined> {
    const stored = await kv.get(key, workspace);
    if (stored === undefined) return undefined;
    if (Array.isArray(stored) && stored.length <= MAX_PENDING_REPLIES && stored.every(isPending)) return stored;
    throw new Error("Reader couldn't read the pending replies saved on this device.");
  }
  async function replace(before: PendingReply[] | undefined, after: PendingReply[]) {
    if (await kv.compareExchange?.(key, before, after.length ? after : undefined, workspace) !== true) {
      throw new Error("Pending replies changed in another Reader view. Reopen this panel to check.");
    }
  }
  return {
    list: async () => (await read()) ?? [],
    async begin(reply: PendingReply) {
      if (!isPending(reply)) throw new Error("Reader couldn't save the exact reply. Nothing was sent.");
      const before = await read();
      const rows = before ?? [];
      if (rows.some(r => sameThread(r, reply))) throw new Error("This thread already has an unconfirmed reply. Nothing was sent.");
      if (rows.length >= MAX_PENDING_REPLIES) throw new Error("Check an existing reply before sending another. Nothing was sent.");
      await replace(before, [...rows, reply]);
    },
    async confirm(reply: PendingReply, receipt: ReplyReceipt | undefined) {
      if (!matchesReply(reply, receipt)) throw new Error("Portal didn't confirm this exact reply. Nothing was sent again.");
      const before = await read();
      const matching = before?.find(r => sameThread(r, reply) && matchesReply(r, receipt));
      if (before && matching) await replace(before, before.filter(r => r !== matching));
    },
  };
}
