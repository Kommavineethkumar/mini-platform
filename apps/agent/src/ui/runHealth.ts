// The closed words for run health: the Noticed line, its Details and the Issues rows say the same thing the same way.
// Every sentence is a template keyed by a closed id, so a stamp can only select a sentence, never supply one.
// Pure: no Preact, no kit, no time.
import { numberedVersions, type BotVersion } from "../core/bot-history";
import { isTrackedToolId, THRESHOLDS, type RunStamp, type SignalId } from "../core/run-health";
import type { IssueChange } from "../core/run-health-issues";
import type { VersionStripRow } from "../core/run-health-strip";
import { EDITED_DURING_RUN } from "../core/run-health-versions";
import type { IssueGroup, IssueView, NoticeHit, RunNotice } from "../core/run-health-view";
import type { ActionInfo, ErrorClass } from "../core/types";
import { DELEGATE_PARALLEL_TOOL, ESCALATE_MODEL } from "../core/virtual-names";

export type ActionList = readonly Pick<ActionInfo, "id" | "title">[] | undefined;

export const ERROR_CLASS_WORDS: Record<ErrorClass, string> = {
  transient: "Temporary error", rate_limit: "Rate limited", context_overflow: "Context too long", auth: "Sign-in problem",
  invalid: "Invalid request", no_progress: "No progress", unknown: "Error",
};
/** One phrase per `STOPPED_BY_LIMIT_REASONS` entry. */
export const LIMIT_WORDS: Record<string, string> = {
  max_steps: "it hit its step limit", cost_budget: "it reached its spending limit", max_cost: "it reached its spending limit", budget: "it reached its token budget",
  output_limit: "it hit its output limit", max_tokens: "it hit its output limit", max_minutes: "it hit its time limit", max_continuations: "it hit its continuation limit",
};

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;
const classWords = (key: string | undefined) => (key !== undefined && Object.hasOwn(ERROR_CLASS_WORDS, key) ? lower(ERROR_CLASS_WORDS[key as ErrorClass]) : undefined);

/** How a tool reads on screen: the host's own action title, an MCP tool with its server, a loop tool in plain words, else the id itself; "a tool" for anything of no declared shape. */
export function toolWords(id: string | undefined, actions?: ActionList): string {
  if (id === undefined || id === "unknown" || !isTrackedToolId(id)) return "a tool";
  const title = actions?.find((a) => a.id === id)?.title?.trim();
  if (title) return title.length > 48 ? `${title.slice(0, 47)}…` : title;
  const mcp = /^mcp\.([^.]+)\.(.+)$/.exec(id);
  if (mcp) return `${(mcp[2] ?? "").replace(/[_-]+/g, " ")} (${mcp[1] ?? ""})`;
  if (id === ESCALATE_MODEL) return "switching models";
  if (id === DELEGATE_PARALLEL_TOOL) return "handing work to helpers";
  return id;
}

const HEADLINES: Record<SignalId, (hit: NoticeHit, n: RunNotice) => string> = {
  run_failed: (hit) => {
    const why = classWords(hit.key);
    return why ? `the run failed (${why})` : "the run failed";
  },
  stopped_by_limit: (_hit, n) => (n.limit !== undefined && Object.hasOwn(LIMIT_WORDS, n.limit) ? LIMIT_WORDS[n.limit] as string : "it hit a limit"),
  empty_answer: () => "it finished without an answer",
  repeated_tool_error: (hit, n) => {
    const count = n.errorsByTool.find((t) => t.tool === hit.key)?.count;
    return count === undefined ? "a tool failed repeatedly in this run" : `a tool failed ${count} times in this run`;
  },
  retry_storm: (_hit, n) => (n.attempts === undefined ? "it needed several attempts" : `it needed ${n.attempts} attempts`),
  high_tool_error_rate: () => "many of its tool calls failed",
  no_progress_loop: () => "it went round in circles",
  circuit_opened: () => "it stopped itself after repeated failures",
  undelivered_handoff: () => "its work was not handed on",
  unknown_outcome: () => "it ended without a clear outcome",
  cost_spike: () => "it cost much more than usual",
  slow_run: () => "it took much longer than usual",
  broken_tool_across_runs: () => "a tool keeps failing across runs",
  used_fallback_model: () => "it ran on its fallback model",
  escalated: () => "it escalated to its primary model",
  guard_tripped: () => "a page tried to give it instructions",
  finished_clean: () => "it finished clean", // never shown: a clean run has no notice
};

export const hitHeadline = (hit: NoticeHit, n: RunNotice): string => HEADLINES[hit.id](hit, n);

export interface NoticeText { line: string; what: string[]; tools: string[]; also: string[] }

/** The Noticed line and its Details, in closed words. `actions` lets a tool read as the host's own title for it. */
export function noticeText(n: RunNotice, actions?: ActionList): NoticeText {
  const sentence = (hit: NoticeHit) => `${upper(hitHeadline(hit, n))}.`;
  const first = n.bad[0] ? hitHeadline(n.bad[0], n) : "something went wrong";
  const more = n.bad.length - 1;
  return {
    line: `Noticed: ${first}${more > 0 ? ` (and ${more} more)` : ""}.`,
    what: n.bad.map(sentence),
    tools: n.errorsByTool.map((t) => `${toolWords(t.tool, actions)}: ${steps(t.count)} failed`),
    also: n.also.map(sentence),
  };
}

/** A tool named by a host title (or as "a tool") starts a title with a capital; a raw id stays as it is. */
const named = (id: string | undefined, a?: ActionList) => {
  const w = toolWords(id, a);
  return w === id ? w : upper(w);
};

const TITLES: Record<SignalId, (v: IssueView, actions?: ActionList) => string> = {
  run_failed: (v) => {
    const why = classWords(v.key);
    return why ? `Runs keep failing (${why})` : "Runs keep failing";
  },
  stopped_by_limit: () => "Runs keep hitting a limit",
  empty_answer: () => "Runs keep finishing without an answer",
  repeated_tool_error: (v, a) => `${named(v.key, a)} keeps failing inside a run`,
  retry_storm: () => "Runs keep needing several attempts",
  high_tool_error_rate: () => "Many tool calls keep failing",
  no_progress_loop: () => "Runs keep going round in circles",
  circuit_opened: () => "It stopped itself after repeated failures",
  undelivered_handoff: () => "Handoffs are not getting through",
  unknown_outcome: () => "Runs end without a clear outcome",
  cost_spike: () => "Runs cost much more than usual",
  slow_run: () => "Runs take much longer than usual",
  broken_tool_across_runs: (v, a) => `${named(v.key, a)} has failed in several runs`,
  used_fallback_model: () => "Runs keep using the fallback model",
  escalated: () => "Runs keep escalating to the primary model",
  guard_tripped: () => "Pages keep trying to give it instructions",
  finished_clean: () => "Runs finish clean",
};

export const issueTitle = (v: IssueView, actions?: ActionList): string => TITLES[v.signal](v, actions);

/** Where an Issue was seen: chats, or one bot (by its name when the caller knows it). */
export function issueWhere(v: IssueView, botName?: (id: string) => string | undefined): string {
  if (!v.subject.startsWith("bot:")) return "In chats";
  return `In ${botName?.(v.subject.slice(4))?.trim() || "a bot"}`;
}

/** The facts under an Issue row, in a fixed order. */
export function issueFacts(v: IssueView): string[] {
  const facts = [v.count === 1 ? "Seen once" : `Seen ${v.count} times`];
  if (v.recent.of > 0) facts.push(`${v.recent.hit} of the last ${v.recent.of} runs`);
  if (v.cameBack) facts.push("Came back");
  if (v.group === "open" && v.cleanSince > 0) facts.push(`${v.cleanSince} clean ${v.cleanSince === 1 ? "run" : "runs"} since`);
  if (v.group === "resolved") {
    if (v.resolvedReason === "person") facts.push("Resolved by you");
    else if (v.resolvedReason === "clean") facts.push("Resolved: the runs have been clean");
    else if (v.resolvedReason === "aged_out") facts.push(`Closed: not seen for ${THRESHOLDS.ageDays} days`);
  }
  return facts;
}

export const GROUP_LABELS: Record<IssueGroup, string> = { open: "Open", snoozed: "Snoozed", resolved: "Resolved", muted: "Muted", ignored: "Not a problem" };

export const CHANGE_LABELS: Record<IssueChange["kind"], string> = { resolve: "Resolve", snooze: "Snooze", mute: "Mute", ignore: "Not a problem", reopen: "Bring back" };

export const CHANGE_HINTS: Record<IssueChange["kind"], string> = {
  resolve: "Mark it fixed. It comes back if it happens again",
  snooze: `Move it down the list for ${THRESHOLDS.snoozeDays} days. The Noticed line still shows`,
  mute: "You know about it: stop the Noticed line for it. It stays in the list under Muted",
  ignore: "A false alarm: stop the Noticed line for it. It stays in the list under Not a problem",
  reopen: "Show it again, and its Noticed line",
};

export const CHANGES_FOR: Record<IssueGroup, IssueChange["kind"][]> = {
  open: ["resolve", "snooze", "mute", "ignore"],
  snoozed: ["reopen"],
  resolved: ["reopen"],
  muted: ["reopen"],
  ignored: ["reopen"],
};

export const issuesTabLabel = (open: number): string => (open > 0 ? `Issues (${open} open)` : "Issues");

export const STRIP_NOTE = "Not a test, just what happened.";
/** "$0.012", "~$0.012" when the price is an estimate, "<$0.001" under a thousandth of a dollar (never with a tilde: it is already only a bound). */
export function costText(usd: number | undefined, estimated: boolean | undefined): string | undefined {
  if (usd === undefined || !Number.isFinite(usd)) return undefined;
  const text = usd === 0 ? "$0" : usd < 0.001 ? "<$0.001" : `$${usd.toFixed(3)}`;
  return estimated && usd > 0 && !text.startsWith("<") ? `~${text}` : text;
}
/** What a ledger row adds after its own line: the version it ran under and what it cost. */
export function rowStampText(stamp: Pick<RunStamp, "botVersionAt" | "costUsd" | "costEstimated"> | undefined, versions: readonly BotVersion[]): string | undefined {
  if (!stamp) return undefined;
  const at = stamp.botVersionAt;
  const n = typeof at === "number" ? numberedVersions(versions).find((v) => v.at === at)?.n : undefined;
  const version = at === undefined ? undefined : at === EDITED_DURING_RUN ? "edited during the run" : n === undefined ? "older version" : `v${n}`;
  const parts = [version, costText(stamp.costUsd, stamp.costEstimated)].filter((p): p is string => p !== undefined);
  return parts.length ? parts.join(" · ") : undefined;
}
export function stripLine(r: VersionStripRow): string {
  const avg = costText(r.avgUsd, r.estimated);
  const problems = r.problems === 0 ? "no problems" : `${r.problems} ${r.problems === 1 ? "problem" : "problems"}`;
  return [`v${r.n}: ${r.runs} ${r.runs === 1 ? "run" : "runs"}`, problems, ...(avg ? [`${avg} avg`] : [])].join(" · ");
}
