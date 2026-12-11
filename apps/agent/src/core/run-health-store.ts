// Run health storage: one text-free stamp per run, a ring of recent rows, and the Issue book. The keys and validators live
// in run-health-records.ts (store.ts imports them for a chat's deletion). Every function is safe to call from a run's path:
// none of them throws, and a run never changes because of them.
import { THRESHOLDS, factsOf } from "./run-health";
import type { RunStamp } from "./run-health";
import { applyStamp, ageBook, changeIssue, emptyBook } from "./run-health-issues";
import type { IssueBook, IssueChange } from "./run-health-issues";
import { FLOOR_KEY, ISSUES_KEY, RING_KEY, bookOf, bookWithoutRuns,  isNewerValue, ringOf, ringWithoutRuns, runStampKey } from "./run-health-records";
import type { Ring } from "./run-health-records";
import { evaluateRules, ringRowOf } from "./run-health-rules";
import type { RingRow } from "./run-health-rules";
import { updateKv, updateKvAtomic } from "./store";
import type { AgentStore } from "./store";
import type { KvStore, Run } from "./types";

export { FLOOR_KEY, ISSUES_KEY, RING_KEY, bookWithoutRuns, isNewerValue, ringWithoutRuns, runStampKey } from "./run-health-records";
export type { Ring } from "./run-health-records";
export type StampOutcome = "stamped" | "skipped_deleted" | "failed";

/** A run whose owner may still be alive (the same 30 s window `getRun` uses for a heartbeat). */
const LIVE_MS = 30_000;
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
 * replaces its ring row and stamp and leaves the book as it was (an Issue ignores a run id it already lists, and a hit this
 * run's earlier ring row already had is not counted again). A ring or book written by a newer version is left exactly as it is
 * and the call fails. Never throws; a host without atomic storage fails closed (nothing is written).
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
    let previous: RingRow | undefined;
    let newer = false;
    let scope: RingRow[] = [];
    // Rows older than the age limit go, as Issues do (`ageBook`); the count cap still holds.
    const oldest = now() - THRESHOLDS.ageDays * DAY_MS;
    await updateKvAtomic<Ring>(kv, RING_KEY, (cur) => {
      // A lost swap runs this again: nothing an earlier attempt set may survive into an attempt that writes nothing.
      stamp = undefined;
      previous = undefined;
      if (isNewerValue(cur)) return undefined;
      const all = ringOf(cur).rows;
      previous = all.find((r) => r.runId === run.id);
      const rows = all.filter((r) => r.runId !== run.id && r.startedAt >= oldest);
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

    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => {
      if (isNewerValue(cur)) { newer = true; return undefined; }
      return ageBook(applyStamp(bookOf(cur), done, scope, now(), previous), now());
    });
    // Before the stamp is written, so a stamp still means "fully applied"; a later sweep tries again.
    if (newer) return "failed";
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

/** A stamp a sweep can trust: an object with a string status and a `signals` array. Anything else is stamped again. */
const usableStamp = (v: unknown): v is { status: unknown } => isObject(v) && typeof v.status === "string" && Array.isArray(v.signals);

async function readFloor(kv: KvStore): Promise<number> {
  try {
    const v = await kv.get<unknown>(FLOOR_KEY);
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/**
 * Stamps finished runs nobody stamped (or stamped under another status, or with a stamp that cannot be read), oldest first.
 * What is never stamped is dropped by the run list's own fields before the window is cut and before anything is read: sub-agent
 * and dry runs, waiting runs, runs older than `ageDays` or than the last "Clear run health data" (ephemeral runs are not in the
 * run list at all). Of the newest `limit` runs left, one whose stamp is current by the list's status costs one small read; a run
 * record is read only for a run that may need a stamp (and for a running run, whose heartbeat says whether it is live). At most
 * `batch` runs are stamped per call (no limit when `batch` is absent: a person's own action wants a full pass); `more` says the
 * call stopped with stampable runs left, so a caller can come back soon.
 */
export async function backfillStamps(
  store: AgentStore, kv: KvStore, opts: { limit?: number; batch?: number; now?: () => number } = {},
): Promise<{ stamped: number; skipped: number; more?: true }> {
  const now = opts.now ?? Date.now;
  const out: { stamped: number; skipped: number; more?: true } = { stamped: 0, skipped: 0 };
  try {
    const oldest = Math.max(await readFloor(kv), now() - THRESHOLDS.ageDays * DAY_MS);
    const listed = (await store.listRuns())
      .filter((s) => s.parentRunId === undefined && !s.dryRun && s.status !== "waiting" && s.startedAt >= oldest)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, opts.limit ?? THRESHOLDS.sweepRuns)
      .reverse();
    let left = opts.batch ?? Number.POSITIVE_INFINITY;
    for (const summary of listed) {
      try {
        const stamp = await kv.get<unknown>(runStampKey(summary.id));
        if (usableStamp(stamp) && stamp.status === summary.status) continue;
        if (left <= 0) { out.more = true; break; }
        const run = await store.getRun(summary.id);
        // The list can lag the record: stamped under the run's current status is still nothing to do.
        if (usableStamp(stamp) && run && stamp.status === run.status) continue;
        const live = run !== undefined && run.status === "running" && now() - (run.resume?.heartbeatAt ?? run.startedAt) < LIVE_MS;
        if (!run || run.status === "waiting" || run.ephemeral || run.dryRun || run.parentRunId !== undefined || live) { out.skipped += 1; continue; }
        left -= 1;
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

/** One of the person's choices on one Issue, applied to the stored book. "unchanged": nothing fitted. "failed": nothing was written. Never throws. */
export async function changeIssueState(kv: KvStore, fp: string, change: IssueChange, now: () => number = Date.now): Promise<"changed" | "unchanged" | "failed"> {
  try {
    let outcome: "changed" | "unchanged" | "failed" = "unchanged";
    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => {
      // A retried callback starts clean: an earlier attempt's "changed" must not outlive a lost swap.
      outcome = "unchanged";
      if (isNewerValue(cur)) { outcome = "failed"; return undefined; }
      const book = bookOf(cur);
      const next = changeIssue(book, fp, change, now());
      if (next === book) return undefined;
      outcome = "changed";
      return next;
    });
    return outcome;
  } catch {
    return "failed";
  }
}

/**
 * The Issue book and the ring as stored, or `undefined` when the store could not be read or holds a newer version's value.
 * `readIssues` and `readRing` give an empty value then (right for the stamp path); a view must not show that as "no issues".
 */
export async function readHealthChecked(kv: KvStore): Promise<{ book: IssueBook; ring: Ring } | undefined> {
  try {
    const [book, ring] = await Promise.all([kv.get<unknown>(ISSUES_KEY), kv.get<unknown>(RING_KEY)]);
    if (isNewerValue(book) || isNewerValue(ring)) return undefined;
    return { book: bookOf(book), ring: ringOf(ring) };
  } catch {
    return undefined;
  }
}

const drop = (kv: KvStore, key: string): Promise<void> => (kv.delete ? kv.delete(key) : kv.set(key, null));

/**
 * "Clear run health data": the ring, the Issue book and every stamp this device knows (the run list and the ring name them),
 * and a floor, so a later sweep does not stamp the same runs again. Stamps of runs neither names age out with their
 * retention. `undefined` when the store could not be read or written.
 */
export async function clearRunHealth(store: AgentStore, kv: KvStore, now: () => number = Date.now): Promise<{ removed: number } | undefined> {
  try {
    const ids = new Set((await store.listRuns()).map((r) => r.id));
    for (const r of (await readRing(kv)).rows) ids.add(r.runId);
    await kv.set(FLOOR_KEY, now());
    let removed = 0;
    for (const id of ids) {
      if ((await kv.get<unknown>(runStampKey(id))) === undefined) continue;
      await drop(kv, runStampKey(id));
      removed += 1;
    }
    await drop(kv, RING_KEY);
    await drop(kv, ISSUES_KEY);
    return { removed };
  } catch {
    return undefined;
  }
}
