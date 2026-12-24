// The agent rows of the inbox, as pure functions (no signals, no fetch): which agent work waits on the person, which is
// running, and which just finished. state/agentAttention.ts feeds these from the shell's requests and island states.

import type { ApprovalRequest } from "@mini/types";
import type { IslandEntry, IslandKind } from "./island";
import { requestStainHint } from "./trustModel";
import { summaryShown } from "./summaryShown";

/** An agent run that ended: what the island showed as "done" before it was swept away. */
export interface FinishedRun { appId: string; text: string; at: number }
/** How a run ended, and its name: the Agent ends its last island line with "· done", "· failed" or "· stopped". */
export function runEnding(text: string): { name: string; how: "done" | "failed" | "stopped" } {
  const m = /^(.*?)(?: · )(done|failed|stopped)$/s.exec(text);
  return m ? { name: m[1]!, how: m[2] as "done" | "failed" | "stopped" } : { name: text, how: "done" };
}
const ENDED_WORD = { done: "finished", failed: "could not finish", stopped: "stopped" } as const;
/** What the pop-up for a run that ended says, and its icon: a tick only for a run that got to its end. */
export function endedNotice(who: string, text: string): { text: string; icon: "check" | "warn" | "stop" } {
  const { name, how } = runEnding(text);
  return { text: `${who} ${ENDED_WORD[how]}${name ? `: ${name}` : ""}`, icon: how === "done" ? "check" : how === "failed" ? "warn" : "stop" };
}
/** The most finished runs kept to look back on. */
export const FINISHED_MAX = 6;

export type AgentGroupId = "needs" | "working" | "finished";
export interface AgentRow {
  /** Stable across redraws, so the keyboard keeps its place. */
  key: string;
  group: AgentGroupId;
  appId: string;
  who: string;
  text: string;
  at: number;
  /** The request this row is about (needs rows that come from one): Review opens it, Deny answers it. */
  requestId?: string;
  /** A request that can be turned down here with one key. A question is answered, never denied. */
  deniable: boolean;
  /** The sentence a screen reader hears for the row. */
  label: string;
  /**
   * Labs Stain: "Carries a value from shop.example" on a request row whose request carries a value a page showed, with the
   * lab on (`stainHint` in trustModel.ts). The site only, never the value. Information only: Review and Decline are the same.
   */
  stain?: string;
}
export interface AgentGroup { id: AgentGroupId; label: string; rows: AgentRow[] }

export type AgentRequest = Pick<ApprovalRequest, "id" | "kind" | "actor" | "summary" | "createdAt" | "status"> & Partial<Pick<ApprovalRequest, "detail">>;
export interface AgentInput {
  requests: readonly AgentRequest[];
  entries: readonly IslandEntry[];
  finished: readonly FinishedRun[];
  isAgent: (appId: string) => boolean;
  nameOf: (appId: string) => string;
  /** Labs Stain is on: a request row that carries values a page showed says so (`AgentRow.stain`). */
  stainLab?: boolean;
}

const GROUP_LABEL: Record<AgentGroupId, string> = { needs: "Needs you", working: "Working", finished: "Finished" };
const STATE_WORD: Record<AgentGroupId, string> = { needs: "needs you", working: "is working", finished: "finished" };

function row(group: AgentGroupId, key: string, appId: string, who: string, text: string, at: number, extra: { requestId?: string; deniable?: boolean; stain?: string } = {}): AgentRow {
  const label = `${who} ${STATE_WORD[group]}${text ? `: ${text}` : ""}${extra.stain ? `. ${extra.stain}` : ""}`;
  return { key, group, appId, who, text, at, requestId: extra.requestId, deniable: extra.deniable ?? false, label, ...(extra.stain ? { stain: extra.stain } : {}) };
}

/**
 * The inbox's agent groups, always in the order Needs you, Working, Finished, with an empty group left out.
 * Needs you: every pending request an agent made (longest waiting first), plus an agent app's own "needs you" state that
 * has no request behind it. Working: agent apps whose island state is working. Finished: runs remembered since they ended,
 * newest first, unless the app has started again.
 */
export function agentGroups(i: AgentInput): AgentGroup[] {
  const asked = new Set<string>();
  const needs: AgentRow[] = [];
  const pending = i.requests.filter((r) => r.actor.kind === "agent" && (!r.status || r.status === "pending")).sort((a, b) => a.createdAt - b.createdAt);
  for (const r of pending) {
    asked.add(r.id);
    const appId = r.actor.kind === "agent" ? r.actor.appId : "";
    const stain = r.kind === "question" ? undefined : requestStainHint({ detail: r.detail ?? {} }, i.stainLab === true);
    needs.push(row("needs", `request/${r.id}`, appId, i.nameOf(appId), summaryShown(r), r.createdAt, { requestId: r.id, deniable: r.kind !== "question", stain }));
  }
  const agents = i.entries.filter((e) => i.isAgent(e.appId));
  for (const e of agents) {
    if (e.kind === "needs" && !(e.requestId && asked.has(e.requestId))) needs.push(row("needs", `app/${e.appId}`, e.appId, i.nameOf(e.appId), e.text, e.at, { requestId: e.requestId }));
  }
  const working = agents.filter((e) => e.kind === "working").sort((a, b) => b.at - a.at)
    .map((e) => row("working", `app/${e.appId}`, e.appId, i.nameOf(e.appId), e.text, e.at));
  const busy = new Set(agents.filter((e) => e.kind === "working" || e.kind === "needs").map((e) => e.appId));
  const finished = [...i.finished].filter((f) => !busy.has(f.appId)).sort((a, b) => b.at - a.at)
    .map((f) => row("finished", `done/${f.appId}`, f.appId, i.nameOf(f.appId), f.text, f.at));
  const groups: AgentGroup[] = [{ id: "needs", label: GROUP_LABEL.needs, rows: needs }, { id: "working", label: GROUP_LABEL.working, rows: working }, { id: "finished", label: GROUP_LABEL.finished, rows: finished }];
  return groups.filter((g) => g.rows.length);
}

/** How many rows need the person: the number the Agents tab carries. */
export function needsCount(groups: readonly AgentGroup[]): number {
  return groups.find((g) => g.id === "needs")?.rows.length ?? 0;
}

/**
 * What changed since `prev` (island kind by app): the agent runs that have just moved into "done", each once, and the kinds
 * to compare against next time. A run that stays done across refreshes is not reported again.
 */
export function finishedSince(prev: ReadonlyMap<string, IslandKind>, entries: readonly IslandEntry[], isAgent: (appId: string) => boolean): { runs: FinishedRun[]; kinds: Map<string, IslandKind> } {
  const kinds = new Map<string, IslandKind>();
  const runs: FinishedRun[] = [];
  for (const e of entries) {
    if (!isAgent(e.appId)) continue;
    kinds.set(e.appId, e.kind);
    if (e.kind === "done" && prev.get(e.appId) !== "done") runs.push({ appId: e.appId, text: e.text, at: e.at });
  }
  return { runs, kinds };
}

/** Remember runs at the front, one per app (a newer run replaces the older), keeping the most recent few. */
export function remember(list: readonly FinishedRun[], runs: readonly FinishedRun[]): FinishedRun[] {
  const ids = new Set(runs.map((r) => r.appId));
  return [...runs, ...list.filter((r) => !ids.has(r.appId))].sort((a, b) => b.at - a.at).slice(0, FINISHED_MAX);
}

/** The sentence under the Agents tab when nothing is going on. */
export const AGENTS_EMPTY = "Nothing from your agents right now. When one needs you, is working or finishes, it shows up here.";
