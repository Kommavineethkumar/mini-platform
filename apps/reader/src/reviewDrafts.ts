// Explicitly kept drafts are private to this Reader account and workspace, never synced to Portal.
import type { Kv } from "@mini/sdk";
import { CONTEXT, MAX_QUOTE, type anchorFor, type ReviewRef } from "./review";

export type Draft = { ref: ReviewRef; body: string; passage: ReturnType<typeof anchorFor> };
export type DraftKv = Pick<Kv, "get" | "compareExchange">;
type SavedDraft = { id: string; state: "saved" | "pending"; hash: string; draft: Draft; requestId?: string };
const MAX_SAVED_DRAFTS = 8;
const ident = (v: unknown, n: number) => typeof v === "string" && v.length <= n && /^[A-Za-z0-9_-]+$/.test(v);
const bounded = (v: unknown, n: number) => typeof v === "string" && v.length <= n;
export const draftKey = (ref: Pick<ReviewRef, "reviewId" | "revision">, hash: string) =>
  JSON.stringify([ref.reviewId, ref.revision, hash]);

// Host storage may return the same JSON object with its fields in a different order.
export const samePassage = (a: Draft["passage"], b: Draft["passage"]) =>
  a === null || b === null ? a === b : a.quote === b.quote && a.prefix === b.prefix && a.suffix === b.suffix;

function isSaved(value: unknown): value is SavedDraft {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<SavedDraft>;
  const d = v.draft;
  return ident(v.id, 80) && (v.state === "saved" || v.state === "pending") && /^[a-f0-9]{64}$/.test(v.hash ?? "")
    && (v.requestId === undefined || (v.state === "pending" && ident(v.requestId, 80) && v.requestId.length >= 16))
    && !!d && !!d.ref && ident(d.ref.reviewId, 80) && Number.isSafeInteger(d.ref.revision) && d.ref.revision > 0
    && Number.isSafeInteger(d.ref.page) && d.ref.page > 0 && bounded(d.body, 4000) && !!d.body.trim()
    && (d.passage === null ? d.ref.quote === undefined : !!d.passage && bounded(d.passage.quote, MAX_QUOTE)
      && !!d.passage.quote && d.ref.quote === d.passage.quote
      && bounded(d.passage.prefix, CONTEXT) && bounded(d.passage.suffix, CONTEXT));
}

export function reviewDraftStore(kv: DraftKv, account: string, workspace: string) {
  const key = `reader.review-drafts.v1:${encodeURIComponent(account)}`;
  async function read() {
    const raw = await kv.get(key, workspace);
    if (raw === undefined) return undefined;
    if (Array.isArray(raw) && raw.length <= MAX_SAVED_DRAFTS && raw.every(isSaved)) return raw;
    throw new Error("Mini couldn't read the drafts saved on this device.");
  }
  async function replace(before: SavedDraft[] | undefined, after: SavedDraft[]) {
    if (await kv.compareExchange?.(key, before, after.length ? after : undefined, workspace) !== true) {
      throw new Error("The saved draft changed in another Reader view, or storage is unavailable. Reopen this panel to check.");
    }
  }
  return {
    list: async () => (await read()) ?? [],
    async keep(hash: string, draft: Draft) {
      const entry = { id:crypto.randomUUID(), state:"saved" as const, hash, draft };
      if (!isSaved(entry)) throw new Error("Reader couldn't save this exact draft.");
      const before = await read();
      const rows = before ?? [];
      if (rows.some(x => draftKey(x.draft.ref, x.hash) === draftKey(draft.ref, hash))) throw new Error("A draft for this revision is already saved on this device.");
      if (rows.length >= MAX_SAVED_DRAFTS) throw new Error("Finish a saved review draft before keeping another.");
      const next = [...rows, entry];
      await replace(before, next);
      return next;
    },
    async beginPending(hash: string, draft: Draft, requestId: string) {
      const entry = { id:requestId, state:"pending" as const, hash, draft, requestId };
      if (!isSaved(entry)) throw new Error("Reader couldn't save the exact comment check. Nothing was sent.");
      const before = await read();
      const rows = before ?? [];
      if (rows.some(x => x.state === "pending" && draftKey(x.draft.ref, x.hash) === draftKey(draft.ref, hash))) {
        throw new Error("Check the earlier comment first. Nothing was sent.");
      }
      if (rows.length >= MAX_SAVED_DRAFTS) throw new Error("Reader's private draft storage is full. Nothing was sent.");
      const next = [...rows, entry];
      await replace(before, next);
      return next;
    },
    async markPending(id: string, hash: string, draft: Draft, requestId?: string) {
      const before = await read();
      const entry = before?.find(x => x.id === id && x.state === "saved" && x.hash === hash
        && draftKey(x.draft.ref, x.hash) === draftKey(draft.ref, hash)
        && x.draft.ref.page === draft.ref.page && samePassage(x.draft.passage, draft.passage));
      if (!before || !entry) throw new Error("This saved draft is no longer ready to send. Nothing was sent.");
      if (before.some(x => x.state === "pending" && draftKey(x.draft.ref, x.hash) === draftKey(draft.ref, hash))) {
        throw new Error("Check the earlier comment first. Nothing was sent.");
      }
      const pending: SavedDraft = { ...entry, state:"pending", draft, ...(requestId ? { requestId } : {}) };
      if (!isSaved(pending)) throw new Error("Reader couldn't save the exact comment check. Nothing was sent.");
      await replace(before, before.map(x => x === entry ? pending : x));
    },
    async restoreUnsent(id: string, requestId: string | undefined) {
      const before = await read();
      const entry = before?.find(x => x.id === id && x.state === "pending" && x.requestId === requestId);
      if (!before || !entry) throw new Error("Reader couldn't restore this unsent draft. Nothing was sent.");
      const saved: SavedDraft = { id:entry.id, state:"saved", hash:entry.hash, draft:entry.draft };
      await replace(before, before.map(x => x === entry ? saved : x));
    },
    async clearPending(id: string) {
      const before = await read();
      if (!before?.some(x => x.id === id && x.state === "pending")) return before ?? [];
      const next = before.filter(x => x.id !== id);
      await replace(before, next);
      return next;
    },
  };
}
