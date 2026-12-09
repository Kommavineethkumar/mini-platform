// Standing in the Commons, the flat fallback (Labs, `labs.commons`; frontier.html#standing-room). The pure part: where each
// pane of the screen stands around you in an Arc, a Ring or a Wall, which one you face at a given turn, how a turn steps from
// card to card, where each card sits on the flat dial, and the words the view says. No signals, no DOM.
//
// Angles are degrees, 0 straight ahead, negative to your left, wrapped to [-180, 180). The pane you face is the shell's
// focused pane (state/store.ts `focusView`), the one signal ⌘K and everything that acts on "this pane" already follow.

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
 * The line under the dial. Facing a card: it is the focused pane. Between cards: nothing new is focused, and the pane that
 * still is gets named, because the shell always has one.
 */
export function sayLine(facing: CardName | null, stillFocused: CardName | null): string {
  if (facing) return `Facing ${cardText(facing)}. It is the focused pane: ⌘K and anything that acts on the focused pane act on it.`;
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
