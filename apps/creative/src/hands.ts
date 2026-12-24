// Sort together (Labs): the hands on the board. While someone drags a card, everyone else in the session sees it move:
// a small picture of the card glides across the board in that person's colour with their name on it, the place it was
// lifted from is outlined, and a card it is about to go into a stack with is ringed. When it lands, the stack it joined
// settles with a small pulse in the same colour.
//
// The idea comes from Vinny's "Apps made together" prototype, where the home feed says "Kenji is wiring the RSVP table"
// and a live room shows who is doing what as it happens. Sorting cards into groups is the most physical part of a
// Creative session, so that is where the hands show. Nothing is stored: the hold rides the presence heartbeat (the SDK's
// ephemeral `live` field, at most ten times a second) and goes the moment the drag ends.
import type { CardView } from "./model";
import { LIMITS, oneLine, STACK_NAME_MAX } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const SORT_SETTING = "labsSortTogether";
/** The lab is on only when the setting is exactly `true`. */
export function sortTogetherLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[SORT_SETTING] === true;
}

/** Where a hold sits in a person's presence `live` state. */
export const HOLD_KEY = "hold";

/**
 * A card in someone's hand: which card, the lane under their pointer and where in it (0 to 1 across and down, so the
 * picture lands in the same place on a wider or narrower screen), and the card it is about to go into a stack with.
 */
export interface Hold { card: string; lane?: string; x?: number; y?: number; onto?: string }

/** A card id: what the room keeps (LIMITS.id), with no spaces or line breaks. */
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= LIMITS.id && !/\s/.test(x);
const LANE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const unit = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;

/** A hold as someone else sent it, or null when it is not one. Anything odd is dropped, never guessed at. */
export function parseHold(x: unknown): Hold | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const r = x as Record<string, unknown>;
  if (!isId(r.card)) return null;
  const out: Hold = { card: r.card };
  if (typeof r.lane === "string" && LANE.test(r.lane)) {
    out.lane = r.lane;
    if (unit(r.x) && unit(r.y)) { out.x = r.x; out.y = r.y; }
  }
  if (isId(r.onto) && r.onto !== r.card) out.onto = r.onto;
  return out;
}

/** Two holds that would draw the same, so a pointer that has not moved sends nothing new. */
export function sameHold(a: Hold | null, b: Hold | null): boolean {
  if (a === null || b === null) return a === b;
  return a.card === b.card && a.lane === b.lane && a.onto === b.onto &&
    Math.abs((a.x ?? -1) - (b.x ?? -1)) < 0.004 && Math.abs((a.y ?? -1) - (b.y ?? -1)) < 0.004;
}

/** A point brought into 0 to 1 and rounded, so the heartbeat carries three digits, not seventeen. */
export const unitOf = (at: number, start: number, size: number): number =>
  size > 0 ? Math.round(Math.min(1, Math.max(0, (at - start) / size)) * 1000) / 1000 : 0;

/** What the presence heartbeat carries for one hold. */
export function holdLive(h: Hold): Record<string, unknown> {
  return { [HOLD_KEY]: { ...h } };
}

/** A person in the room as the presence list gives them; only what the hands need. */
export interface HandPeer { id: string; name: string; hue: number; session?: string; live?: Record<string, unknown> | null }

/** One hand on the board: who holds what. `key` tells two windows of one person apart. */
export interface Hand { key: string; id: string; name: string; hue: number; hold: Hold }

/** The most hands drawn at once: more than this is a crowd, and the board would be hard to read. */
export const HANDS_MAX = 6;

/**
 * The hands of everyone else: never mine (in any window), only on cards this board shows, at most HANDS_MAX, in a
 * steady order so they do not swap colours as they move. A card held in two places is shown in the hand that has it
 * first in that order.
 */
export function handsOf(peers: readonly HandPeer[], me: string, onBoard: (id: string) => boolean): Hand[] {
  const out: Hand[] = [];
  const held = new Set<string>();
  const sorted = [...peers].sort((a, b) => (a.session ?? a.id) < (b.session ?? b.id) ? -1 : (a.session ?? a.id) > (b.session ?? b.id) ? 1 : 0);
  for (const p of sorted) {
    if (!p.id || p.id === me) continue;
    const hold = parseHold(p.live?.[HOLD_KEY]);
    if (!hold || held.has(hold.card) || !onBoard(hold.card)) continue;
    if (hold.onto !== undefined && !onBoard(hold.onto)) delete hold.onto;
    held.add(hold.card);
    out.push({ key: p.session ?? p.id, id: p.id, name: p.name.trim() || "Someone", hue: p.hue, hold });
    if (out.length >= HANDS_MAX) break;
  }
  return out;
}

/** What a screen reader hears when someone picks a card up: once per hold, never once per move. */
export const holdingText = (name: string, card: string | null): string =>
  card ? `${name} is moving ${oneLine(card, 40)}` : `${name} is moving a card`;
/** What it hears when a card someone held lands in a stack. */
export const landedText = (name: string, onto: string | null): string =>
  onto ? `${name} stacked a card with ${oneLine(onto, 40)}` : `${name} stacked a card`;

/** The words on the picture that follows someone's hand: the card's first words, short enough for a chip. */
export const ghostText = (c: Pick<CardView, "card"> | undefined): string | null => (c ? oneLine(c.card.text, 48) : null);

/** Hands that let go since the last look while over a card: each may have just put its card into a stack. */
export function released(before: readonly Hand[], after: readonly Hand[]): Hand[] {
  const still = new Set(after.map((h) => `${h.key}\u0001${h.hold.card}`));
  return before.filter((h) => h.hold.onto !== undefined && !still.has(`${h.key}\u0001${h.hold.card}`));
}

/**
 * The stack a released card landed in, by its top card, once the board shows it there; null while it does not (yet).
 * `topOf` gives the card on top of the stack a card is in, or the card itself when it is on its own.
 */
export function landedIn(h: Hand, topOf: (id: string) => string): string | null {
  if (h.hold.onto === undefined) return null;
  const top = topOf(h.hold.onto);
  return topOf(h.hold.card) === top && h.hold.card !== top ? top : null;
}

/** How long a released hand waits for its stack to show up before it is let go: the write may come after the hand. */
export const LAND_WAIT_MS = 2500;
/** How long the settle pulse plays on the stack. */
export const SETTLE_MS = 700;

// ---------------------------------------------------------------------------------------------------------------------
// Gathering together (Find groups, FindGroups.tsx). While someone looks at a group in their Find groups tray, everyone
// else sees the same cards ringed and threaded to the card they will gather onto, in that person's colour, with a line
// that says who is about to group what. When they press Group, the cards fly onto that card on every screen.

/** Where a group someone is looking at sits in their presence `live` state. */
export const GATHER_KEY = "gather";
/** The most cards a shared group names: enough to draw the threads, small enough for the heartbeat. */
export const GATHER_CARDS_MAX = 12;

/** A group in someone's view: the card it gathers onto, the cards that join it, and the name it will have. */
export interface Gather { top: string; cards: string[]; name?: string }

/** A gather as someone else sent it, or null when it is not one. Anything odd is dropped, never guessed at. */
export function parseGather(x: unknown): Gather | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const r = x as Record<string, unknown>;
  if (!isId(r.top) || !Array.isArray(r.cards)) return null;
  const cards: string[] = [];
  for (const c of r.cards) {
    if (cards.length >= GATHER_CARDS_MAX) break;
    if (isId(c) && c !== r.top && !cards.includes(c)) cards.push(c);
  }
  if (cards.length === 0) return null;
  const out: Gather = { top: r.top, cards };
  if (typeof r.name === "string") {
    const name = oneLine(r.name, STACK_NAME_MAX);
    if (name) out.name = name;
  }
  return out;
}

/** What the heartbeat carries for the group in view: at most GATHER_CARDS_MAX cards, and the name as it reads now. */
export function gatherLive(top: string, joins: readonly string[], name: string): Gather {
  const out: Gather = { top, cards: joins.filter((c) => c !== top).slice(0, GATHER_CARDS_MAX) };
  const n = oneLine(name, STACK_NAME_MAX);
  if (n) out.name = n;
  return out;
}

/** One person's group in view, with whose it is. */
export interface PeerGather { key: string; id: string; name: string; hue: number; gather: Gather }

/**
 * The groups everyone else has in view: never mine, only cards this board shows (a group with no card left to join is
 * dropped), at most HANDS_MAX, in the same steady order as the hands.
 */
export function gathersOf(peers: readonly HandPeer[], me: string, onBoard: (id: string) => boolean): PeerGather[] {
  const out: PeerGather[] = [];
  const sorted = [...peers].sort((a, b) => (a.session ?? a.id) < (b.session ?? b.id) ? -1 : (a.session ?? a.id) > (b.session ?? b.id) ? 1 : 0);
  for (const p of sorted) {
    if (!p.id || p.id === me) continue;
    const g = parseGather(p.live?.[GATHER_KEY]);
    if (!g || !onBoard(g.top)) continue;
    const cards = g.cards.filter(onBoard);
    if (cards.length === 0) continue;
    out.push({ key: p.session ?? p.id, id: p.id, name: p.name.trim() || "Someone", hue: p.hue, gather: { ...g, cards } });
    if (out.length >= HANDS_MAX) break;
  }
  return out;
}

/** Two gathers that would draw the same. */
export function sameGather(a: Gather | null, b: Gather | null): boolean {
  if (a === null || b === null) return a === b;
  return a.top === b.top && a.name === b.name && a.cards.length === b.cards.length && a.cards.every((c, i) => c === b.cards[i]);
}

const cardsWord = (n: number) => (n === 1 ? "1 card" : `${n} cards`);
/** What a screen reader hears when someone looks at a group: once per group, not per keystroke of its name. */
export const gatheringText = (who: string, g: Gather): string =>
  g.name ? `${who} is about to group ${cardsWord(g.cards.length + 1)} as ${g.name}` : `${who} is about to group ${cardsWord(g.cards.length + 1)}`;
/** What it hears when that group lands. */
export const gatheredText = (who: string, n: number, name: string | undefined): string =>
  name ? `${who} grouped ${cardsWord(n)} as ${name}` : `${who} grouped ${cardsWord(n)}`;

/**
 * The cards of a gather that have landed in its stack, once the board shows them there: `topOf` gives the card on top of
 * the stack a card is in, or the card itself. Empty while none has (yet).
 */
export function gatheredIn(g: Gather, topOf: (id: string) => string): string[] {
  const top = topOf(g.top);
  return g.cards.filter((c) => c !== top && topOf(c) === top);
}
