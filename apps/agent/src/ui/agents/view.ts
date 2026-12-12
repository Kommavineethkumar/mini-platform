// What the sub-agent surfaces share: the way a transcript card opens its sub-agent in the Agents list, a run's family
// read as the records change (with the child runs it names loaded so their own steps can be read), and the one small
// piece that ticks: a sub-agent's elapsed time.
import { createContext, h } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { OWNER_TIMEOUT_MS } from "../../core/resume";
import type { Run } from "../../core/types";
import { starterLive } from "../bots/startedWork";
import type { Controller, UiState } from "../controller";
import { LiveDur, useNow } from "../run/RunClock";
import { agentElapsedLabel, agentGoing, elapsedWords, familyUnloaded, runFamily, tookWords, type AgentNode } from "./family";

/**
 * Opens a sub-agent in the Agents list: the run that started it, and the piece's id in that run's family. Absent where
 * no list sits beside the transcript (a run's own pane), and the cards then offer only the trace.
 */
export const AgentViewContext = createContext<((runId: string, id: string) => void) | undefined>(undefined);

/**
 * The run a person started that a piece's run sits under: up through each starting run to one nothing started. The
 * Agents list is a top run's family, so a card inside a sub-agent's own steps must point at that run, not at the
 * sub-agent it sits in. Stops at the last run it can name where one above is not in memory.
 */
export function familyRootId(runs: Readonly<Record<string, Pick<Run, "parentRunId"> | undefined>>, runId: string | undefined): string | undefined {
  let id = runId;
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const parent = runs[id]?.parentRunId;
    if (!parent) break;
    id = parent;
  }
  return id;
}

/**
 * A run's family, read again whenever the records change, and the child runs this view lacks asked for once. Nothing
 * here ticks: a going piece's time is drawn by `AgentTime`. One timer is set for the moment a run driven elsewhere
 * would be given up on (its owner's last report plus the owner timeout), so its pieces turn to lost without an event.
 */
export function useFamily(c: Controller, s: UiState, run: Run | undefined): {
  tree: AgentNode[];
  stepsUnavailable(id: string): boolean;
  retrySteps(id: string): void;
} {
  const now = Date.now();
  const tree = runFamily(s, run, now);
  const driven = starterLive(s, run, now);
  const beat = run?.resume?.heartbeatAt;
  const [, again] = useState(0);
  useEffect(() => {
    if (!driven || beat === undefined) return;
    const t = setTimeout(() => again((n) => n + 1), Math.max(0, beat + OWNER_TIMEOUT_MS - Date.now()) + 1);
    return () => clearTimeout(t);
  }, [driven, beat]);
  const missing = familyUnloaded(s, tree);
  const reads = useMemo(() => new Map<string, "reading" | "loaded" | "unavailable">(), [c, run?.id, c.mini?.context?.workspace]);
  const activeReads = useRef<typeof reads | null>(reads);
  activeReads.current = reads;
  useLayoutEffect(() => () => { if (activeReads.current === reads) activeReads.current = null; }, [reads]);
  const read = async (id: string, retry: boolean) => {
    if (activeReads.current !== reads || typeof c.loadRun !== "function" || !missing.includes(id) ||
      reads.get(id) !== (retry ? "unavailable" : undefined)) return;
    reads.set(id, "reading");
    if (retry) again(n => n + 1);
    let result: Run | undefined;
    try { result = await c.loadRun(id); } catch { /* no confirmed record */ }
    if (activeReads.current !== reads) return;
    reads.set(id, result ? "loaded" : "unavailable");
    if (!result) again(n => n + 1);
  };
  useEffect(() => {
    for (const id of missing) void read(id, false);
  }, [reads, missing.join(" ")]);
  return { tree, stepsUnavailable: (id) => reads.get(id) === "unavailable", retrySteps: (id) => void read(id, true) };
}

type Timed = Pick<AgentNode, "state" | "queued" | "startedAt" | "endedAt">;

/** How long a piece has been going, or took ("under 1s" for less than a second): nothing for one still queued or one that never recorded its end. */
export function agentElapsed(node: Timed, now: number): string | undefined {
  if (node.queued) return undefined;
  if (node.endedAt !== undefined) return tookWords(node.endedAt - node.startedAt);
  return agentGoing(node) ? elapsedWords(now - node.startedAt) : undefined;
}

/** A piece's elapsed time. It keeps its own clock, and only while the piece is going, so nothing around it re-renders. */
export function AgentTime({ node, class: cls }: { node: Timed; class?: string }) {
  const now = useNow(agentGoing(node) && !node.queued && node.endedAt === undefined);
  const words = agentElapsed(node, now);
  // The words it stands for ("Waiting for 5s"), as its tooltip: the same rule as the opened piece's fact.
  return words ? h("span", { class: cls ? `${cls} num` : "num", title: `${agentElapsedLabel(node)} ${words}` }, words) : null;
}

/**
 * How long a piece on a card has run or took. A clock while it goes and for anything of a second or more; work that
 * ended inside a second is "under 1s", the words the Agents list uses, where the clock would read "0:00".
 */
export function PieceDur({ from, to, live }: { from: number; to?: number | undefined; live: boolean }) {
  if (to !== undefined && to - from < 1000) return h("span", { class: "run-clock num" }, tookWords(Math.max(0, to - from)));
  return h(LiveDur, { from, live, ...(to !== undefined ? { to } : {}) });
}

/** The piece with this id and the pieces above it, outermost first. */
export function agentPath(nodes: readonly AgentNode[], id: string): AgentNode[] | undefined {
  for (const n of nodes) {
    if (n.id === id) return [n];
    const below = agentPath(n.children, id);
    if (below) return [n, ...below];
  }
  return undefined;
}
