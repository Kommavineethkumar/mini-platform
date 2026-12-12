// What the sub-agent surfaces share: the way a transcript card opens its sub-agent in the Agents list, and a run's
// family read live (ticking while it is going, with the child runs it names loaded so their own steps can be read).
import { createContext } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { isLiveRun, useNow } from "../run/RunClock";
import { agentGoing, elapsedWords, familyUnloaded, runFamily, type AgentNode } from "./family";

/**
 * Opens a sub-agent in the Agents list: the run that started it, and the piece's id in that run's family. Absent where
 * no list sits beside the transcript (a run's own pane), and the cards then offer only the trace.
 */
export const AgentViewContext = createContext<((runId: string, id: string) => void) | undefined>(undefined);

/** A run's family, read again each second while the run is going, and the child runs this view lacks asked for once. */
export function useFamily(c: Controller, s: UiState, run: Run | undefined): { tree: AgentNode[]; now: number } {
  const ticking = !!run && isLiveRun(run);
  const tick = useNow(ticking);
  const now = ticking ? tick : Date.now();
  const tree = runFamily(s, run, now);
  const missing = familyUnloaded(s, tree);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (typeof c.loadRun !== "function") return;
    for (const id of missing) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void c.loadRun(id).catch(() => undefined);
    }
  }, [missing.join(" ")]);
  return { tree, now };
}

/** How long a piece has been going, or took: nothing for one still queued or one that never recorded its end. */
export function agentElapsed(node: Pick<AgentNode, "state" | "startedAt" | "endedAt">, now: number): string | undefined {
  if (node.state === "waiting") return undefined;
  const end = node.endedAt ?? (agentGoing(node) ? now : undefined);
  return end === undefined ? undefined : elapsedWords(end - node.startedAt);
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
