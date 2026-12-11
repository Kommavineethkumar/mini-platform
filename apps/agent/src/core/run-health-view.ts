import { isTrackedToolId, SIGNAL_IDS, STOPPED_BY_LIMIT_REASONS, THRESHOLDS, type SignalId } from "./run-health";
import { fingerprint, isOpenAt, type IssueBook } from "./run-health-issues";
import type { RingRow } from "./run-health-rules";
import type { ErrorClass } from "./types";

/** What a finished run's marker may say. Ids, counts and enums only. */
export interface NoticeHit { id: SignalId; key?: string }
export interface RunNotice {
  runId: string;
  /** Level "bad" hits, in the order the rules produced them. Never empty. */
  bad: NoticeHit[];
  /** Level "info" hits: context, never a fault. */
  also: NoticeHit[];
  /** Declared tool id -> failed steps, most first, at most 8. */
  errorsByTool: Array<{ tool: string; count: number }>;
  /** Attempts, when more than one. */
  attempts?: number;
  /** The limit the run stopped on, one of `STOPPED_BY_LIMIT_REASONS`. */
  limit?: string;
  /** Fingerprints of the open or snoozed Issues this run is one of the last five runs of. */
  issueFps: string[];
}
export type IssueGroup = "open" | "snoozed" | "resolved" | "muted" | "ignored";
export interface IssueView {
  fp: string; subject: string; signal: SignalId; key?: string; group: IssueGroup;
  openedAt: number; lastSeenAt: number; count: number; cameBack: boolean;
  snoozedUntil?: number; resolvedAt?: number; resolvedReason?: "clean" | "aged_out" | "person";
  /** Clean runs since the last hit, never above `THRESHOLDS.autoResolveClean`. */
  cleanSince: number;
  /** Of the subject's newest `issueWindow` ring rows, how many carry this hit. */
  recent: { hit: number; of: number };
  runIds: string[];
}

const ERROR_CLASSES: Record<ErrorClass, true> = { transient: true, rate_limit: true, context_overflow: true, auth: true, invalid: true, no_progress: true, unknown: true };
const KEY_KIND: Partial<Record<SignalId, "tool" | "errorClass">> = {
  run_failed: "errorClass", repeated_tool_error: "tool", broken_tool_across_runs: "tool", no_progress_loop: "tool",
};
/** What `subjectOf` makes: work-chat and mail-thread ids are `[\w.-]` capped at 200 characters, so the id after `bot:` may be that long. */
const SUBJECT = /^(?:chats|bot:[A-Za-z0-9_.-]{1,200})$/;
const SHOWN_STATUS: readonly string[] = ["done", "error", "stopped"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSignal = (v: unknown): v is SignalId => typeof v === "string" && Object.hasOwn(SIGNAL_IDS, v);

function keyOf(id: SignalId, key: unknown): string | undefined {
  const kind = KEY_KIND[id];
  if (typeof key !== "string") return undefined;
  if (kind === "tool") return isTrackedToolId(key) ? key : undefined;
  if (kind === "errorClass") return Object.hasOwn(ERROR_CLASSES, key) ? key : undefined;
  return undefined;
}

/** The marker a finished run shows, rebuilt from its stored stamp. Every id is re-validated; anything unrecognised is left out. */
export function noticeOf(stamp: unknown, run: { id: string; status: string }, book?: IssueBook): RunNotice | undefined {
  if (!isRecord(stamp) || stamp.runId !== run.id || stamp.status !== run.status) return undefined;
  if (!SHOWN_STATUS.includes(run.status) || !Array.isArray(stamp.signals)) return undefined;
  let bad: NoticeHit[] = [];
  const also: NoticeHit[] = [];
  for (const h of stamp.signals) {
    if (!isRecord(h) || !isSignal(h.id)) continue;
    if (h.level !== "bad" && h.level !== "info") continue;
    const key = keyOf(h.id, h.key);
    (h.level === "bad" ? bad : also).push(key === undefined ? { id: h.id } : { id: h.id, key });
  }
  const errorsByTool: RunNotice["errorsByTool"] = [];
  if (isRecord(stamp.errorsByTool)) {
    for (const [tool, n] of Object.entries(stamp.errorsByTool)) {
      if (isTrackedToolId(tool) && typeof n === "number" && Number.isFinite(n) && n >= 1) errorsByTool.push({ tool, count: Math.floor(n) });
    }
    errorsByTool.sort((a, b) => b.count - a.count || (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0));
    errorsByTool.length = Math.min(errorsByTool.length, 8);
  }
  const issueFps = (book?.issues ?? []).filter((i) => (i.state === "open" || i.state === "snoozed") && i.runIds.includes(run.id)).map((i) => i.fp);
  if (book && typeof stamp.subject === "string") {
    const subject = stamp.subject;
    const quiet = new Set(book.issues.filter((i) => i.state === "muted" || i.state === "ignored").map((i) => i.fp));
    bad = bad.filter((h) => !quiet.has(fingerprint(subject, h.id, h.key)));
  }
  if (bad.length === 0) return undefined;
  const notice: RunNotice = { runId: run.id, bad, also, errorsByTool, issueFps };
  if (typeof stamp.attempts === "number" && Number.isInteger(stamp.attempts) && stamp.attempts > 1) notice.attempts = stamp.attempts;
  if (typeof stamp.reason === "string" && STOPPED_BY_LIMIT_REASONS.includes(stamp.reason)) notice.limit = stamp.reason;
  return notice;
}

const GROUP_ORDER: readonly IssueGroup[] = ["open", "snoozed", "resolved", "muted", "ignored"];

/** The Issues view: every stored Issue re-validated, grouped, with how many of the subject's newest runs hit it. */
export function issueViews(book: IssueBook, ring: RingRow[], now: number): IssueView[] {
  const views: IssueView[] = [];
  for (const issue of book.issues) {
    if (!isSignal(issue.signal) || typeof issue.subject !== "string" || !SUBJECT.test(issue.subject)) continue;
    const key = keyOf(issue.signal, issue.key);
    const recent = ring
      .filter((r) => r.subject === issue.subject)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, THRESHOLDS.issueWindow);
    const hit = recent.filter((r) => r.hits.some((h) => h.id === issue.signal && (h.key ?? undefined) === key)).length;
    const view: IssueView = {
      fp: issue.fp, subject: issue.subject, signal: issue.signal, group: isOpenAt(issue, now) ? "open" : issue.state,
      openedAt: issue.openedAt, lastSeenAt: issue.lastSeenAt, count: issue.count, cameBack: issue.cameBack === true,
      cleanSince: Math.min(issue.cleanSince, THRESHOLDS.autoResolveClean),
      recent: { hit, of: recent.length },
      runIds: issue.runIds.filter((id) => typeof id === "string").slice(-5),
    };
    if (key !== undefined) view.key = key;
    if (issue.snoozedUntil !== undefined) view.snoozedUntil = issue.snoozedUntil;
    if (issue.resolvedAt !== undefined) view.resolvedAt = issue.resolvedAt;
    if (issue.resolvedReason !== undefined) view.resolvedReason = issue.resolvedReason;
    views.push(view);
  }
  return views.sort((a, b) =>
    GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || b.lastSeenAt - a.lastSeenAt || (a.fp < b.fp ? -1 : a.fp > b.fp ? 1 : 0));
}
