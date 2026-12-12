// Lanes (labs.lanes): a room you are not in, shown as lanes, read only. The pure part.
//
// Only what the shell already keeps about that room is used, and nothing is made up:
// - its items: the open rows Rooms would list for it (`roomRows`: its panes' tabs, its stack's tabs, things moved in), and
//   the items it remembers that are not open now (`roomRefs`), by the title it saved with them;
// - their lanes: `Room.lanes` as last left (the room's own placements), or, for a room never shown as lanes, every item in
//   the first lane, as turning lanes on would show it;
// - its saved arrangement: which pane each item was in (`pane`).
// What the room does not keep is said, not filled in: a stack whose tabs are not open now, panes that keep only their latest
// tabs, an item saved with no title. Moving, renaming and opening lanes happen only in the room you are in (lanesStore.ts).
import { newLanes, sortKeysIntoLanes, type Lane } from "./lanes";
import { MAX_RECENT, refKey, roomRefs, roomRows, type PaneKey, type Room } from "./rooms";
import { keyOf, type Pile, type SbEntry } from "./sidebarModel";

/** One item of a room you are not in. */
export interface PeekItem {
  /** `keyOf`: app id and the app's own id. */
  key: string;
  appId: string;
  /** Its title, or null when the room saved none for an item that is not open. */
  title: string | null;
  /** The live row when the item is open now, else null (only remembered). */
  entry: SbEntry | null;
  /** The pane it was in when the room was last left, when the room kept that. */
  pane: PaneKey | null;
}
export interface PeekGroup { lane: Lane; items: PeekItem[] }
export interface RoomPeek {
  groups: PeekGroup[];
  /** The room was shown as lanes before (its own lanes); false: a fresh set, everything in the first lane. */
  sorted: boolean;
  /** Items open now / remembered but not open. */
  open: number;
  closed: number;
  /** What the shell does not keep about this room, in words, so the gaps are said rather than filled in. */
  missing: string[];
}

/** The pane each remembered item was in, from the room's saved tabs. */
function panesOf(room: Room): Map<string, PaneKey> {
  const out = new Map<string, PaneKey>();
  for (const [k, t] of Object.entries(room.tabs) as [PaneKey, NonNullable<Room["tabs"][PaneKey]>][]) {
    if (t.active && !out.has(refKey(t.active))) out.set(refKey(t.active), k);
    for (const r of t.recent) if (!out.has(refKey(r))) out.set(refKey(r), k);
  }
  return out;
}

/**
 * A room you are not in, as lanes: its open items and the ones it remembers, in its lanes. `live` is the sidebar's rows now
 * and `piles` its stacks, as Rooms lists them.
 */
export function peekLanes(room: Room, live: readonly SbEntry[], piles: readonly Pile[], horizontalTabs?: ReadonlySet<string>): RoomPeek {
  const panes = panesOf(room);
  const items: PeekItem[] = [];
  const seen = new Set<string>();
  for (const r of roomRows(room, live, piles)) {
    const k = keyOf(r.entry);
    if (seen.has(k)) continue;
    seen.add(k);
    // Remember the open key before filtering so it cannot reappear below as a closed tab.
    if (r.entry.kind === "tab" && horizontalTabs?.has(r.entry.appId)) continue;
    items.push({ key: k, appId: r.entry.appId, title: r.entry.title, entry: r.entry, pane: r.pane ?? panes.get(k) ?? null });
  }
  const open = items.length;
  let untitled = 0;
  for (const ref of roomRefs(room)) {
    const k = refKey(ref);
    if (seen.has(k)) continue;
    seen.add(k);
    const title = ref.title?.trim() ? ref.title : null;
    if (!title) untitled++;
    items.push({ key: k, appId: ref.appId, title, entry: null, pane: panes.get(k) ?? null });
  }
  const closed = items.length - open;
  const lanes = room.lanes ?? newLanes(false);
  const groups = sortKeysIntoLanes(lanes, items, (i) => i.key);

  const missing: string[] = [];
  const first = lanes.lanes[0]?.name ?? "the first lane";
  if (!room.lanes) missing.push(`This room has not been sorted into lanes yet, so everything is in ${first}.`);
  if (room.stack && !piles.some((p) => p.id === room.stack)) missing.push("Its stack's tabs are not open now, and the room does not keep them one by one.");
  if (Object.values(room.tabs).some((t) => (t?.recent.length ?? 0) >= MAX_RECENT)) {
    missing.push(`Each of its panes keeps only its latest ${MAX_RECENT + 1} tabs, so older ones are not listed.`);
  }
  if (untitled) missing.push(`${untitled} ${untitled === 1 ? "item that is not open was" : "items that are not open were"} saved without a title.`);
  if (!seen.size) missing.push("It keeps no items: only its arrangement of panes.");
  return { groups, sorted: !!room.lanes, open, closed, missing };
}

/** What a peeked item is called: its title, or a plain name when the room saved none. */
export const peekName = (i: PeekItem): string => i.title ?? "An item with no saved title";
