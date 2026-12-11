// Run health storage: one text-free stamp per run, a ring of recent rows, and the Issue book. Key builders live here, not
// in store.ts. Every function is safe to call from a run's path: none of them throws, and a run never changes because of them.
import { THRESHOLDS, factsOf } from "./run-health";
import type { RunStamp } from "./run-health";
import { applyStamp, ageBook, emptyBook } from "./run-health-issues";
import type { IssueBook } from "./run-health-issues";
import { evaluateRules, ringRowOf } from "./run-health-rules";
import type { RingRow } from "./run-health-rules";
import { updateKv, updateKvAtomic } from "./store";
import type { AgentStore } from "./store";
import type { KvStore, Run } from "./types";

export const runStampKey = (runId: string) => `runstamp:${runId}`;
export const RING_KEY = "rh:ring";
export const ISSUES_KEY = "rh:issues";

export interface Ring { v: 1; rows: RingRow[] }
export type StampOutcome = "stamped" | "skipped_deleted" | "failed";

/** A run whose owner may still be alive (the same 30 s window `getRun` uses for a heartbeat). */
const LIVE_MS = 30_000;
const BACKFILL_LIMIT = 200;

const ringOf = (v: unknown): Ring => {
  const ring = v as Partial<Ring> | null | undefined;
  return ring?.v === 1 && Array.isArray(ring.rows) ? { v: 1, rows: ring.rows } : { v: 1, rows: [] };
};
const bookOf = (v: unknown): IssueBook => {
  const book = v as Partial<IssueBook> | null | undefined;
  return book?.v === 1 && Array.isArray(book.issues) ? { v: 1, issues: book.issues } : emptyBook();
};

export async function readRing(kv: KvStore): Promise<Ring> {
  return ringOf(await kv.get<unknown>(RING_KEY));
}

export async function readIssues(kv: KvStore): Promise<IssueBook> {
  return bookOf(await kv.get<unknown>(ISSUES_KEY));
}

/**
 * Stamps one finished run: ring row, stamp, then the Issue book. Stamping a run again replaces its ring row and stamp and
 * leaves the book as it was. Never throws; a host without atomic storage fails closed (nothing is written).
 */
export async function stampRun(
  store: AgentStore, kv: KvStore, run: Run, opts: { backfilled?: boolean; now?: () => number } = {},
): Promise<StampOutcome> {
  const now = opts.now ?? Date.now;
  try {
    const conv = await store.getConversation(run.conversationId);
    if (!conv || (await store.isDeleted(run.conversationId))) return "skipped_deleted";
    const facts = factsOf(run, conv);

    // The ring is read, the rules run on it and the row is written in one compare-and-swap, so the row carries its own hits.
    let stamp: RunStamp | undefined;
    let scope: RingRow[] = [];
    await updateKvAtomic<Ring>(kv, RING_KEY, (cur) => {
      const rows = ringOf(cur).rows.filter((r) => r.runId !== run.id);
      const earlier = rows.filter((r) => r.subject === facts.subject && r.startedAt < facts.startedAt);
      const built: RunStamp = { ...facts, signals: evaluateRules(facts, earlier), ...(opts.backfilled ? { backfilled: true as const } : {}) };
      const next = [...rows, ringRowOf(built)].sort((a, b) => a.startedAt - b.startedAt).slice(-THRESHOLDS.ringMax);
      stamp = built;
      scope = next.filter((r) => r.subject === facts.subject);
      return { v: 1, rows: next };
    });
    if (!stamp) return "failed";
    const done = stamp;

    await updateKv<RunStamp>(kv, runStampKey(run.id), () => done);
    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => ageBook(applyStamp(bookOf(cur), done, scope, now()), now()));

    // The chat may have been deleted while this ran: its stamp must not outlive it.
    if (await store.isDeleted(run.conversationId)) {
      await kv.delete?.(runStampKey(run.id));
      return "skipped_deleted";
    }
    return "stamped";
  } catch {
    return "failed";
  }
}

/** Stamps finished runs nobody stamped, newest first, up to `limit` runs looked at. */
export async function backfillStamps(
  store: AgentStore, kv: KvStore, opts: { limit?: number; now?: () => number } = {},
): Promise<{ stamped: number; skipped: number }> {
  const now = opts.now ?? Date.now;
  const out = { stamped: 0, skipped: 0 };
  try {
    const ids = (await store.listRuns())
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, opts.limit ?? BACKFILL_LIMIT)
      .map((r) => r.id);
    for (const id of ids) {
      try {
        if ((await kv.get<unknown>(runStampKey(id))) !== undefined) continue; // already stamped: neither stamped nor skipped
        const run = await store.getRun(id);
        const live = run !== undefined && (run.status === "running" || run.status === "waiting")
          && now() - (run.resume?.heartbeatAt ?? run.startedAt) < LIVE_MS;
        if (!run || run.ephemeral || run.dryRun || run.parentRunId !== undefined || live) { out.skipped += 1; continue; }
        if ((await stampRun(store, kv, run, { backfilled: true, now })) === "stamped") out.stamped += 1;
        else out.skipped += 1;
      } catch {
        out.skipped += 1;
      }
    }
  } catch {
    // A sweep that cannot read the run index stamps nothing.
  }
  return out;
}
