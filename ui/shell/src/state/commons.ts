// Standing in the Commons, the flat fallback (Labs, `labs.commons`; frontier.html#standing-room). The pure part: where each
// pane of the screen stands around you in an Arc, a Ring or a Wall, which one you face at a given turn, how a turn steps from
// card to card, where each card sits on the flat dial, a split pair standing as one card (a diptych), how the arrangement and
// the turn are kept per Room, and the words the view says. No signals, no DOM.
//
// Angles are degrees, 0 straight ahead, negative to your left, wrapped to [-180, 180). The pane you face is the shell's
// focused pane (state/store.ts `focusView`), the one signal ⌘K and everything that acts on "this pane" already follow.
import { formatShortcut } from "@mini/kit";

import { formatShortcut } from "@mini/kit";

/** How the cards stand around you. */
export type Arrangement = "arc" | "ring" | "wall";
export const ARRANGEMENTS: readonly Arrangement[] = ["arc", "ring", "wall"];
export const ARRANGEMENT_NAMES: Record<Arrangement, string> = { arc: "Arc", ring: "Ring", wall: "Wall" };

/** Degrees between neighbouring cards on an arc and on a wall (the hub's numbers); a ring shares the full turn. */
export const ARC_STEP = 40;
export const WALL_STEP = 14;
/** The widest a card's "you face it" window gets, either side of it (the hub's 24°), and the narrowest. */
export const MAX_REACH = 24;
export const MIN_REACH = 5;
/** Degrees one press of Shift+Arrow turns (a fine turn, between cards). */
export const FINE_STEP = 5;
/**
 * How far to each side the flat dial reaches, in degrees: a Ring shows the whole turn (what is behind you sits at the
 * edges), an Arc and a Wall show the part in front of you, so their cards are spread out enough to read. A card further
 * round than that waits at the edge of the dial.
 */
export const FIELD: Record<Arrangement, number> = { ring: 180, arc: 120, wall: 60 };

/** An angle wrapped to [-180, 180). */
export function wrap(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const r = (((a + 180) % 360) + 360) % 360 - 180;
  return Object.is(r, -0) ? 0 : r;
}

/** Degrees between neighbouring cards. */
export function stepOf(arr: Arrangement, n: number): number {
  if (arr === "ring") return n > 0 ? 360 / n : 360;
  return arr === "wall" ? WALL_STEP : ARC_STEP;
}

/** Where each of `n` cards stands, left to right, centred on straight ahead. */
export function anglesFor(arr: Arrangement, n: number): number[] {
  if (n <= 0) return [];
  const step = stepOf(arr, n);
  return Array.from({ length: n }, (_, i) => wrap((i - (n - 1) / 2) * step));
}

/** How far either side of a card you still face it: half the gap to its neighbour, within MIN_REACH and MAX_REACH. */
export function reachOf(arr: Arrangement, n: number): number {
  if (n <= 1) return MAX_REACH;
  return Math.max(MIN_REACH, Math.min(MAX_REACH, stepOf(arr, n) / 2));
}

/** The card you face at `yaw`, or -1 when you stand between cards (no card within its reach). Ties go to the left card. */
export function facingIndex(angles: readonly number[], yaw: number, reach: number): number {
  let best = -1, bd = Infinity;
  angles.forEach((a, i) => {
    const d = Math.abs(wrap(a - yaw));
    if (d < bd - 1e-9) { bd = d; best = i; }
  });
  return best >= 0 && bd <= reach + 1e-9 ? best : -1;
}

/** The card nearest to `yaw`, whatever its distance (-1 with no cards): where a drag settles when you let go. */
export function nearestIndex(angles: readonly number[], yaw: number): number {
  return facingIndex(angles, yaw, Infinity);
}

/**
 * The turn after pressing Left (-1) or Right (+1): to the next card that way. From between cards it goes to the first card
 * that way; on an Arc or a Wall it stops at the end, on a Ring it goes round.
 */
export function stepTurn(arr: Arrangement, angles: readonly number[], yaw: number, dir: -1 | 1): number {
  const n = angles.length;
  const at = (i: number): number => angles[i] ?? wrap(yaw);
  if (!n) return wrap(yaw);
  const facing = facingIndex(angles, yaw, reachOf(arr, n));
  if (arr === "ring") {
    if (facing >= 0) return at((facing + dir + n) % n);
    // Between cards on a ring: the first card that way, measured round the circle.
    let best = -1, bd = Infinity;
    angles.forEach((a, i) => {
      const d = dir > 0 ? (((a - yaw) % 360) + 360) % 360 : (((yaw - a) % 360) + 360) % 360;
      if (d > 1e-9 && d < bd) { bd = d; best = i; }
    });
    return at(best);
  }
  if (facing >= 0) return at(Math.max(0, Math.min(n - 1, facing + dir)));
  // Between cards on an arc or a wall (angles run left to right, all within a half turn).
  const rel = wrap(yaw);
  if (dir > 0) { const i = angles.findIndex((a) => a > rel); return at(i >= 0 ? i : n - 1); }
  for (let i = n - 1; i >= 0; i--) if (at(i) < rel) return at(i);
  return at(0);
}

/**
 * The turn after a pointer drag of `dx` pixels across a dial `width` pixels wide, from `startYaw`: you pull the world, so a
 * card under the pointer stays under it (a drag across the whole dial turns you through its whole field).
 */
export function dragTurn(startYaw: number, dx: number, width: number, field = FIELD.ring): number {
  if (!(width > 0)) return wrap(startYaw);
  return wrap(startYaw - (dx / width) * 2 * field);
}

/**
 * Where a card sits on the flat dial: across it (0 the left edge, 0.5 in front of you, 1 the right edge; a card beyond the
 * dial's field waits at its edge, `beyond`), how near it is (1 in front, 0 at your side or behind), whether it is behind you,
 * and its angle from where you face.
 */
export interface DialPlace { x: number; near: number; behind: boolean; beyond: boolean; delta: number }
export function dialPlace(angle: number, yaw: number, field = FIELD.ring): DialPlace {
  const delta = wrap(angle - yaw);
  const near = Math.max(0, Math.cos((delta * Math.PI) / 180));
  const beyond = Math.abs(delta) > field;
  const x = Math.max(0, Math.min(1, 0.5 + delta / (2 * field)));
  return { x: Math.round(x * 10000) / 10000, near: Math.round(near * 1000) / 1000, behind: Math.abs(delta) > 90, beyond, delta };
}

/** Which way a card is from where you face, in words ("in front of you", "40° to your left", "behind you"). */
export function bearingWords(delta: number): string {
  const d = Math.round(Math.abs(wrap(delta)));
  if (d <= 2) return "in front of you";
  if (d > 135) return "behind you";
  return `${d}° to your ${wrap(delta) < 0 ? "left" : "right"}`;
}

// ---------------------------------------------------------------- what the view says

/** A card's name: the app, and the tab or page it shows when there is one. */
export interface CardName { app: string; title?: string }
export const cardText = (c: CardName): string => (c.title ? `${c.app} · ${c.title}` : c.app);

/**
 * The line under the dial while you face a split pair: both halves are in front of you and turn together; the focus is on one
 * of them, and that one is what ⌘K acts on.
 */
export function sayPair(halves: readonly [CardName, CardName], focused: CardName): string {
  return `Facing ${cardText(halves[0])} and ${cardText(halves[1])}, a split pair that turns together. ${cardText(focused)} is the focused pane: ${formatShortcut("Mod+K")} and anything that acts on the focused pane act on it.`;
}

/**
 * The line under the dial. Facing a card: it is the focused pane. Between cards: nothing new is focused, and the pane that
 * still is gets named, because the shell always has one.
 */
export function sayLine(facing: CardName | null, stillFocused: CardName | null): string {
  if (facing) return `Facing ${cardText(facing)}. It is the focused pane: ${formatShortcut("Mod+K")} and anything that acts on the focused pane act on it.`;
  if (stillFocused) return `Between cards. The focus stays on ${cardText(stillFocused)} until you face another card.`;
  return "Between cards. Nothing on screen to face yet.";
}

// ---------------------------------------------------------------- who else is here

/** Someone or something else the shell knows is in this Room right now. Only what the shell already knows; nothing is asked of a network. */
export interface Presence { id: string; name: string; kind: "window" | "phone"; detail: string }

/** One window's line in Passing paper's presence record (state/paperRoomsStore.ts `PRESENCE_KEY`). */
export interface WindowLine { room: string | null }

/**
 * Who else is here: other open windows of this Mini that said they are in the same Room (Passing paper's presence record, kept
 * on this device), and your own phone's hand while it is moving in this window (Phone as a remote hand). Out of a Room, no
 * window counts as being in it with you.
 */
export function presenceOf(input: {
  roomId: string | null;
  selfId: string;
  peers: readonly { windowId: string; name: string }[];
  lines: Readonly<Record<string, WindowLine | undefined>>;
  hand?: { label: string } | null;
}): Presence[] {
  const out: Presence[] = [];
  if (input.roomId) {
    for (const p of input.peers) {
      if (p.windowId === input.selfId) continue;
      const line = input.lines[p.windowId];
      if (line && line.room === input.roomId) out.push({ id: `w:${p.windowId}`, name: p.name, kind: "window", detail: "another window of Mini in this Room" });
    }
  }
  if (input.hand) out.push({ id: "phone", name: input.hand.label || "Your phone", kind: "phone", detail: "your phone's cursor, moving in this window" });
  return out;
}

/** The presence line: who else is here, or null when the shell knows of no one. */
export function presenceWords(list: readonly Presence[]): string | null {
  if (!list.length) return null;
  const names = list.map((p) => p.name);
  const last = names.pop() ?? "";
  const joined = names.length ? `${names.join(", ")} and ${last}` : last;
  return `Also here: ${joined}.`;
}

// ---------------------------------------------------------------- a split pair stands as one card

/**
 * The cards from the panes on screen (left to right, then the dock): each pane is its own card, except a split pair, whose two
 * panes stand side by side as one card (a diptych) and turn together. `pair` is the split the shell remembers as a pair (two
 * views opened side by side, state/pair.ts), only while it is shown as that split; its halves must be neighbours here.
 */
export function cardGroups<T extends { id: string }>(panes: readonly T[], pair: { left: string; right: string } | null): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < panes.length; i++) {
    const a = panes[i] as T;
    const b = panes[i + 1];
    if (pair && b && a.id === pair.left && b.id === pair.right) { out.push([a, b]); i++; } else out.push([a]);
  }
  return out;
}

// ---------------------------------------------------------------- kept per Room, on this device

/** How the cards stood and where you faced, in one Room (or on the screen out of any Room), and when that was. */
export interface Kept { arr: Arrangement; yaw: number; at: number }
/** The place the screen's own arrangement is kept under while you are in no Room (Room ids start `rm_`). */
export const SCREEN_PLACE = "screen";
/** The most Rooms kept at once; the one stood in longest ago goes first. */
export const KEPT_LIMIT = 40;

const isArrangement = (v: unknown): v is Arrangement => typeof v === "string" && (ARRANGEMENTS as readonly string[]).includes(v);

/** What was kept, read defensively: anything that is not a place with an arrangement, a turn and a time is dropped. */
export function parseKept(v: unknown): Record<string, Kept> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, Kept> = {};
  for (const [k, e] of Object.entries(v as Record<string, unknown>).slice(0, KEPT_LIMIT * 2)) {
    if (!/^[\w-]{1,80}$/.test(k) || !e || typeof e !== "object") continue;
    const { arr, yaw, at } = e as Record<string, unknown>;
    if (!isArrangement(arr) || typeof yaw !== "number" || !Number.isFinite(yaw) || typeof at !== "number" || !Number.isFinite(at)) continue;
    out[k] = { arr, yaw: wrap(yaw), at };
  }
  return trimKept(out);
}

function trimKept(map: Record<string, Kept>, limit = KEPT_LIMIT): Record<string, Kept> {
  const keys = Object.keys(map);
  if (keys.length <= limit) return map;
  const keep = keys.sort((a, b) => (map[b]?.at ?? 0) - (map[a]?.at ?? 0)).slice(0, limit);
  return Object.fromEntries(keep.map((k) => [k, map[k] as Kept]));
}

/** `map` with `place` kept as `k` (the turn to a tenth of a degree), at most `limit` places. The same map when nothing changed. */
export function withKept(map: Record<string, Kept>, place: string, k: Kept, limit = KEPT_LIMIT): Record<string, Kept> {
  const yaw = Math.round(wrap(k.yaw) * 10) / 10;
  const was = map[place];
  if (was && was.arr === k.arr && was.yaw === yaw) return map;
  return trimKept({ ...map, [place]: { arr: k.arr, yaw, at: k.at } }, limit);
}

/** `map` without `place` (Reset). The same map when it held nothing there. */
export function withoutKept(map: Record<string, Kept>, place: string): Record<string, Kept> {
  if (!(place in map)) return map;
  const { [place]: _gone, ...rest } = map;
  return rest;
}

/**
 * Where you face as the view comes up. Coming in never moves the focus by itself: the kept turn comes back when it faces the
 * card that holds the focused pane, or stands between cards (the focus stays where it is), or when the focused pane has no
 * card; otherwise you face the focused pane's card, as with nothing kept.
 */
export function openingYaw(angles: readonly number[], reach: number, focusAt: number, kept?: number): number {
  const front = focusAt >= 0 ? angles[focusAt] : undefined;
  if (kept !== undefined && Number.isFinite(kept)) {
    const k = wrap(kept);
    const i = facingIndex(angles, k, reach);
    if (front === undefined || i === -1 || i === focusAt) return k;
  }
  return front ?? 0;
}
