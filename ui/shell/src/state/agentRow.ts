// Agent presence in the sidebar (flow TAB-22), the pure part. An agent run is a mark on the row of its chat: the row keeps its one
// line, and the mark says how the run stands: going, waiting on the person, or stopped before it was done. The step it is on, as the
// app publishes it (the Agent's run row title, AGT-02 `liveRowTitle`: "Comparing 212 rows…", else "Working…"; "Needs your approval"
// while it waits), is in the row's tooltip and its spoken name. A run that waits floats to the top of its list. Only published facts
// are read: a run row (`kind: "run"`) with `state.agent` is going while it is `loading` and waits on the person while it is not
// (`isWaitingRun`, the rule state/drift.ts and state/attention.ts already use); one with no `agent` that is `unread` stopped (as
// state/home.ts reads it). No signals, no DOM.
import type { Node, SbEntry } from "./sidebarModel";

/** A run an agent is at work in. */
export const isLiveRun = (e: Pick<SbEntry, "kind" | "state">): boolean => e.kind === "run" && !!e.state?.agent && !!e.state.loading;
/** A run that waits on the person (an approval): its app still marks it as the agent's, but it is not loading. */
export const isWaitingRun = (e: Pick<SbEntry, "kind" | "state">): boolean => e.kind === "run" && !!e.state?.agent && !e.state.loading;
/** A run that ended before it was done (interrupted, or failed), and that nobody has dealt with yet. */
export const isStoppedRun = (e: Pick<SbEntry, "kind" | "state">): boolean => e.kind === "run" && !e.state?.agent && !e.state?.loading && !!e.state?.unread;

/** How a run stands. Each has a mark of its own shape (frame/sidebar/rows.tsx `RunMark`), never only a colour. */
export type RunPhase = "working" | "needs" | "stopped";
export const runPhase = (e: Pick<SbEntry, "kind" | "state">): RunPhase | null =>
  isLiveRun(e) ? "working" : isWaitingRun(e) ? "needs" : isStoppedRun(e) ? "stopped" : null;

/** The one to show of several: what waits on the person, then what is going, then what stopped, which stays until it is dealt with. */
export const topPhase = (list: Iterable<Pick<SbEntry, "kind" | "state">>): RunPhase | null => {
  let top: RunPhase | null = null;
  for (const e of list) {
    const p = runPhase(e);
    if (p === "needs") return p;
    if (p === "working" || (p && !top)) top = p;
  }
  return top;
};

/** The run a row carries as its mark: the first child that is such a run of the same app (the Agent nests each run under its chat). */
export function liveRunOf(node: Node): Node | undefined {
  return node.children.find((k) => k.entry.appId === node.entry.appId && runPhase(k.entry) !== null);
}

const parentKey = (e: SbEntry): string => `${e.appId}\u001f${e.parentId}`;
/** Every run a chat's row carries, by the chat's key, for the lists that do not nest (Tabs, Inbox, a project). */
export function runsByChat(list: readonly SbEntry[]): ReadonlyMap<string, SbEntry> {
  const out = new Map<string, SbEntry>();
  for (const e of list) if (e.parentId && !e.redacted && runPhase(e) !== null && !out.has(parentKey(e))) out.set(parentKey(e), e);
  return out;
}
/**
 * A flat list without the runs whose chat is in it: the chat's row has their mark. A chat that does not say itself that it is at work
 * or new is marked as the agent's, so no fold puts it away while its run goes or waits. Returns the same array when there are none.
 */
export function withoutCarriedRuns(list: SbEntry[]): SbEntry[] {
  const runs = runsByChat(list);
  if (!runs.size) return list;
  const carried = new Set<SbEntry>();
  const out = list.map((e) => {
    const run = e.kind === "run" ? undefined : runs.get(`${e.appId}\u001f${e.id}`);
    if (!run) return e;
    carried.add(run);
    return e.state?.agent || e.state?.unread ? e : { ...e, state: { ...e.state, agent: true } };
  });
  return carried.size ? out.filter((e) => !carried.has(e)) : list;
}

/**
 * A run row drawn on its own, its chat not in the list: its title is the step and its subtitle names what it belongs to, so the row
 * is named by the subtitle. Never for a redacted row (its placeholder has no subtitle anyway) or a run that names no parent.
 */
export const runAlone = (e: SbEntry): boolean => runPhase(e) !== null && !e.redacted && !!e.parentId && !!e.subtitle?.trim();

/** What an entry row says of a run; null when the row has none. */
export interface LiveLine {
  /** The row's name. */
  head: string;
  /** The step, for the tooltip and the spoken name. */
  line: string;
  phase: RunPhase;
}

/** The run of a row: its child's, or its own when it is a run drawn alone. */
export function liveLineOf(node: Node, run: SbEntry | undefined = liveRunOf(node)?.entry): LiveLine | null {
  const e = node.entry;
  const phase = runPhase(run ?? e);
  if (run && phase) return { head: e.title, line: run.title, phase };
  if (phase && runAlone(e)) return { head: (e.subtitle ?? "").trim(), line: e.title, phase };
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
