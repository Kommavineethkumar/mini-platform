// Run health storage: one text-free stamp per run, a ring of recent rows, and the Issue book. The keys and validators live
// in run-health-records.ts (store.ts imports them for a chat's deletion). Every function is safe to call from a run's path:
// none of them throws, and a run never changes because of them.
import { THRESHOLDS, factsOf } from "./run-health";
import type { RunStamp } from "./run-health";
import { applyStamp, ageBook, emptyBook } from "./run-health-issues";
import type { IssueBook } from "./run-health-issues";
import { ISSUES_KEY, RING_KEY, bookOf, bookWithoutRuns, ringOf, ringWithoutRuns, runStampKey } from "./run-health-records";
import type { Ring } from "./run-health-records";
import { evaluateRules, ringRowOf } from "./run-health-rules";
import type { RingRow } from "./run-health-rules";
import { updateKv, updateKvAtomic } from "./store";
import type { AgentStore } from "./store";
import type { KvStore, Run } from "./types";

export { ISSUES_KEY, RING_KEY, bookWithoutRuns, ringWithoutRuns, runStampKey } from "./run-health-records";
export type { Ring } from "./run-health-records";
export type StampOutcome = "stamped" | "skipped_deleted" | "failed";

/** A run whose owner may still be alive (the same 30 s window `getRun` uses for a heartbeat). */
const LIVE_MS = 30_000;
const BACKFILL_LIMIT = 200;
const DAY_MS = 86_400_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export async function readRing(kv: KvStore): Promise<Ring> {
  try {
    return ringOf(await kv.get<unknown>(RING_KEY));
  } catch {
    return { v: 1, rows: [] };
  }
}

export async function readIssues(kv: KvStore): Promise<IssueBook> {
  try {
    return bookOf(await kv.get<unknown>(ISSUES_KEY));
  } catch {
    return emptyBook();
  }
}

/**
 * Stamps one finished run: ring row, Issue book, then the stamp, so a stamp means "fully applied". Stamping a run again
 * replaces its ring row and stamp and leaves the book as it was (an Issue ignores a run id it already lists). Never throws; a host without atomic storage fails closed (nothing is written).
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
    // Rows older than the age limit go, as Issues do (`ageBook`); the count cap still holds.
    const oldest = now() - THRESHOLDS.ageDays * DAY_MS;
    await updateKvAtomic<Ring>(kv, RING_KEY, (cur) => {
      const rows = ringOf(cur).rows.filter((r) => r.runId !== run.id && r.startedAt >= oldest);
      const earlier = rows.filter((r) => r.subject === facts.subject && r.startedAt < facts.startedAt);
      const built: RunStamp = { ...facts, signals: evaluateRules(facts, earlier), ...(opts.backfilled ? { backfilled: true as const } : {}) };
      const next = [...rows, ringRowOf(built)].filter((r) => r.startedAt >= oldest).sort((a, b) => a.startedAt - b.startedAt).slice(-THRESHOLDS.ringMax);
      stamp = built;
      // Only rows up to this run's own start: an old run is never judged against runs that came after it.
      scope = next.filter((r) => r.subject === facts.subject && r.startedAt <= facts.startedAt);
      return { v: 1, rows: next };
    });
    if (!stamp) return "failed";
    const done = stamp;

    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => ageBook(applyStamp(bookOf(cur), done, scope, now()), now()));
    await updateKv<RunStamp>(kv, runStampKey(run.id), () => done);

    // The chat may have been deleted while this ran (its deletion's clean-up may have run before these writes landed): its
    // stamp, ring row and Issues must not outlive it.
    if (await store.isDeleted(run.conversationId)) {
      await kv.delete?.(runStampKey(run.id));
      const ids = new Set([run.id]);
      const bot = facts.subject.startsWith("bot:") ? facts.subject : undefined;
      try {
        await updateKvAtomic<Ring>(kv, RING_KEY, (cur) => {
          const ring = ringOf(cur);
          return ring.rows.some((r) => r.runId === run.id) ? ringWithoutRuns(ring, ids) : undefined;
        });
        await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => {
          const book = bookOf(cur);
          return book.issues.some((i) => i.subject === bot || i.runIds.includes(run.id)) ? bookWithoutRuns(book, ids, bot) : undefined;
        });
      } catch {
        // A row or run id left behind ages out (`ageDays`); the stamp, the record that counts, is already gone.
      }
      return "skipped_deleted";
    }
    return "stamped";
  } catch {
    return "failed";
  }
}

/** Stamps finished runs nobody stamped (or stamped under another status): the newest `limit` runs, oldest first. */
export async function backfillStamps(
  store: AgentStore, kv: KvStore, opts: { limit?: number; now?: () => number } = {},
): Promise<{ stamped: number; skipped: number }> {
  const now = opts.now ?? Date.now;
  const out = { stamped: 0, skipped: 0 };
  try {
    const ids = (await store.listRuns())
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, opts.limit ?? BACKFILL_LIMIT)
      .reverse()
      .map((r) => r.id);
    for (const id of ids) {
      try {
        const stamp = await kv.get<unknown>(runStampKey(id));
        const run = await store.getRun(id);
        // Already stamped under the run's current status: neither stamped nor skipped.
        if (stamp !== undefined && (!run || (isObject(stamp) && stamp.status === run.status))) continue;
        // A run older than the ring's age limit would leave a stamp whose row is dropped at once.
        const tooOld = run !== undefined && run.startedAt < now() - THRESHOLDS.ageDays * DAY_MS;
        const live = run !== undefined && run.status === "running" && now() - (run.resume?.heartbeatAt ?? run.startedAt) < LIVE_MS;
        if (!run || run.status === "waiting" || run.ephemeral || run.dryRun || run.parentRunId !== undefined || live || tooOld) { out.skipped += 1; continue; }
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
