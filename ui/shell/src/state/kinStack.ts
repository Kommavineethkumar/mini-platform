// Kin (labs.kin, ROOMS-SPEC.md 3.8 `kinStack`): which rows "Make a stack" on a pulled thread would gather. Pure.
//
// The spec's set is the row, its thread up to 3 steps back and what came straight from it (at most 12). A stack is a
// Browser group, so only Browser tabs that a group may take are gathered: open, not private, not pinned (a group would unpin
// it), in no group already (the person's own grouping is never undone) and not driven by an agent. Notes, chats and other
// apps' rows stay where they are. Grouping moves no tab between rooms: a room holds its tabs by id, not by group.
import { BROWSER_APP } from "./labs";
import { isPrivate, kinGraph, type KinRelative, type Room } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

/** Steps back along the thread a stack reaches. */
export const KIN_STACK_BACK = 3;
/** Rows that came straight from the row a stack takes, at most. */
export const KIN_STACK_ON = 12;

/** Tabs in one stack at most: the row, 3 back and 12 on (the Browser refuses more). */
export const KIN_STACK_MAX = 1 + KIN_STACK_BACK + KIN_STACK_ON;

/** Can a stack from kin take this row. */
export function stackableTab(e: SbEntry | null | undefined): e is SbEntry {
  return !!e && e.kind === "tab" && e.appId === BROWSER_APP && !isPrivate(e) && !e.pinned && !e.group && !e.state?.agent;
}

export interface KinStackPlan {
  /** The tab the stack is named after: the one furthest back on the thread. */
  anchor: SbEntry;
  /** Every tab it gathers, the anchor first, in the thread's order. */
  tabs: SbEntry[];
  /** Relatives in the stack's reach that stay where they are (another app's rows, private, pinned, grouped or agent tabs). */
  left: number;
}

/**
 * What "Make a stack" would gather from the thread `list` of `entry` (`kinGraph(...).thread`): the relatives at most 3 steps
 * back (where the thread started first), the row itself, then its direct relatives further on (at most 12). Null when fewer
 * than two tabs can be gathered.
 */
export function kinStackPlan(entry: SbEntry, list: readonly KinRelative[]): KinStackPlan | null {
  if (isPrivate(entry)) return null;
  const back = list.filter((r) => r.dir === "from" && (r.depth ?? 1) <= KIN_STACK_BACK);
  const on = list.filter((r) => r.dir === "to" && (r.depth ?? 1) === 1).slice(0, KIN_STACK_ON);
  // A closed relative is not counted as left: there is nothing of it to leave anywhere.
  const reach: (SbEntry | "private" | null)[] = [...back, null, ...on].map((r) => (r === null ? entry : r.private ? "private" : r.entry));
  const seen = new Set<string>();
  const tabs: SbEntry[] = [];
  let left = 0;
  for (const e of reach) {
    if (e === "private") { left++; continue; }
    if (!stackableTab(e)) { if (e && e !== entry) left++; continue; }
    if (seen.has(keyOf(e))) continue;
    seen.add(keyOf(e));
    tabs.push(e);
  }
  const cut = tabs.slice(0, KIN_STACK_MAX);
  const anchor = cut[0];
  return anchor && cut.length >= 2 ? { anchor, tabs: cut, left: left + tabs.length - cut.length } : null;
}

/** The spec's `kinStack(entries, rooms, key)`: the keys a stack from that row's thread would gather (empty when none). */
export function kinStack(entries: readonly SbEntry[], rooms: readonly Room[], key: string): string[] {
  const entry = entries.find((e) => keyOf(e) === key);
  if (!entry) return [];
  return kinStackPlan(entry, kinGraph(entries, rooms).thread(key))?.tabs.map(keyOf) ?? [];
}
