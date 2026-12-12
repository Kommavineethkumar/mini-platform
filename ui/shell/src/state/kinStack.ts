// Kin (labs.kin, ROOMS-SPEC.md 3.8 `kinStack`): which rows "Make a stack" on a pulled thread would gather. Pure.
//
// The spec's set is the row, its thread up to 3 steps back and what came straight from it (at most 12). A stack is a
// Browser group, so only Browser tabs that a group may take are gathered: open, not private, not pinned (a group would unpin
// it), in no group already (the person's own grouping is never undone) and not driven by an agent. Notes, chats and other
// apps' rows stay where they are. Grouping moves no tab between rooms: a room holds its tabs by id, not by group.
//
// A group can hold only tabs, so a thread's notes and Agent chats come along another way (`kinStackBeside`): at most two of
// them, from the same reach, open beside the stacked tabs as panes. Never a private row, and never one walled in another Room.
import { AGENT_APP, BROWSER_APP } from "./labs";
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
  /** Notes and Agent chats of the thread that open beside the stack as panes (at most `KIN_STACK_BESIDE`), in the thread's order. */
  beside?: SbEntry[];
}

/** Notes and chats that come along beside a stack, at most. */
export const KIN_STACK_BESIDE = 2;
/** Notes' app id: its rows (kind `item`) are notes. */
export const KIN_NOTES_APP = "dev.mini.notes";

export interface KinBesideOptions {
  /** How many may come along (the panes the window has room for beside the Browser's, never more than `KIN_STACK_BESIDE`). */
  max: number;
  /** A relative walled in a Room (Customs): it never comes along. */
  walled?: (r: KinRelative) => boolean;
  /** Adds the app's own privacy declaration to the row's. */
  isPrivate?: (e: SbEntry) => boolean;
  /** Can this app show a view in a column here. */
  canPane?: (appId: string) => boolean;
}

/** Is `e` a note (Notes' own row) or an Agent chat: what can come along beside a stack. */
export const isNoteOrChat = (e: SbEntry): boolean => (e.appId === KIN_NOTES_APP && e.kind === "item") || (e.appId === AGENT_APP && e.kind === "chat");

/** The thread's relatives a stack reaches: up to 3 steps back, then the row's direct relatives further on (at most 12). */
function reachOf(list: readonly KinRelative[]): { back: KinRelative[]; on: KinRelative[] } {
  return {
    back: list.filter((r) => r.dir === "from" && (r.depth ?? 1) <= KIN_STACK_BACK),
    on: list.filter((r) => r.dir === "to" && (r.depth ?? 1) === 1).slice(0, KIN_STACK_ON),
  };
}

/**
 * The notes and Agent chats in a stack's reach that open beside it, in the thread's order: open, not private or redacted (nor
 * private by the app's own word), not walled in another Room, and of an app that can be a pane. At most `o.max` (and never
 * more than `KIN_STACK_BESIDE`). The row itself never: it is where it is already.
 */
export function kinStackBeside(entry: SbEntry, list: readonly KinRelative[], o: KinBesideOptions): SbEntry[] {
  const max = Math.min(KIN_STACK_BESIDE, Math.max(0, Math.floor(o.max)));
  if (!max || isPrivate(entry) || o.isPrivate?.(entry)) return [];
  const { back, on } = reachOf(list);
  const out: SbEntry[] = [];
  const seen = new Set<string>([keyOf(entry)]);
  for (const r of [...back, ...on]) {
    const e = r.entry;
    if (!e || r.private || isPrivate(e) || o.isPrivate?.(e) || o.walled?.(r) || !isNoteOrChat(e)) continue;
    if (o.canPane && !o.canPane(e.appId)) continue;
    if (seen.has(keyOf(e))) continue;
    seen.add(keyOf(e));
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * What "Make a stack" would gather from the thread `list` of `entry` (`kinGraph(...).thread`): the relatives at most 3 steps
 * back (where the thread started first), the row itself, then its direct relatives further on (at most 12). Null when fewer
 * than two tabs can be gathered. With `besideOpts`, the notes and chats that come along beside it too (`kinStackBeside`).
 */
export function kinStackPlan(entry: SbEntry, list: readonly KinRelative[], besideOpts?: KinBesideOptions): KinStackPlan | null {
  if (isPrivate(entry)) return null;
  const { back, on } = reachOf(list);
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
  if (!anchor || cut.length < 2) return null;
  // What comes along beside the stack was counted as staying where it is: it no longer is.
  const beside = besideOpts ? kinStackBeside(entry, list, besideOpts) : [];
  const plan: KinStackPlan = { anchor, tabs: cut, left: left - beside.length + tabs.length - cut.length };
  return beside.length ? { ...plan, beside } : plan;
}

/** The spec's `kinStack(entries, rooms, key)`: the keys a stack from that row's thread would gather (empty when none). */
export function kinStack(entries: readonly SbEntry[], rooms: readonly Room[], key: string): string[] {
  const entry = entries.find((e) => keyOf(e) === key);
  if (!entry) return [];
  return kinStackPlan(entry, kinGraph(entries, rooms).thread(key))?.tabs.map(keyOf) ?? [];
}
