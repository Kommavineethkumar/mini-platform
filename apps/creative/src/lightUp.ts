// Light up (Labs): cards glow with the votes they gather, the way a scoreboard lights its bulbs.
//
// Taken from a retro board concept where a card shines brighter as it is voted up (Cole Erikson on Dribbble) and from
// whiteboard notes that carry little stickers of the people who liked them (Damian Skotzke on Dribbble). In Mini the
// light is the session's own kind colour, so it follows the theme; it is never the only sign (the count stays in words);
// and a vote that lands flicks the card once, like a bulb coming on. People who voted sit on the card's top edge as
// small faces in their presence colour. "Dim cards without votes" in the session's More menu turns the house lights
// down on this screen only, so the lit cards are all that stand out while the room decides.
//
// Off by default: Creative's own `labsLightUp` setting, also in Settings › Labs.
import { peerHue, peerInitials, type CollabPeerLike } from "@mini/kit";

/** The app setting that turns Light up on. */
export const LIGHT_UP_SETTING = "labsLightUp";

/** Whether Creative's settings turn Light up on: only an explicit `true` does. */
export const lightUpLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[LIGHT_UP_SETTING] === true;

/** How many steps of light a card has: 0 is dark, 4 is the brightest on the board. */
export type Heat = 0 | 1 | 2 | 3 | 4;

/**
 * A card's light, against the most votes any card on the board has: none without votes, then one to four steps, so the
 * card with the most votes is always fully lit and a board where everything has one vote is lit evenly.
 */
export function heatOf(votes: number, most: number): Heat {
  if (!(votes > 0) || !(most > 0)) return 0;
  return Math.min(4, Math.max(1, Math.ceil((4 * votes) / most))) as Heat;
}

/** The most votes any one card on the board has. */
export function mostVotes(lanes: readonly { cards: readonly { votes: number }[] }[]): number {
  let most = 0;
  for (const l of lanes) for (const c of l.cards) if (c.votes > most) most = c.votes;
  return most;
}

/** At most this many faces on a card's edge; the rest are "+N". */
export const STICKERS_MAX = 3;

export interface Sticker { name: string; initials: string; hue: number; tilt: number }

/** A small stable number for a string (FNV-1a), so a name keeps its colour and its tilt across renders and devices. */
export function hashOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The hue of each person here, by name, so a face on a card matches the same person in the header. */
export function huesByName(peers: readonly Pick<CollabPeerLike, "name" | "hue">[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of peers) { const n = p.name.trim(); if (n && !out.has(n)) out.set(n, peerHue(p.hue)); }
  return out;
}

/**
 * The faces on a card: the first voters (up to `max`), each in the colour they have here, or a steady colour of their
 * own if they are not here now, and tipped a few degrees one way or the other like a sticker pressed on by hand. The
 * tilt comes from the card and the name together, so two cards with the same voters do not look stamped.
 */
export function stickersOf(card: string, voters: readonly string[], hues: ReadonlyMap<string, number>, max = STICKERS_MAX): { shown: Sticker[]; more: number } {
  const names = voters.map((v) => v.trim()).filter(Boolean);
  const n = Math.max(0, Math.floor(max));
  const shown = names.slice(0, n).map((name): Sticker => {
    const h = hashOf(`${card}:${name}`);
    return { name, initials: peerInitials(name), hue: hues.get(name) ?? peerHue(hashOf(name)), tilt: (h % 17) - 8 };
  });
  return { shown, more: Math.max(0, names.length - shown.length) };
}

/** What the More menu row says, and what the screen says when it is pressed. */
export const DIM_LABEL = "Dim cards without votes";
export const DIM_ON_SAID = "Cards without votes are dimmed.";
export const DIM_OFF_SAID = "All cards are shown at full strength.";
