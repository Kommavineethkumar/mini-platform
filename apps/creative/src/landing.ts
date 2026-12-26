// Landing on what waits: a session opened from a row of the list that says something waits there ("Ben mentioned you") shows
// that very card or comment first. The row says where as it is pressed, just before it opens the session, and the session asks
// once as it appears (as hop.ts does for the way it opens). Kept in this view only, and told to nobody.
//
// A link to one card does the same from another app: a task made from a card opens the session with the card's id beside it
// (`card` in the view params), also while that session is on the screen already.
import type { PinAnchor } from "./pins";

/** A card, or a comment (its pin and where that is). */
export type Landing = { card: string } | { pin: string; on: PinAnchor };

/** A press older than this did not open the session that asks. */
export const LANDING_FRESH_MS = 1500;

let waiting: { session: string; to: Landing; at: number } | null = null;

/** The row of `session` was pressed: `to` is what waits there, or nothing. */
export function landOn(session: string, to: Landing | undefined, now: number = Date.now()): void {
  waiting = to ? { session, to, at: now } : null;
}

/** What the press that opened `session` was for, once. */
export function takeLanding(session: string, now: number = Date.now()): Landing | null {
  const w = waiting;
  waiting = null;
  return w && w.session === session && now >= w.at && now - w.at <= LANDING_FRESH_MS ? w.to : null;
}

/** The lane and card to bring into sight for it: a comment on a card is at that card, one on a spot is in its lane. */
export function landingPlace(to: Landing): { card?: string; lane?: string } {
  if (!("pin" in to)) return { card: to.card };
  return "card" in to.on ? { card: to.on.card } : { lane: to.on.area };
}

/** What a card's id in a session's room can be: what it was made under, or `l:` or `b:` and a digest for one brought in from last time or from the board. */
export const CARD_ID = /^(?:[bl]:)?[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/** The card a link to a session is about, or null for a link to the session itself (and for anything that is no card's id). */
export function cardAsked(params: unknown): string | null {
  const card = typeof params === "object" && params !== null ? (params as { card?: unknown }).card : undefined;
  return typeof card === "string" && CARD_ID.test(card) ? card : null;
}
/** What the session says when the card a link was about is not on its board any more. */
export const CARD_GONE = "That card is not in this session any more. Someone may have deleted it.";
