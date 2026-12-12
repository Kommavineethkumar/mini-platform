// Lanes (labs.lanes; sidebar.html#lanes, CRITIQUE: "Lanes should be a Rooms state"): the room you are in, shown as a few
// named horizontal lanes ("Reading", "Doing", "Waiting") that its items are dragged between. Lanes are only how a room is
// arranged: nothing opens or closes when an item changes lane, and opening a lane only puts its items side by side.
//
// This file is the pure part: the lanes a room keeps (`Room.lanes`), sorting a room's rows into lanes, the edits (move an
// item, rename, add, remove, reorder lanes), the side-by-side layout a lane makes, and parsing. Stored with the room in
// `mini.rooms.v1.<workspace>` (state/roomsStore.ts), so it goes wherever the room goes and is deleted with it. Items are
// kept by key (`keyOf`: app id and the app's own id), never by title or address, and private rows are never placed.
// The shell's side is state/lanesStore.ts; the sidebar part is frame/sidebar/Lanes.tsx.
import type { ShellLayout, ViewItem } from "./layout";
import type { RoomRow } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

export interface Lane {
  /** "ln" and a number, unique within the room. */
  id: string;
  name: string;
  /** The items placed in this lane, by `keyOf`, in the order shown. */
  keys: string[];
}

export interface RoomLanes {
  /** The room is shown as lanes (off: its usual list). The lanes are kept either way. */
  on: boolean;
  lanes: Lane[];
}

/** The lanes a room starts with. */
export const DEFAULT_LANES: readonly string[] = ["Reading", "Doing", "Waiting"];
/** "A few" lanes: never more than this. */
export const MAX_LANES = 5;
export const MAX_LANE_NAME = 30;
/** Items placed in one lane, at most (the oldest placed fall back to the first lane). */
export const MAX_LANE_KEYS = 40;
const MAX_KEY = 400;

/** A room's lanes as it starts: the three default lanes, every item in the first. */
export function newLanes(on = true): RoomLanes {
  return { on, lanes: DEFAULT_LANES.map((name, i) => ({ id: `ln${i + 1}`, name, keys: [] })) };
}

const cleanLaneName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_LANE_NAME);

// ---------------------------------------------------------------- sorting rows into lanes

export interface LaneGroup { lane: Lane; rows: RoomRow[] }

/** Sort `items` into lanes by key: each lane's placed items in its order, every item placed nowhere at the end of the first. */
export function sortKeysIntoLanes<T>(lanes: RoomLanes, items: readonly T[], key: (t: T) => string): { lane: Lane; items: T[] }[] {
  const byKey = new Map(items.map((t) => [key(t), t] as const));
  const placed = new Set<string>();
  const groups = lanes.lanes.map((lane) => {
    const mine: T[] = [];
    for (const k of lane.keys) {
      const t = byKey.get(k);
      if (t !== undefined && !placed.has(k)) { placed.add(k); mine.push(t); }
    }
    return { lane, items: mine };
  });
  const loose = items.filter((t) => !placed.has(key(t)));
  if (groups[0]) groups[0] = { ...groups[0], items: [...groups[0].items, ...loose] };
  return groups;
}

/**
 * A room's live rows sorted into its lanes: each lane's placed items in their order, and every item placed nowhere (new
 * tabs, or a lane that was removed) at the end of the first lane, in the room's own order. Placed keys whose item is not
 * open are skipped (they keep their place for when it is back).
 */
export function sortIntoLanes(lanes: RoomLanes, rows: readonly RoomRow[]): LaneGroup[] {
  return sortKeysIntoLanes(lanes, rows, (r) => keyOf(r.entry)).map((g) => ({ lane: g.lane, rows: g.items }));
}

/** The lane an item is shown in: where it was placed, else the first lane. */
export function laneOf(lanes: RoomLanes, key: string): Lane | undefined {
  return lanes.lanes.find((l) => l.keys.includes(key)) ?? lanes.lanes[0];
}

// ---------------------------------------------------------------- edits (each returns the same object when nothing changes)

/**
 * Put an item in a lane, before `beforeKey` (an item shown in that lane) or at its end, and out of every other lane.
 * `shown` is the lane's items as shown now (placed and loose), so a drop before a loose item keeps the order the person saw.
 */
export function moveToLane(lanes: RoomLanes, key: string, laneId: string, beforeKey: string | null = null, shown: readonly string[] = []): RoomLanes {
  const target = lanes.lanes.find((l) => l.id === laneId);
  if (!target || key.length > MAX_KEY || beforeKey === key) return lanes;
  const base = shown.length ? shown.filter((k) => k !== key) : target.keys.filter((k) => k !== key);
  const at = beforeKey ? base.indexOf(beforeKey) : -1;
  const order = at < 0 ? [...base, key] : [...base.slice(0, at), key, ...base.slice(at)];
  // Over the cap, the last items of the lane fall back to the first lane; the one just moved always stays where it was dropped.
  const keys = [...order];
  for (let i = keys.length - 1; keys.length > MAX_LANE_KEYS && i >= 0; i--) if (keys[i] !== key) keys.splice(i, 1);
  const before = target.keys;
  const same = before.length === keys.length && before.every((k, i) => k === keys[i]) && lanes.lanes.every((l) => l.id === laneId || !l.keys.includes(key));
  if (same) return lanes;
  return { ...lanes, lanes: lanes.lanes.map((l) => (l.id === laneId ? { ...l, keys } : l.keys.includes(key) ? { ...l, keys: l.keys.filter((k) => k !== key) } : l)) };
}

/** The lane `dir` steps up or down from the one an item is in, or undefined at the first or last lane. */
export function laneBeside(lanes: RoomLanes, key: string, dir: -1 | 1): Lane | undefined {
  const lane = laneOf(lanes, key);
  const at = lane ? lanes.lanes.indexOf(lane) : -1;
  return at < 0 ? undefined : lanes.lanes[at + dir];
}

export function renameLane(lanes: RoomLanes, id: string, name: string): RoomLanes {
  const n = cleanLaneName(name);
  const lane = lanes.lanes.find((l) => l.id === id);
  if (!lane || !n || n === lane.name) return lanes;
  return { ...lanes, lanes: lanes.lanes.map((l) => (l.id === id ? { ...l, name: n } : l)) };
}

/** A name no lane has: "Lane 4", "Lane 5"… */
export function freeLaneName(lanes: RoomLanes): string {
  const taken = new Set(lanes.lanes.map((l) => l.name.toLowerCase()));
  for (let i = lanes.lanes.length + 1; ; i++) if (!taken.has(`lane ${i}`)) return `Lane ${i}`;
}

/** A new empty lane at the end. Null when the room already has the most lanes. */
export function addLane(lanes: RoomLanes, name?: string): { lanes: RoomLanes; id: string } | null {
  if (lanes.lanes.length >= MAX_LANES) return null;
  const n = Math.max(0, ...lanes.lanes.map((l) => Number(l.id.slice(2)) || 0)) + 1;
  const id = `ln${n}`;
  return { lanes: { ...lanes, lanes: [...lanes.lanes, { id, name: cleanLaneName(name ?? "") || freeLaneName(lanes), keys: [] }] }, id };
}

/** Remove a lane: its items go back to the first lane that is left. The last lane cannot be removed. */
export function removeLane(lanes: RoomLanes, id: string): RoomLanes {
  if (lanes.lanes.length <= 1 || !lanes.lanes.some((l) => l.id === id)) return lanes;
  return { ...lanes, lanes: lanes.lanes.filter((l) => l.id !== id) };
}

/** Move a lane one place up or down. */
export function moveLane(lanes: RoomLanes, id: string, dir: -1 | 1): RoomLanes {
  const i = lanes.lanes.findIndex((l) => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= lanes.lanes.length) return lanes;
  const next = lanes.lanes.map((l, n) => (n === i ? lanes.lanes[j] : n === j ? lanes.lanes[i] : l) ?? l);
  return { ...lanes, lanes: next };
}

export const showLanes = (lanes: RoomLanes, on: boolean): RoomLanes => (lanes.on === on ? lanes : { ...lanes, on });

// ---------------------------------------------------------------- opening a lane: its items side by side

/** Rows a lane can put on screen: not private and not redacted. */
export const canLayOut = (e: SbEntry) => !e.private && !e.redacted;

/**
 * Which of a lane's items to put side by side: in lane order, at most `maxCols`, one per view (`viewFor` says which view
 * would show the item, or null when none can). An item whose view is already taken by an earlier one is left out: an app
 * with one view shows one of its items at a time.
 */
export function pickSideBySide<V extends { id: string }>(rows: readonly SbEntry[], maxCols: number, viewFor: (e: SbEntry, taken: ReadonlySet<string>) => V | null): { shown: { entry: SbEntry; view: V }[]; left: SbEntry[] } {
  const shown: { entry: SbEntry; view: V }[] = [];
  const left: SbEntry[] = [];
  const taken = new Set<string>();
  for (const e of rows) {
    if (shown.length >= Math.max(1, maxCols) || !canLayOut(e)) { left.push(e); continue; }
    const v = viewFor(e, taken);
    if (!v || taken.has(v.id)) { left.push(e); continue; }
    taken.add(v.id);
    shown.push({ entry: e, view: v });
  }
  return { shown, left };
}

const asPane = (i: ViewItem): ViewItem => {
  // Equal widths: a lane's items come up side by side as equals. A view from the dock or the panel drops its height.
  const { col: _c, size: _s, ...rest } = i;
  return { ...rest, slot: "pane" };
};
const asHidden = (i: ViewItem): ViewItem => { const { col: _c, ...rest } = i; return { ...rest, slot: "pane" }; };

/**
 * `l` with `views` as its columns, left to right, in equal widths. Every other column stays open as a hidden column and the
 * dock and panel stay as they are: nothing is closed.
 */
export function sideBySideLayout(l: ShellLayout, views: readonly ViewItem[]): ShellLayout {
  const ids = new Set(views.map((v) => v.id));
  const others = l.items.filter((i) => !ids.has(i.id));
  const n = Math.max(1, Math.min(3, views.length)) as ShellLayout["mode"];
  return { ...l, mode: n, items: [...views.map(asPane), ...others.filter((i) => i.slot === "pane").map(asHidden), ...others.filter((i) => i.slot !== "pane")] };
}

/** What the toast and the announcer say after a lane opened. */
export function openedWords(laneName: string, shown: readonly SbEntry[], left: readonly SbEntry[]): string {
  const names = shown.map((e) => e.title);
  const what = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const lead = shown.length === 1 ? `${laneName}: ${what}.` : `${laneName} side by side: ${what}.`;
  return left.length ? `${lead} ${left.length} more ${left.length === 1 ? "item stays" : "items stay"} in the lane.` : lead;
}

// ---------------------------------------------------------------- storage

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A room's stored lanes, or undefined when there are none or they cannot be read. */
export function parseLanes(v: unknown): RoomLanes | undefined {
  if (!isObj(v) || !Array.isArray(v.lanes)) return undefined;
  const ids = new Set<string>();
  const seen = new Set<string>();
  const lanes: Lane[] = [];
  for (const x of v.lanes) {
    if (!isObj(x) || lanes.length >= MAX_LANES) continue;
    const id = typeof x.id === "string" && /^ln\d{1,4}$/.test(x.id) && !ids.has(x.id) ? x.id : null;
    const name = typeof x.name === "string" ? cleanLaneName(x.name) : "";
    if (!id || !name) continue;
    ids.add(id);
    const keys = (Array.isArray(x.keys) ? x.keys : []).filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= MAX_KEY && !seen.has(k) && !!seen.add(k)).slice(0, MAX_LANE_KEYS);
    lanes.push({ id, name, keys });
  }
  return lanes.length ? { on: v.on === true, lanes } : undefined;
}
