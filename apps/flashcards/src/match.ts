// Match: the fronts and backs of a few cards lie mixed on a board, and each front is paired with its back against the clock. Pure;
// MatchView.tsx draws it. It is a game and no review: no card comes back sooner or later for it.
//
// Two backs on a board are never both right for one front, unless they say the same. Then either will do, and what is left over
// still pairs up: whatever is pressed, a board can always be finished.
import type { Card, Pair } from "./decks";
import { shuffled } from "./session";
import { judge } from "./typed";

export const PAIRS = 6;
export const PAIRS_MIN = 2;
/** What a wrong pair adds to the time. */
export const WRONG_MS = 2000;
/** A longer side does not fit on a tile. */
const TILE_MAX = 120, TILE_LINES = 4;
/** So many cards are looked at for one board. */
const LOOK_AT = 600;

const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const fitsTile = (s: string) => s.length <= TILE_MAX && s.split("\n").length <= TILE_LINES;
/** "cafe" and "café", or "car" and "car / automobile": the same answer to a person. */
const alike = (a: string, b: string) => judge(a, { front: "", back: b }).verdict === "right" || judge(b, { front: "", back: a }).verdict === "right";

export type Row = Pick<Card, "id"> & Pair;
export interface Tile { id: string; side: "front" | "back"; text: string; /** The card it is from. */ card: string }
export interface Board { cards: Row[]; tiles: Tile[] }

/** The cards for a board, taken from the front of the list. `size` at most, and none when fewer than two pairs can be told apart. */
export function pairsFor(cards: readonly Row[], size = PAIRS): Row[] {
  const backs = new Map<string, Set<string>>();
  for (const c of cards) backs.set(plain(c.front), (backs.get(plain(c.front)) ?? new Set()).add(plain(c.back)));
  const right = (front: string, back: string) => !!backs.get(plain(front))?.has(plain(back));
  const out: Row[] = [], some = cards.filter((c) => fitsTile(c.front) && fitsTile(c.back)).slice(0, LOOK_AT);
  // Different answers first. Only a deck that has too few of them (der, die, das) gets the same one twice.
  for (const twice of [false, true]) for (const c of some) {
    if (out.length >= size) break;
    const goes = out.every((p) => {
      const same = plain(p.back) === plain(c.back);
      if (p.id === c.id || plain(p.front) === plain(c.front) || (same && !twice)) return false;
      // The same word on a front and on another card's back is a pair to the eye.
      if (plain(p.front) === plain(c.back) || plain(p.back) === plain(c.front)) return false;
      return same || !(right(p.front, c.back) || right(c.front, p.back) || alike(p.back, c.back));
    });
    if (goes) out.push(c);
  }
  return new Set(out.map((c) => plain(c.back))).size >= PAIRS_MIN ? out : [];
}

/** Why there is no board, in words. */
export function noMatch(cards: readonly Row[]): string {
  if (cards.length < PAIRS_MIN) return "Match needs two cards or more.";
  return cards.filter((c) => fitsTile(c.front) && fitsTile(c.back)).length < PAIRS_MIN ? "Match needs shorter cards: these do not fit on a tile." : "Match needs two cards with different fronts and backs.";
}

/** A board of cards that were not on the ones before (`seen`), as far as the deck has them. */
export function deal(cards: readonly Row[], seen: ReadonlySet<string> = new Set(), random: () => number = Math.random): Board {
  const mixed = shuffled(cards, random), picked = pairsFor([...mixed.filter((c) => !seen.has(c.id)), ...mixed.filter((c) => seen.has(c.id))]);
  const tiles = picked.flatMap((c): Tile[] => [{ id: `${c.id}/front`, side: "front", text: c.front, card: c.id }, { id: `${c.id}/back`, side: "back", text: c.back, card: c.id }]);
  return { cards: picked, tiles: shuffled(tiles, random) };
}

/** `gone`: the tiles that were paired. `off`: the two of the last press, when they were no pair. `mixed`: the cards of all wrong pairs. */
export interface Play { board: Board; gone: ReadonlySet<string>; pick: string | null; off: readonly [string, string] | null; wrong: number; mixed: readonly string[]; last?: { right: boolean; front: string; back: string } }
export const start = (board: Board): Play => ({ board, gone: new Set(), pick: null, off: null, wrong: 0, mixed: [] });
export const pairsLeft = (p: Play): number => (p.board.tiles.length - p.gone.size) / 2;
export const finished = (p: Play): boolean => p.board.tiles.length > 0 && p.gone.size === p.board.tiles.length;

/** One press. Another tile of the same side takes the place of the picked one, and costs nothing. */
export function press(p: Play, id: string): Play {
  const tile = p.board.tiles.find((t) => t.id === id), had = p.board.tiles.find((t) => t.id === p.pick);
  if (!tile || p.gone.has(id)) return p;
  if (!had || had.side === tile.side) return { ...p, off: null, pick: had?.id === id ? null : id };
  const [front, back] = tile.side === "front" ? [tile, had] : [had, tile];
  const right = p.board.cards.some((c) => plain(c.front) === plain(front.text) && plain(c.back) === plain(back.text)), last = { right, front: front.text, back: back.text };
  if (right) return { ...p, off: null, pick: null, last, gone: new Set([...p.gone, front.id, back.id]) };
  return { ...p, pick: null, last, off: [had.id, id], wrong: p.wrong + 1, mixed: [...new Set([...p.mixed, front.card, back.card])] };
}

/** "12.4 seconds", and "1:05.3" from a minute on. */
export function timeWords(ms: number, short = false): string {
  const tenths = Math.max(0, Math.round(ms / 100)), s = (tenths % 600) / 10;
  if (tenths >= 600) return `${Math.floor(tenths / 600)}:${s.toFixed(1).padStart(4, "0")}`;
  return `${s.toFixed(1)}${short ? " s" : s === 1 ? " second" : " seconds"}`;
}
/** The clock on the board: whole seconds, so that it is not what the eye goes to. */
export const clockWords = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
