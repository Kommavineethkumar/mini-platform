// Rooms, flow TAB-18 (docs/design/mini-vision/sidebar.html#flow=TAB-18): two pure helpers for the Rooms sidebar.
//
//   - `todayStrips`: for each room, when you were in it today, as spans on one shared strip of today's hours, so every
//     other room's row can carry "a strip of when you were in it today" and the strips line up. A room keeps only the
//     moments you entered it (`Room.visits`, the last 30); leaving a room for no room is not recorded, so a stay runs to
//     the next entry into any room, to now, or at most STAY_CAP_MS, whichever comes first.
//   - `allTabs`: every tab of every room (and the hallway) in one list, newest first, each with the room it is in: the
//     flattened view the flow reaches with "All tabs".
//
// Nothing here is stored or sent; both are read from what Rooms already keeps and lists.
import { keyOf, pilesOf, timeOf, type Pile, type SbEntry } from "./sidebarModel";
import { roomRows, type Room } from "./rooms";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** The longest a single visit is drawn: the next room you enter usually ends it first. */
export const STAY_CAP_MS = 90 * MIN;

export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const hourOf = (t: number) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.getTime(); };

export interface Stay { from: number; to: number }
/** A stay as a span of the strip: `a` and `b` are fractions (0 to 1) of the strip from `from` to `to`. */
export interface StaySpan extends Stay { a: number; b: number }
export interface TodayStrips {
  /** The strip's start: the hour of the first stay today, or an hour before now. Never before midnight. */
  from: number;
  /** The strip's end: the end of the current hour. */
  to: number;
  /** Room id -> today's stays, oldest first. Rooms not visited today have no key. */
  stays: Record<string, StaySpan[]>;
}

/** Today's stays in each room, on one shared strip (see the file comment for how a stay ends). */
export function todayStrips(rooms: readonly Pick<Room, "id" | "visits">[], now: number): TodayStrips {
  const day = startOfDay(now);
  const all = rooms.flatMap((r) => r.visits.filter((t) => Number.isFinite(t) && t <= now).map((t) => ({ id: r.id, t })))
    .sort((x, y) => x.t - y.t);
  const raw: { id: string; from: number; to: number }[] = [];
  all.forEach((v, i) => {
    const next = all.slice(i + 1).find((w) => w.t > v.t);
    const to = Math.min(next ? next.t : now, v.t + STAY_CAP_MS, now);
    if (to <= day) return;
    const from = Math.max(v.t, day);
    if (to > from) raw.push({ id: v.id, from, to });
  });
  const first = raw[0] ? Math.max(day, hourOf(raw[0].from)) : Math.max(day, hourOf(now) - HOUR);
  const to = hourOf(now) + HOUR;
  const from = Math.min(first, to - HOUR);
  const span = to - from;
  const frac = (t: number) => Math.max(0, Math.min(1, (t - from) / span));
  const stays: Record<string, StaySpan[]> = {};
  for (const s of raw) {
    let list = stays[s.id];
    if (!list) { list = []; stays[s.id] = list; }
    const prev = list[list.length - 1];
    // Back-to-back entries into the same room (a reload, a second window) read as one stay.
    if (prev && s.from - prev.to < MIN) { prev.to = s.to; prev.b = frac(s.to); continue; }
    list.push({ from: s.from, to: s.to, a: frac(s.from), b: frac(s.to) });
  }
  return { from, to, stays };
}

/** "9:10 to 10:05, 14:00 to now": a room's stays in words, for its row's name. */
export function staysWords(stays: readonly Stay[], now: number, clock: (t: number) => string): string {
  return stays.map((s) => `${clock(s.from)} to ${now - s.to < MIN ? "now" : clock(s.to)}`).join(", ");
}

/** What the sidebar calls the tabs no room holds (the spec's "hallway"). "Not in a project" says the same of projects. */
export const NO_ROOM = "Not in a room";
/** The heading over the panes on screen while they are in no room (the spec's "Loose"). */
export const NO_ROOM_NOW = "On screen now";

export interface AllTabsRow {
  entry: SbEntry;
  /** The room the row is in, or null for the hallway. */
  roomId: string | null;
  roomName: string;
}

/**
 * Every row of every room, then the hallway's, in one list, newest first (rows with no time last, in the order Rooms lists
 * them). One row per entry: an entry is listed under the first room that lists it.
 */
export function allTabs(rooms: readonly Room[], entries: readonly SbEntry[], appName: (appId: string) => string = (a) => a, piles?: readonly Pile[]): AllTabsRow[] {
  const ps = piles ?? pilesOf(entries, appName).piles;
  const seen = new Set<string>();
  const out: AllTabsRow[] = [];
  for (const r of rooms) {
    for (const row of roomRows(r, entries, ps)) {
      const k = keyOf(row.entry);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ entry: row.entry, roomId: r.id, roomName: r.name });
    }
  }
  for (const e of entries) {
    const k = keyOf(e);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ entry: e, roomId: null, roomName: NO_ROOM });
  }
  return out
    .map((x, i) => ({ x, i, t: timeOf(x.entry) }))
    .sort((p, q) => (q.t ?? -Infinity) - (p.t ?? -Infinity) || p.i - q.i)
    .map((p) => p.x);
}
