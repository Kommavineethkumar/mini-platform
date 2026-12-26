// Pins as places, the spot marked on a small page, for Agent chats (design hub sidebar.html#places: a place is a tile with a
// small page and the spot marked on it; Labs `labs.gravity`). The Browser, the Editor, the Reader and Notes already tell the
// shell how far down each kept spot is (apps/notes/src/placeMarks.ts and the others); the Agent now does the same for its pinned
// chats, so Mini's Places section draws the same small page beside a pinned chat and says where the spot is.
//
// While the shell says Gravity is on, the Agent posts `gravity.spots`: for each kept place in a pinned chat that has a row in the
// sidebar and still holds the kept message, the chat's row id (its id), which place (null for the first, else the Agent's id for
// another place in the chat) and how far through the chat the kept message is, as a share in twentieths. Never a message's
// words, its id, the item count or anything else of the chat. Once, with nothing, when the lab goes off. Memory only on both
// sides; nothing is stored or published in the sidebar entry, and a press does what it did. Pure: no DOM, no host.
import {
  GRAVITY_SPOTS,
  MARK_STEPS,
  MAX_PLACE_MARKS,
  marksTeller,
  type GravityWord,
  type MarksTeller,
  type PlaceMark,
  type PostMarks,
} from "@mini/sdk/gravity";
import { moreOf, resolveChatSpot, spotOf, type ChatPlaces, type ChatSpot } from "./place";

export { GRAVITY_SPOTS, MARK_STEPS, MAX_PLACE_MARKS, marksTeller, type GravityWord, type MarksTeller, type PlaceMark, type PostMarks };

/**
 * How far through a chat whose items are `itemIds` the kept message is: its place among the items plus how far down it the person
 * was, as a share of the whole chat in twentieths. Null when the chat lost the message (its row then says the spot moved).
 */
export function shareOfSpot(itemIds: readonly string[], spot: ChatSpot): number | null {
  if (!itemIds.length || resolveChatSpot(itemIds, spot) !== "kept") return null;
  const i = itemIds.indexOf(spot.item);
  const frac = Number.isFinite(spot.frac) ? Math.max(0, Math.min(1, spot.frac)) : 0;
  const share = Math.max(0, Math.min(1, (i + frac) / itemIds.length));
  return Math.round(share * MARK_STEPS) / MARK_STEPS;
}

/** A chat as the marks need it: its id and whether it is pinned. */
export interface MarkChat { id: string; pinned?: boolean }

/**
 * The marks for every place the pinned chats keep, in `chats`' order (the sidebar's rows): a chat's first spot unless the chat lost
 * it, then each other place in it the chat has not lost. `itemsOf` gives a chat's item ids, or null while they are being read (no
 * mark yet, rather than a guess).
 */
export function chatMarks(chats: readonly MarkChat[], places: ChatPlaces, itemsOf: (id: string) => readonly string[] | null): PlaceMark[] {
  const out: PlaceMark[] = [];
  for (const c of chats) {
    if (!c.pinned) continue;
    const first = spotOf(places, c.id);
    const more = moreOf(places, c.id);
    if (!first && !more.length) continue;
    const items = itemsOf(c.id);
    if (!items) continue;
    if (first) {
      const at = shareOfSpot(items, first);
      if (at !== null && out.length < MAX_PLACE_MARKS) out.push({ row: c.id, place: null, at });
    }
    for (const m of more) {
      const at = shareOfSpot(items, m.spot);
      if (at !== null && out.length < MAX_PLACE_MARKS) out.push({ row: c.id, place: m.id, at });
    }
  }
  return out;
}
