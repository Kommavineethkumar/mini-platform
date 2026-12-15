import type { DraftKv } from "./reviewDrafts";
import type { ReplyReceipt } from "./review";

export type PendingReply = Omit<ReplyReceipt, "replyId"> & { reviewId: string; body: string; savedDraftId?: string };

const MAX_PENDING_REPLIES = 16;
const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const sameThread = (a: PendingReply, b: PendingReply) => a.reviewId === b.reviewId && a.commentId === b.commentId;
const positiveInt = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export type ReplyDraft = Omit<PendingReply, "requestId" | "savedDraftId">;
export type SavedReply = ReplyDraft & { id: string };

function isDraft(value: unknown): value is ReplyDraft {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<ReplyDraft>;
  return validId(p.reviewId) && validId(p.commentId)
    && positiveInt(p.revision) && positiveInt(p.page) && typeof p.contentHash === "string" && /^[a-f0-9]{64}$/.test(p.contentHash)
    && typeof p.body === "string" && p.body.length <= 4000 && !!p.body.trim();
}

function isPending(value: unknown): value is PendingReply {
  if (!isDraft(value)) return false;
  const { requestId, savedDraftId } = value as Partial<PendingReply>;
  return validId(requestId) && requestId.length >= 16 && (savedDraftId === undefined || validId(savedDraftId));
}

export const matchesReplyDraft = (a: ReplyDraft, b: Omit<ReplyDraft, "body">) =>
  a.reviewId === b.reviewId && a.commentId === b.commentId && a.revision === b.revision
    && a.contentHash === b.contentHash && a.page === b.page;

export function savedReplyStore(kv: DraftKv, account: string, workspace: string) {
  const key = `reader.saved-reply-drafts.v1:${encodeURIComponent(account)}`;
  async function read(): Promise<SavedReply[] | undefined> {
    const rows = await kv.get(key, workspace);
    if (rows === undefined) return undefined;
    if (Array.isArray(rows) && rows.length <= MAX_PENDING_REPLIES
        && rows.every(row => isDraft(row) && validId((row as Partial<SavedReply>).id))) return rows;
    throw new Error("Reader couldn't read the reply drafts saved on this device.");
  }
  async function replace(before: SavedReply[] | undefined, after: SavedReply[]) {
    if (await kv.compareExchange?.(key, before, after.length ? after : undefined, workspace) !== true) {
      throw new Error("Saved replies changed in another Reader view. Reopen this panel to check.");
    }
  }
  return {
    list: async () => (await read()) ?? [],
    async keep(draft: ReplyDraft) {
      if (!isDraft(draft)) throw new Error("Reader couldn't save this exact reply draft.");
      const before = await read(), rows = before ?? [];
      if (rows.some(row => matchesReplyDraft(row, draft))) throw new Error("A draft for this comment is already saved here.");
      if (rows.length >= MAX_PENDING_REPLIES) throw new Error("Remove a saved reply before keeping another.");
      const next = [...rows, { ...draft, id: crypto.randomUUID() }];
      await replace(before, next);
      return next;
    },
    async remove(draft: SavedReply) {
      const before = await read();
      const exact = before?.find(row => row.id === draft.id && matchesReplyDraft(row, draft) && row.body === draft.body);
      if (!before || !exact) return before ?? [];
      const next = before.filter(row => row !== exact);
      await replace(before, next);
      return next;
    },
  };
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
      const next = [...rows, reply];
      await replace(before, next);
      return next;
    },
    async discardUnsent(reply: PendingReply) {
      const before = await read();
      const exact = before?.find(r => sameThread(r, reply) && r.requestId === reply.requestId);
      if (before && exact) await replace(before, before.filter(r => r !== exact));
    },
    async confirm(reply: PendingReply, receipt: ReplyReceipt | undefined) {
      if (!matchesReply(reply, receipt)) throw new Error("Portal didn't confirm this exact reply. Nothing was sent again.");
      const before = await read();
      const matching = before?.find(r => sameThread(r, reply) && matchesReply(r, receipt));
      if (!before || !matching) return before ?? [];
      const after = before.filter(r => r !== matching);
      await replace(before, after);
      return after;
    },
  };
}
