// Agent presence in the sidebar (flow TAB-22), the pure part. An agent run is a row with a live line: the step it is on, as
// the app already publishes it (the Agent's run row title, AGT-02 `liveRowTitle`: "Comparing 212 rows…", else "Working…";
// "Needs your approval" while it waits). A run that waits on the person wears a "Needs you" ring and floats to the top of its
// list. Only published facts are read: a run row (`kind: "run"`) with `state.agent` is going while it is `loading` and waits on
// the person while it is not (`isWaitingRun`, the rule state/drift.ts and state/attention.ts already use). No signals, no DOM.
import type { Node, SbEntry } from "./sidebarModel";

/** A run an agent is at work in. */
export const isLiveRun = (e: Pick<SbEntry, "kind" | "state">): boolean => e.kind === "run" && !!e.state?.agent && !!e.state.loading;
/** A run that waits on the person (an approval): its app still marks it as the agent's, but it is not loading. */
export const isWaitingRun = (e: Pick<SbEntry, "kind" | "state">): boolean => e.kind === "run" && !!e.state?.agent && !e.state.loading;
const isAgentRun = (e: SbEntry) => isLiveRun(e) || isWaitingRun(e);

/**
 * The run a row carries as its live line: the first child that is a going or waiting run of the same app (the Agent nests each
 * live run under its chat). The row then draws the run's title under its own and the run is not drawn a second time.
 */
export function liveRunOf(node: Node): Node | undefined {
  return node.children.find((k) => k.entry.appId === node.entry.appId && isAgentRun(k.entry));
}

/**
 * A run row drawn on its own, not under its chat (a flat list: Thread, Inbox, Sites' "Everything else"): its title is the step
 * and its subtitle names what it belongs to, so the row leads with the subtitle and puts the step on the live line. Never for
 * a redacted row (its placeholder has no subtitle anyway) or a run that names no parent.
 */
export const runAlone = (e: SbEntry): boolean => isAgentRun(e) && !e.redacted && !!e.parentId && !!e.subtitle?.trim();

/** What an entry row draws for agent presence; null when the row has no live line. */
export interface LiveLine {
  /** The row's first line. */
  head: string;
  /** The step, under it. */
  line: string;
  /** The run waits on the person: the "Needs you" ring. */
  needs: boolean;
}

/** The live line of a row: from its live child run, or its own when it is a run drawn alone. */
export function liveLineOf(node: Node, run: Node | undefined = liveRunOf(node)): LiveLine | null {
  const e = node.entry;
  if (run) return { head: e.title, line: run.entry.title, needs: isWaitingRun(run.entry) };
  if (runAlone(e)) return { head: (e.subtitle ?? "").trim(), line: e.title, needs: isWaitingRun(e) };
  return null;
}

/** The node waits on the person: it is a waiting run, or a child run of the same app is. */
export const waitsOnYou = (n: Node): boolean =>
  isWaitingRun(n.entry) || n.children.some((k) => k.entry.appId === n.entry.appId && isWaitingRun(k.entry));

/** Stable: the items that wait first, each part in the order it had. Returns the same array when nothing waits. */
export function floatWaiting<T>(items: T[], waits: (t: T) => boolean): T[] {
  const up = items.filter(waits);
  if (!up.length || up.length === items.length) return items;
  return [...up, ...items.filter((t) => !waits(t))];
}

/**
 * A flat list's float: waiting runs and the row each names as its parent in the same app (its chat) go first, in the order
 * they had; everything else keeps its order.
 */
export function floatWaitingEntries(list: SbEntry[]): SbEntry[] {
  const parents = new Set<string>();
  for (const e of list) if (e.parentId && isWaitingRun(e)) parents.add(`${e.appId}\u001f${e.parentId}`);
  if (!parents.size) return list;
  return floatWaiting(list, (e) => isWaitingRun(e) || parents.has(`${e.appId}\u001f${e.id}`));
}
