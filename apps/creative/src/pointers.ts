// Everyone's pointers (Labs, `labsPointers`, off by default): see where the others in a session are on the board, as
// named pointers that glide. From the "Apps made together" prototype's live cursors (Vinny's reference); what is Mini's
// own:
// - a pointer means the same thing on every screen. It travels as "this far into this card" (or this lane, or the
//   board), not as pixels, so it lands on the card the other person is over even when the board is sorted another way,
//   the window is narrower or the lanes wrap differently;
// - it glides on a spring between the ten updates a second the room sends, leans a little the way it moves, and its
//   name follows on a softer spring, like a small flag behind it;
// - it stays calm in a crowd: a pointer that stops folds its name away and fades to a dot, one that has been still a
//   while leaves, only the few people moving most recently keep their names out, and pointers bunched together share
//   one tag ("Asha +2");
// - on a narrow screen that shows one lane, someone in another lane waits at the board's edge on that lane's side.
// Pure: no imports, so it can be tested without a host.

/** Creative's own Labs switch, in its manifest (default off). */
export const POINTERS_SETTING = "labsPointers";
/** The lab is on only when the setting is exactly `true`. */
export function pointersLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[POINTERS_SETTING] === true;
}

// ---------------------------------------------------------------- where a pointer is

/** Where a pointer is, as it travels in presence (`cursor`): a place on the board and how far into it, 0 to 1. */
export interface Where { target: string; x: number; y: number }
/** What a target names. */
export type Place = { kind: "card"; id: string } | { kind: "lane"; id: string } | { kind: "board" };

export const BOARD_TARGET = "b";
export const cardTarget = (id: string): string => `c:${id}`;
export const laneTarget = (id: string): string => `l:${id}`;

/** What a target string names; null for anything this version cannot read. */
export function placeOf(target: string): Place | null {
  if (target === BOARD_TARGET) return { kind: "board" };
  const id = target.slice(2);
  if (!id || id.length > 200) return null;
  if (target.startsWith("c:")) return { kind: "card", id };
  if (target.startsWith("l:")) return { kind: "lane", id };
  return null;
}

/** A fraction kept to the board's 0 to 1, in steps of a thousandth (so a still pointer is not sent again). */
export function fraction(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
}

export interface Box { left: number; top: number; width: number; height: number }

/** How far into `box` the point (`px`, `py`) is. */
export function whereIn(target: string, box: Box, px: number, py: number): Where {
  return {
    target,
    x: box.width > 0 ? fraction((px - box.left) / box.width) : 0,
    y: box.height > 0 ? fraction((py - box.top) / box.height) : 0,
  };
}

/** The point a `where` names inside `box`. */
export function pointIn(box: Box, w: Pick<Where, "x" | "y">): { x: number; y: number } {
  return { x: box.left + box.width * w.x, y: box.top + box.height * w.y };
}

/** Whether two pointers would be drawn in the same place (so the second need not be sent). */
export function sameWhere(a: Where | null, b: Where | null): boolean {
  if (!a || !b) return a === b;
  return a.target === b.target && a.x === b.x && a.y === b.y;
}

/** A peer's pointer, if their presence carries one this version can read. */
export function liveWhere(cursor: unknown): Where | null {
  if (!cursor || typeof cursor !== "object") return null;
  const { target, x, y } = cursor as Record<string, unknown>;
  if (typeof target !== "string" || !placeOf(target)) return null;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { target, x, y };
}

// ---------------------------------------------------------------- motion

/** How quickly a pointer closes on where it was last heard, as a spring's natural frequency (radians a second). With
 *  updates ten times a second this glides from one to the next without lagging a whole update behind. */
export const POINTER_SPRING = 26;
/** The name's spring: softer, so it trails the pointer like a small flag. */
export const TAG_SPRING = 14;
/** Further than this in one jump (in pixels), a pointer is put down where it is rather than flown across the board. */
export const JUMP_PX = 900;

export interface Glide { x: number; y: number; vx: number; vy: number }

/** One step of a critically damped spring towards (`tx`, `ty`) over `dt` seconds. Never overshoots by much, never
 *  rings, and is stable for any step size (a frame after a stall is not a leap). */
export function glide(g: Glide, tx: number, ty: number, dt: number, omega = POINTER_SPRING): Glide {
  const t = Math.min(Math.max(dt, 0), 0.1);
  const step = (p: number, v: number, to: number): [number, number] => {
    // The exact solution of x'' = -w²(x - to) - 2w x' over t.
    const d = p - to;
    const e = Math.exp(-omega * t);
    const c = v + omega * d;
    return [to + (d + c * t) * e, (v - omega * c * t) * e];
  };
  const [x, vx] = step(g.x, g.vx, tx);
  const [y, vy] = step(g.y, g.vy, ty);
  return { x, y, vx, vy };
}

/** Whether a glide has come to rest at (`tx`, `ty`): within half a pixel and barely moving. */
export function settled(g: Glide, tx: number, ty: number): boolean {
  return Math.abs(g.x - tx) < 0.5 && Math.abs(g.y - ty) < 0.5 && Math.abs(g.vx) < 4 && Math.abs(g.vy) < 4;
}

/** The most a pointer leans, in degrees. */
export const LEAN_MAX = 12;
/** How a pointer leans with its sideways speed (pixels a second): into the move, never more than LEAN_MAX. */
export function leanOf(vx: number): number {
  if (!Number.isFinite(vx)) return 0;
  const lean = vx / 90;
  return Math.round(Math.max(-LEAN_MAX, Math.min(LEAN_MAX, lean)) * 10) / 10;
}

// ---------------------------------------------------------------- calm in a crowd

/** A pointer that has not moved for this long folds its name away and fades to a dot. */
export const REST_MS = 2500;
/** A pointer that has not moved for this long leaves the board. */
export const GONE_MS = 40_000;
/** At most this many moving pointers keep their names out; the rest are dots with a shape. */
export const NAMED_MAX = 5;
/** Pointers closer than this (in pixels) are one bunch, sharing one name tag. */
export const HUDDLE_PX = 36;

/** How a pointer is drawn: moving with its name, moving quietly (a crowd), still (a dot), or not at all. */
export type Mood = "named" | "quiet" | "resting" | "gone";

/** How each pointer is drawn, by when it last moved: names for the most recent movers only. */
export function moods(moved: ReadonlyMap<string, number>, now: number): Map<string, Mood> {
  const out = new Map<string, Mood>();
  const moving: [string, number][] = [];
  for (const [key, at] of moved) {
    const still = now - at;
    if (still >= GONE_MS) out.set(key, "gone");
    else if (still >= REST_MS) out.set(key, "resting");
    else moving.push([key, at]);
  }
  moving.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [i, [key]] of moving.entries()) out.set(key, i < NAMED_MAX ? "named" : "quiet");
  return out;
}

export interface Spot { key: string; x: number; y: number; at: number }

/** Pointers bunched together: each one's leader (the most recent mover in its bunch) and, for a leader, how many others
 *  share its tag. A pointer alone is its own leader with no others. Bunches are found greedily from the most recent
 *  mover, so a leader never changes because someone still at the edge of the bunch moved. */
export function huddles(spots: readonly Spot[], px = HUDDLE_PX): Map<string, { lead: string; more: number }> {
  const out = new Map<string, { lead: string; more: number }>();
  const order = [...spots].sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
  const leaders: Spot[] = [];
  for (const s of order) {
    const near = leaders.find((l) => Math.hypot(l.x - s.x, l.y - s.y) <= px);
    if (near) {
      out.set(s.key, { lead: near.key, more: 0 });
      out.set(near.key, { lead: near.key, more: (out.get(near.key)?.more ?? 0) + 1 });
    } else {
      leaders.push(s);
      out.set(s.key, { lead: s.key, more: 0 });
    }
  }
  return out;
}

/** The words on a bunch's tag: "Asha" alone, "Asha +2" with others. */
export function tagText(name: string, more: number): string {
  return more > 0 ? `${name} +${more}` : name;
}

/** Which side of a one-lane board someone in another lane waits on: the side their lane is, by the lanes' order. */
export function edgeOf(lanes: readonly string[], shown: string, theirs: string): "start" | "end" | null {
  const a = lanes.indexOf(shown), b = lanes.indexOf(theirs);
  if (a < 0 || b < 0 || a === b) return null;
  return b < a ? "start" : "end";
}

// ---------------------------------------------------------------- pointing at something for everyone

// "Look here": anyone can point at a card or a spot on the board (P, or "Point here for everyone" on a card), and
// everyone sees a ring open in that person's colour, the card framed, and "Asha: look here" beside it for a few
// seconds. Someone whose screen does not show that spot gets a chip at the board's edge that brings it into view. It
// travels as the person's presence `live` extra under POINT_KEY, like the playful wave, and is taken down when it ends.

/** Presence `live` key a point travels under (shared through liveExtra.ts). */
export const POINT_KEY = "creative.point";
/** How long a point shows, on every screen. */
export const POINT_MS = 6000;
/** A second point from the same person sooner than this replaces nothing: it is not sent. */
export const POINT_GAP_MS = 700;
/** At most this many points show at once; the oldest goes first. */
export const POINTS_MAX = 3;
/** How recently the mouse must have been over the board for P to point where it is, rather than at the focused card. */
export const POINT_MOUSE_MS = 4000;

/** A point as it travels: where, and which point of that person's it is (a new number each time they point). */
export interface Point extends Where { n: number }

/** A point read from someone's presence `live` extras, or null when there is none or it cannot be read. */
export function livePoint(live: unknown): Point | null {
  if (!live || typeof live !== "object") return null;
  const p = (live as Record<string, unknown>)[POINT_KEY];
  const w = liveWhere(p);
  const n = (p as { n?: unknown } | null)?.n;
  if (!w || typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
  return { ...w, n };
}

/** One point shown on this screen: whose, where, and when it began here (this screen's clock). */
export interface Shown { key: string; who: string; where: Where; since: number }

/** The points to show now: the newest POINTS_MAX that began less than POINT_MS ago, one per person, oldest first. */
export function pointsShown<T extends Shown>(all: readonly T[], now: number): T[] {
  const newest = new Map<string, T>();
  for (const p of all) {
    if (now - p.since >= POINT_MS) continue;
    const had = newest.get(p.who);
    if (!had || p.since >= had.since) newest.set(p.who, p);
  }
  return [...newest.values()].sort((a, b) => a.since - b.since).slice(-POINTS_MAX);
}

/** What a point says beside it. */
export function pointTag(name: string | null): string {
  return name ? `${name}: look here` : "You pointed here";
}

/** What a screen reader hears once when someone points: at a card (its words), a lane (its name) or the board. */
export function pointSaid(name: string | null, card: string | null, lane: string | null): string {
  const who = name ?? "You";
  const verb = name ? "is pointing at" : "pointed at";
  if (card) return `${who} ${verb} the card “${oneLineOf(card, 60)}”`;
  if (lane) return `${who} ${verb} ${lane}`;
  return `${who} ${verb} the board`;
}

const oneLineOf = (text: string, max: number): string => {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
};

/** Where a spot is against what shows: above it, below it, in a lane not shown, or in sight (null). */
export type Away = "above" | "below" | "start" | "end";
export function awayOf(y: number, top: number, bottom: number, edge: "start" | "end" | null): Away | null {
  if (edge) return edge;
  if (y < top + 8) return "above";
  if (y > bottom - 8) return "below";
  return null;
}

// ---------------------------------------------------------------- following someone's view

// Follow: press a person's pointer name (or Shift+P to go through the people here) and this screen goes where they are:
// the card their pointer rests on is brought into view, the lane switched on a phone, and what they point at too. A thin
// frame in their colour round the board and one bar ("Following Asha · Stop") say so. It stops the moment this person
// moves the board themselves (scrolls a lane, presses an arrow key, swipes), presses Stop or Escape, or the other
// person leaves. Only this screen changes: nothing is sent, and the person followed is not told. The host's "follow me"
// (host controls) can start the same thing with followPerson in PointerLayer.tsx.

/** Their pointer must rest on a place this long before this screen goes there, so a sweep across the board is not chased. */
export const FOLLOW_REST_MS = 250;
/** And this screen moves at most this often. */
export const FOLLOW_GAP_MS = 400;

/** The person after `current` in `keys` (the people with a pointer, in a steady order), or null after the last one. */
export function followNext(keys: readonly string[], current: string | null): string | null {
  if (keys.length === 0) return null;
  if (current === null) return keys[0] ?? null;
  const i = keys.indexOf(current);
  return i < 0 ? (keys[0] ?? null) : (keys[i + 1] ?? null);
}

/** What the follow bar says, and what a screen reader hears when following starts or stops. */
export const followText = (name: string): string => `Following ${name}`;
export function followStopped(name: string, why: "you" | "left"): string {
  return why === "left" ? `${name} left, so you stopped following` : `Stopped following ${name}`;
}
