// The agent side of the inbox: what the agents are asking, doing and have finished, read from the shell's pending requests
// and island states. A run that ends is raised once as a toast and remembered here after the island lets it go. The rules
// are in state/agentAttentionLogic.ts.

import { computed, effect, signal, untracked } from "@preact/signals";
import { agentGroups, finishedSince, remember, type AgentGroup, type FinishedRun } from "./agentAttentionLogic";
import type { IslandKind } from "./island";
import { decideShown } from "../api/client";
import { appById, failToast, islands, openView, pendingRequests, refreshRequests, toast } from "./store";
import { decideRefusal } from "./trustModel";

const isAgent = (appId: string) => appById.value.get(appId)?.manifest.category === "agent";
const nameOf = (appId: string) => appById.value.get(appId)?.manifest.name ?? appId;

/** Agent runs that have ended, newest first, kept until they are opened or dismissed. */
export const finishedRuns = signal<FinishedRun[]>([]);

/** The Agents tab's groups. */
export const agentInbox = computed<AgentGroup[]>(() => agentGroups({
  requests: pendingRequests.value,
  entries: Object.values(islands.value),
  finished: finishedRuns.value,
  isAgent,
  nameOf,
}));

/** Open an agent's app, and let go of its finished run: the person has seen it. */
export function openAgent(appId: string): void {
  dismissFinished(appId);
  openView({ appId });
}

export function dismissFinished(appId: string): void {
  finishedRuns.value = finishedRuns.peek().filter((r) => r.appId !== appId);
}

/**
 * Turn a pending request down from the inbox. Only a refusal is offered here: allowing stays in the request's own review,
 * where the click guard and the four cells apply. Says plainly when the host would not take the answer.
 */
export async function denyRequest(id: string): Promise<boolean> {
  const r = pendingRequests.peek().find((x) => x.id === id);
  if (!r) return false;
  try {
    await decideShown(r, "deny");
    await refreshRequests();
    toast(`Declined: ${r.summary}`, { icon: "x", private: true });
    return true;
  } catch (e) {
    const no = decideRefusal(e);
    if (no) toast(no.text, { icon: "warn" }); else failToast(e);
    return false;
  }
}

let wired = false;
/** Follow the island states: each agent run that moves into done is remembered and raised once. Safe to call again. */
export function wireAgentAttention(): void {
  if (wired) return;
  wired = true;
  let kinds = new Map<string, IslandKind>();
  let first = true;
  effect(() => {
    const seen = finishedSince(kinds, Object.values(islands.value), isAgent);
    kinds = seen.kinds;
    // Runs already done when the shell starts looking are not news.
    if (first) { first = false; return; }
    if (!seen.runs.length) return;
    // Raising a toast reads the toast stack: that must not make this effect follow it.
    untracked(() => {
      finishedRuns.value = remember(finishedRuns.peek(), seen.runs);
      for (const r of seen.runs) {
        toast(`${nameOf(r.appId)} finished${r.text ? `: ${r.text}` : ""}`, { icon: "check", action: "Open", onAction: () => openAgent(r.appId) });
      }
    });
  });
}
