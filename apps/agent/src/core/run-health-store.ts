// Run health storage: one text-free stamp per run, a ring of recent rows, and the Issue book. The keys and validators live
// in run-health-records.ts (store.ts imports them for a chat's deletion). Every function is safe to call from a run's path:
// none of them throws, and a run never changes because of them.
import { readBotHistory } from "./bot-history";
import { THRESHOLDS, factsOf } from "./run-health";
import type { RunStamp } from "./run-health";
import { applyBotEvent, applyStamp, ageBook, changeIssue, closeCircuitIssue, emptyBook } from "./run-health-issues";
import type { IssueBook, IssueChange } from "./run-health-issues";
import { ALERT_DEVICE_KEY, FLOOR_KEY, ISSUES_KEY, RING_KEY, alertBotKey, bookOf, bookWithoutRuns, dropKey, isNewerValue, ringOf, ringWithoutRuns, runStampKey } from "./run-health-records";
import type { Ring } from "./run-health-records";
import { evaluateRules, ringRowOf } from "./run-health-rules";
import type { RingRow } from "./run-health-rules";
import { versionStampOf } from "./run-health-versions";
import type { VersionStamp } from "./run-health-versions";
import { updateKv, updateKvAtomic } from "./store";
import type { AgentStore } from "./store";
import type { KvStore, Run } from "./types";

export { FLOOR_KEY, ISSUES_KEY, RING_KEY, bookWithoutRuns, isNewerValue, ringWithoutRuns, runStampKey } from "./run-health-records";
export type { Ring } from "./run-health-records";
export type StampOutcome = "stamped" | "skipped_deleted" | "skipped_cleared" | "failed";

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

/** `rows` (oldest first) keeping at most `per` newest rows of each subject; order is preserved. */
function capRingPerSubject(rows: RingRow[], per: number): RingRow[] {
  const seen = new Map<string, number>();
  const keep = new Set<RingRow>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!r) continue;
    const n = (seen.get(r.subject) ?? 0) + 1;
    seen.set(r.subject, n);
    if (n <= per) keep.add(r);
  }
  return rows.filter((r) => keep.has(r));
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
    // Read from the bot's own history, so a stamp written later (a backfill) still names the version the run started under.
    let version: VersionStamp = {};
    if (facts.subject.startsWith("bot:")) {
      try { version = versionStampOf(run, conv, await readBotHistory(kv, run.conversationId), now()); } catch { /* a stamp without a version is still a stamp */ }
    }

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
      const built: RunStamp = { ...facts, ...version, signals: evaluateRules(facts, earlier), ...(opts.backfilled ? { backfilled: true as const } : {}) };
      const next = capRingPerSubject([...rows, ringRowOf(built)].filter((r) => r.startedAt >= oldest).sort((a, b) => a.startedAt - b.startedAt), THRESHOLDS.ringPerSubject).slice(-THRESHOLDS.ringMax);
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

    // A backfilled run from before the last "Clear run health data": a Clear may have landed while the three writes above were in flight.
    if (opts.backfilled && run.startedAt <= (await readFloor(kv))) {
      await takeBack(kv, run, undefined);
      return "skipped_cleared";
    }
    // The chat may have been deleted while this ran (its deletion's clean-up may have run before these writes landed): its
    // stamp, ring row and Issues must not outlive it.
    if (await store.isDeleted(run.conversationId)) {
      await takeBack(kv, run, facts.subject);
      return "skipped_deleted";
    }
    return "stamped";
  } catch {
    return "failed";
  }
}

/**
 * Removes what `stampRun` wrote for `run`: its stamp, its ring row, its run id in the book. Best effort: a row left behind ages
 * out; the stamp, the record that counts, goes first. With a `subject` (a deleted chat) every Issue of that bot goes too; without
 * one (a Clear) only this run's own mark goes, so an Issue a later run of the same bot opened is left alone.
 */
async function takeBack(kv: KvStore, run: Run, subject: string | undefined): Promise<void> {
  await dropKey(kv, runStampKey(run.id)).catch(() => undefined);
  const ids = new Set([run.id]);
  const bot = subject?.startsWith("bot:") ? subject : undefined;
  try {
    await updateKvAtomic<Ring>(kv, RING_KEY, (cur) => {
      const ring = ringOf(cur);
      return ring.rows.some((r) => r.runId === run.id) ? ringWithoutRuns(ring, ids) : undefined;
    });
    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => {
      const book = bookOf(cur);
      if (!book.issues.some((i) => i.subject === bot || i.runIds.includes(run.id))) return undefined;
      const trimmed = bookWithoutRuns(book, ids, bot);
      // An Issue that only this run had hit goes with it; one other runs also hit keeps their ids.
      const mine = new Set(book.issues.filter((i) => i.runIds.includes(run.id) && i.runIds.every((id) => id === run.id)).map((i) => i.fp));
      return { ...trimmed, issues: trimmed.issues.filter((i) => !mine.has(i.fp)) };
    });
  } catch {
    // A row or run id left behind ages out (`ageDays`); the stamp, the record that counts, is already gone.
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
 * "Off means not recorded": the switch was seen off at `at`, so no run that started before it may be stamped later. Raises the
 * floor, never lowers it (a later Clear or a second sighting cannot move it back). "failed" instead of a throw.
 */
export async function raiseFloor(kv: KvStore, at: number): Promise<"raised" | "unchanged" | "failed"> {
  try {
    let outcome: "raised" | "unchanged" = "unchanged";
    await updateKv<number>(kv, FLOOR_KEY, (cur) => {
      outcome = "unchanged"; // a lost swap runs this again
      if (typeof cur === "number" && Number.isFinite(cur) && cur >= at) return undefined;
      outcome = "raised";
      return at;
    });
    return outcome;
  } catch {
    return "failed";
  }
}

/** The platform's reading of the person's switch: `false` is the only off. Seeing it off raises the floor first. Never throws. */
export async function runHealthSettingOf(value: unknown, kv: KvStore, now: () => number = Date.now): Promise<boolean | undefined> {
  if (value === false) {
    await raiseFloor(kv, now());
    return false;
  }
  return value === true ? true : undefined;
}

/**
 * Stamps finished runs nobody stamped (or stamped under another status, or with a stamp that cannot be read), oldest first.
 * What is never stamped is dropped by the run list's own fields before the window is cut and before anything is read: sub-agent
 * and dry runs, waiting runs, runs older than `ageDays` or than the last "Clear run health data" (ephemeral runs are not in the
 * run list at all). Of the newest `limit` runs left, one whose stamp is current by the list's status costs one small read; a run
 * record is read only for a run that may need a stamp (and for a running run, whose heartbeat says whether it is live). At most
 * `batch` runs are stamped per call (no limit when `batch` is absent: a person's own action wants a full pass); `more` says the
 * call stopped with stampable runs left, so a caller can come back soon. A run whose stamp could not be written holds no slot
 * and never makes `more` true: only a written stamp counts as progress, and a pass makes at most `batch x sweepTriesPerBatch`
 * attempts. A caller that passes `failed` leaves such a run alone until `stampRetryMs` have passed. The clear floor (raised by a Clear and by the switch being seen
 * off) is read again for each run that needs a stamp, so a pass never outlives a "Clear run health data" that landed while it ran.
 */
export async function backfillStamps(
  store: AgentStore, kv: KvStore,
  opts: { limit?: number; batch?: number; now?: () => number; failed?: Map<string, number> } = {},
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
    let tries = 0;
    const triesCap = opts.batch === undefined ? Number.POSITIVE_INFINITY : opts.batch * THRESHOLDS.sweepTriesPerBatch;
    // Batch-read existing stamps in one getMany round-trip instead of up to 200 sequential kv.get RPCs.
    let prefetchedStamps: Map<string, unknown> | undefined;
    if (kv.getMany && listed.length > 1) {
      const checkIds = listed
        .filter((s) => {
          const retryAt = opts.failed?.get(s.id);
          return retryAt === undefined || retryAt <= now();
        })
        .map((s) => s.id);
      if (checkIds.length > 1) {
        const vals = await kv.getMany(checkIds.map(runStampKey)).catch(() => undefined);
        if (vals) {
          prefetchedStamps = new Map();
          for (let i = 0; i < checkIds.length; i++) prefetchedStamps.set(checkIds[i], vals[i]);
        }
      }
    }
    for (const summary of listed) {
      try {
        // A run whose stamp could not be written is left alone until `retryAt`, and it costs no read.
        const retryAt = opts.failed?.get(summary.id);
        if (retryAt !== undefined && retryAt > now()) { out.skipped += 1; continue; }
        const stamp = prefetchedStamps ? prefetchedStamps.get(summary.id) : await kv.get<unknown>(runStampKey(summary.id));
        if (usableStamp(stamp) && stamp.status === summary.status) continue;
        if (left <= 0) { out.more = true; break; }
        if (tries >= triesCap) break; // bounded work: no `more`, only real stamps say there is progress to make
        const run = await store.getRun(summary.id);
        // The list can lag the record: stamped under the run's current status is still nothing to do.
        if (usableStamp(stamp) && run && stamp.status === run.status) continue;
        const live = run !== undefined && run.status === "running" && now() - (run.resume?.heartbeatAt ?? run.startedAt) < LIVE_MS;
        if (!run || run.status === "waiting" || run.ephemeral || run.dryRun || run.parentRunId !== undefined || live) { out.skipped += 1; continue; }
        // "Clear run health data" may have run since this pass began: its floor is read again for each run that needs a stamp.
        if (run.startedAt <= (await readFloor(kv))) { out.skipped += 1; continue; }
        tries += 1;
        const outcome = await stampRun(store, kv, run, { backfilled: true, now });
        if (outcome === "stamped") { out.stamped += 1; left -= 1; opts.failed?.delete(summary.id); }
        else {
          out.skipped += 1;
          // Only a failure is remembered: a deleted chat or a cleared run is final, a failed write is worth another try later.
          if (outcome === "failed") opts.failed?.set(summary.id, now() + THRESHOLDS.stampRetryMs);
        }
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

type BotWrite = "recorded" | "closed" | "unchanged" | "failed";

/** Applies `change` to the stored book; `outcome` says what the last attempt did. Never throws; a newer version's book is left alone ("failed"). */
async function updateBook(kv: KvStore, ok: BotWrite, change: (book: IssueBook) => IssueBook): Promise<BotWrite> {
  try {
    let outcome: BotWrite = "unchanged";
    await updateKvAtomic<IssueBook>(kv, ISSUES_KEY, (cur) => {
      outcome = "unchanged"; // a retried callback starts clean
      if (isNewerValue(cur)) { outcome = "failed"; return undefined; }
      const book = bookOf(cur);
      const next = change(book);
      if (next === book) return undefined;
      outcome = ok;
      return next;
    });
    return outcome;
  } catch {
    return "failed";
  }
}

/** A bot's circuit opened at `at`: an Issue at once, once. An opening from before the last Clear is not recorded again. Never throws. */
export async function recordCircuitOpened(kv: KvStore, botId: string, at: number, now: () => number = Date.now): Promise<BotWrite> {
  try {
    if (at < (await readFloor(kv))) return "unchanged";
  } catch {
    return "failed";
  }
  return updateBook(kv, "recorded", (book) => applyBotEvent(book, { subject: `bot:${botId}`, signal: "circuit_opened", at }, now()));
}

/** A bot's circuit closed: its Issue resolves as clean. Never throws. */
export const recordCircuitClosed = (kv: KvStore, botId: string, now: () => number = Date.now): Promise<BotWrite> =>
  updateBook(kv, "closed", (book) => closeCircuitIssue(book, `bot:${botId}`, now()));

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

/**
 * The failure alerts' memory: this device's send log and one record per bot the store lists. Each key stands alone, so a locked or
 * failing key leaves the rest to go. `true` only when the list was read and every key was handled. A bot that no longer exists is not
 * listed; its record is removed when the bot is deleted, and otherwise left to the host's 30-day `rh:` retention.
 */
async function dropAlertState(store: AgentStore, kv: KvStore): Promise<boolean> {
  const keys = [ALERT_DEVICE_KEY];
  let ok = true;
  try {
    for (const c of await store.listConversations()) if (c.bot) keys.push(alertBotKey(c.id));
  } catch { ok = false; /* the bots' records stay; the device's is still dropped */ }
  for (const key of keys) {
    try { await dropKey(kv, key); } catch { ok = false; }
  }
  return ok;
}

/**
 * "Clear run health data": the ring, the Issue book, every stamp this device knows (the run list and the ring name them),
 * the failure alerts' memory and a floor, so a later sweep does not stamp the same runs again. Stamps of runs neither names age out with their
 * retention. `undefined` when the store could not be read or written, or an alert record could not be handled.
 */
export async function clearRunHealth(store: AgentStore, kv: KvStore, now: () => number = Date.now): Promise<{ removed: number } | undefined> {
  try {
    const ids = new Set((await store.listRuns()).map((r) => r.id));
    for (const r of (await readRing(kv)).rows) ids.add(r.runId);
    if ((await raiseFloor(kv, now())) === "failed") return undefined; // a Clear that cannot record its floor has not cleared
    let removed = 0;
    for (const id of ids) {
      const stamp = await kv.get<unknown>(runStampKey(id));
      if (stamp === undefined || stamp === null) continue; // a tombstone (a store without `delete`) is not a stamp that existed
      await dropKey(kv, runStampKey(id));
      removed += 1;
    }
    await dropKey(kv, RING_KEY);
    await dropKey(kv, ISSUES_KEY);
    if (!(await dropAlertState(store, kv))) return undefined;
    return { removed };
  } catch {
    return undefined;
  }
}
