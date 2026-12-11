import { THRESHOLDS } from "./run-health";
import type { RunStamp, SignalId } from "./run-health";
import { ringRowOf } from "./run-health-rules";
import type { RingRow } from "./run-health-rules";
import { versionKey } from "./run-health-versions";

export type IssueState = "open" | "resolved" | "snoozed" | "muted" | "ignored";

export interface Issue {
  /** `${subject}|${signal}|${key ?? ""}`, built from closed values only. */
  fp: string;
  subject: string; signal: SignalId; key?: string;
  state: IssueState; openedAt: number; lastSeenAt: number; count: number;
  cameBack?: true; resolvedReason?: "clean" | "aged_out" | "person";
  /** When it became resolved; absent while open and for muted, ignored and snoozed Issues. */
  resolvedAt?: number;
  /** The last (at most 5) run ids that hit it, newest last. */
  runIds: string[];
  /** Consecutive clean runs in scope since the last hit. */
  cleanSince: number;
  snoozedUntil?: number;
  /** When the person last brought it back: `ageBook` counts it as the Issue's last sign of life. */
  reopenedAt?: number;
  /** `versionKey` of the latest run that hit it; absent when that run's version is unknown, and on Issues from before stage 3. */
  hitVer?: string;
}

export interface IssueBook { v: 1; issues: Issue[] }

const RUN_IDS_KEPT = 5;
const DAY_MS = 86_400_000;
const OPENS_AT_ONCE: readonly SignalId[] = ["broken_tool_across_runs", "circuit_opened"];

export const emptyBook = (): IssueBook => ({ v: 1, issues: [] });

function without(i: Issue, ...keys: Array<"snoozedUntil" | "resolvedAt" | "resolvedReason">): Issue {
  const copy: Issue = { ...i };
  for (const k of keys) delete copy[k];
  return copy;
}

/** Open, or snoozed with the snooze run out: the one meaning of "open" for what the person can do, the clean-run auto-resolve and the Issues view. */
export const isOpenAt = (i: Issue, now: number): boolean => i.state === "open" || (i.state === "snoozed" && (i.snoozedUntil ?? 0) <= now);

/** What the person can do to an Issue. Snooze waits `THRESHOLDS.snoozeDays`. */
export type IssueChange = { kind: "resolve" } | { kind: "snooze" } | { kind: "mute" } | { kind: "ignore" } | { kind: "reopen" };

function changed(i: Issue, change: IssueChange, now: number): Issue | undefined {
  const base = without(i, "snoozedUntil", "resolvedAt", "resolvedReason");
  switch (change.kind) {
    case "resolve":
      return i.state === "open" || i.state === "snoozed" ? { ...base, state: "resolved", resolvedAt: now, resolvedReason: "person" } : undefined;
    case "snooze":
      return isOpenAt(i, now) ? { ...base, state: "snoozed", snoozedUntil: now + THRESHOLDS.snoozeDays * DAY_MS } : undefined;
    case "mute":
      return i.state === "muted" || i.state === "ignored" ? undefined : { ...base, state: "muted" };
    case "ignore":
      return i.state === "ignored" ? undefined : { ...base, state: "ignored" };
    case "reopen":
      return i.state === "open" ? undefined : { ...base, state: "open", cleanSince: 0, reopenedAt: now };
  }
}

/** One Issue after what the person did to it. A change that does not fit the Issue's state, or an unknown `fp`, returns `book` itself. */
export function changeIssue(book: IssueBook, fp: string, change: IssueChange, now: number): IssueBook {
  const at = book.issues.findIndex((i) => i.fp === fp);
  const issue = book.issues[at];
  const next = issue ? changed(issue, change, now) : undefined;
  if (!next) return book;
  const issues = book.issues.slice();
  issues[at] = next;
  return { v: 1, issues };
}

export function fingerprint(subject: string, signal: SignalId, key?: string): string {
  return `${subject}|${signal}|${key ?? ""}`;
}

const sameHit = (h: { id: SignalId; key?: string }, id: SignalId, key: string | undefined) => h.id === id && (h.key ?? "") === (key ?? "");

/** Priority for the cap: lowest goes first. Issues that are not open at `now` before open ones, then oldest `lastSeenAt`. */
function capped(issues: Issue[], now: number): Issue[] {
  if (issues.length <= THRESHOLDS.issueMax) return issues;
  const drop = new Set(
    [...issues]
      .sort((a, b) => Number(isOpenAt(a, now)) - Number(isOpenAt(b, now)) || a.lastSeenAt - b.lastSeenAt)
      .slice(0, issues.length - THRESHOLDS.issueMax),
  );
  return issues.filter((i) => !drop.has(i));
}

/** Clean rows in `scope` (oldest first) after the newest row carrying this Issue's own hit; every clean row when none carries it. A person's "bring back" starts the count over: only rows that began after `reopenedAt` count. */
function cleanRunsSince(scope: RingRow[], issue: Issue): number {
  let n = 0;
  for (let i = scope.length - 1; i >= 0; i--) {
    const row = scope[i];
    if (!row) continue;
    if (issue.reopenedAt !== undefined && row.startedAt <= issue.reopenedAt) continue;
    if (row.hits.some((h) => sameHit(h, issue.signal, issue.key))) break;
    if (row.hits.some((h) => h.id === "finished_clean")) n += 1;
  }
  return n;
}

/** Clean rows, newest first, each on a version other than the one that last hit this Issue; the streak ends at the first row that is not. */
function cleanRunsOnNewVersion(scope: RingRow[], issue: Issue): number {
  if (issue.hitVer === undefined) return 0;
  let n = 0;
  for (let i = scope.length - 1; i >= 0; i--) {
    const row = scope[i];
    if (!row) continue;
    if (issue.reopenedAt !== undefined && row.startedAt <= issue.reopenedAt) continue;
    if (row.hits.some((h) => sameHit(h, issue.signal, issue.key))) break;
    if (row.ver === undefined || row.ver === issue.hitVer) break;
    if (!row.hits.some((h) => h.id === "finished_clean")) break;
    n += 1;
  }
  return n;
}

function recordHit(issue: Issue, stamp: RunStamp): Issue {
  const latest = stamp.startedAt >= issue.lastSeenAt;
  const next: Issue = { ...issue, count: issue.count + 1, lastSeenAt: Math.max(issue.lastSeenAt, stamp.startedAt), cleanSince: 0, runIds: [...issue.runIds, stamp.runId].slice(-RUN_IDS_KEPT) };
  if (latest) {
    const ver = versionKey(stamp);
    if (ver === undefined) delete next.hitVer; else next.hitVer = ver;
  }
  return next;
}

/**
 * Folds one finished run into the book. `scope` is the subject's ring rows, oldest first; this run's own row is added when absent.
 * `previous`: this run's ring row before it was replaced, when it had one. The ring is written before the book, so a ring row
 * that carries a hit does not prove the book counted it; the Issue's own `lastSeenAt` (the latest start of any hit it counted)
 * is the book's evidence. Residual: when a later run was counted first, a restamp of an earlier run whose book write failed is
 * skipped, an undercount by one and never a double count.
 */
export function applyStamp(book: IssueBook, stamp: RunStamp, scopeIn: RingRow[], now: number, previous?: RingRow): IssueBook {
  const scope = scopeIn.some((r) => r.runId === stamp.runId) ? scopeIn : [...scopeIn, ringRowOf(stamp)];
  const issues = book.issues.map((i) => ({ ...i }));
  const window = scope.slice(-THRESHOLDS.issueWindow);
  const bads = stamp.signals.filter((h) => h.level === "bad");
  const hitFps = new Set<string>();

  for (const hit of bads) {
    const fp = fingerprint(stamp.subject, hit.id, hit.key);
    hitFps.add(fp);
    const index = issues.findIndex((i) => i.fp === fp);
    const existing = issues[index];
    const inWindow = window.filter((r) => r.hits.some((h) => sameHit(h, hit.id, hit.key)));
    const shouldOpen = inWindow.length >= THRESHOLDS.issueOpenOf || OPENS_AT_ONCE.includes(hit.id);

    if (!existing) {
      if (!shouldOpen) continue;
      const created: Issue = {
        fp, subject: stamp.subject, signal: hit.id, state: "open", openedAt: stamp.startedAt, lastSeenAt: stamp.startedAt,
        count: Math.max(1, inWindow.length), cleanSince: 0,
        runIds: [...inWindow.map((r) => r.runId).filter((id) => id !== stamp.runId), stamp.runId].slice(-RUN_IDS_KEPT),
      };
      if (hit.key !== undefined) created.key = hit.key;
      const ver = versionKey(stamp);
      if (ver !== undefined) created.hitVer = ver;
      issues.push(created);
      continue;
    }
    if (existing.runIds.includes(stamp.runId)) continue; // this run is already counted
    if (previous?.hits.some((h) => sameHit(h, hit.id, hit.key)) && existing.lastSeenAt >= stamp.startedAt) continue; // an earlier stamp of this run already counted this hit
    const next = recordHit(existing, stamp);
    if (existing.state === "resolved" && shouldOpen) {
      next.state = "open";
      next.cameBack = true;
      delete next.resolvedReason;
      delete next.resolvedAt;
    } else if (existing.state === "snoozed" && existing.snoozedUntil !== undefined && existing.snoozedUntil <= now) {
      next.state = "open";
      delete next.snoozedUntil;
    }
    issues[index] = next;
  }

  if (stamp.signals.some((h) => h.id === "finished_clean")) {
    issues.forEach((issue, i) => {
      // A circuit Issue closes with its circuit (`closeCircuitIssue`), never by clean runs.
      if (issue.signal === "circuit_opened" || !isOpenAt(issue, now) || issue.subject !== stamp.subject || hitFps.has(issue.fp)) return;
      // Recomputed from the scope, not incremented, so applying the same stamp twice is harmless.
      const cleanSince = cleanRunsSince(scope, issue);
      const onNew = cleanRunsOnNewVersion(scope, issue);
      issues[i] = cleanSince >= THRESHOLDS.autoResolveClean || onNew >= THRESHOLDS.versionCleanRuns
        ? { ...without(issue, "snoozedUntil"), cleanSince, state: "resolved", resolvedReason: "clean", resolvedAt: now }
        : { ...issue, cleanSince };
    });
  }
  return { v: 1, issues: capped(issues, now) };
}

/** Issues open at `now` (a lapsed snooze is one) with no new run for `ageDays` resolve as aged out; every other state is dropped after as long. */
export function ageBook(book: IssueBook, now: number): IssueBook {
  const cutoff = now - THRESHOLDS.ageDays * DAY_MS;
  const issues: Issue[] = [];
  for (const issue of book.issues) {
    if (isOpenAt(issue, now)) {
      issues.push(Math.max(issue.lastSeenAt, issue.reopenedAt ?? 0) >= cutoff ? issue : { ...without(issue, "snoozedUntil"), state: "resolved", resolvedReason: "aged_out", resolvedAt: now });
    } else if (Math.max(issue.lastSeenAt, issue.resolvedAt ?? 0) >= cutoff) issues.push(issue);
  }
  return { v: 1, issues };
}

/** A bot-level event (not a run): a circuit that opened, `at` when it did. */
export interface BotEvent { subject: string; signal: "circuit_opened"; at: number }

/**
 * Folds a bot-level event into the Issue book. Idempotent: an event at or before the Issue's `lastSeenAt` changes nothing and
 * returns `book` itself. The Issue opens at once and carries no run ids; a later opening counts, and brings back a resolved
 * Issue or one whose snooze has run out. Muted, ignored and still-snoozed Issues keep their state.
 */
export function applyBotEvent(book: IssueBook, ev: BotEvent, now: number): IssueBook {
  const fp = fingerprint(ev.subject, ev.signal, undefined);
  const index = book.issues.findIndex((i) => i.fp === fp);
  const existing = book.issues[index];
  if (!existing) {
    const created: Issue = { fp, subject: ev.subject, signal: ev.signal, state: "open", openedAt: ev.at, lastSeenAt: ev.at, count: 1, cleanSince: 0, runIds: [] };
    return { v: 1, issues: capped([...book.issues, created], now) };
  }
  if (existing.lastSeenAt >= ev.at) return book;
  let next: Issue = { ...existing, count: existing.count + 1, lastSeenAt: ev.at };
  if (existing.state === "resolved") {
    next = { ...without(next, "resolvedAt", "resolvedReason"), state: "open", cameBack: true, cleanSince: 0 };
  } else if (existing.state === "snoozed" && isOpenAt(existing, now)) {
    next = { ...without(next, "snoozedUntil"), state: "open" };
  }
  const issues = book.issues.slice();
  issues[index] = next;
  return { v: 1, issues };
}

/** Whether the bot's circuit Issue is open at `now` (a lapsed snooze is open). */
export const hasOpenCircuitIssue = (book: IssueBook, botId: string, now: number): boolean =>
  book.issues.some((i) => i.fp === fingerprint(`bot:${botId}`, "circuit_opened", undefined) && isOpenAt(i, now));

/** The circuit closed: its open Issue resolves as clean. Anything else is left, and `book` is returned itself. */
export function closeCircuitIssue(book: IssueBook, subject: string, now: number): IssueBook {
  const fp = fingerprint(subject, "circuit_opened", undefined);
  const index = book.issues.findIndex((i) => i.fp === fp);
  const issue = book.issues[index];
  if (!issue || !isOpenAt(issue, now)) return book;
  const issues = book.issues.slice();
  issues[index] = { ...without(issue, "snoozedUntil"), state: "resolved", resolvedReason: "clean", resolvedAt: now };
  return { v: 1, issues };
}
