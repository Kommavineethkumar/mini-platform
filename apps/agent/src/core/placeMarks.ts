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
import { moreOf, resolveChatSpot, spotOf, type ChatPlaces, type ChatSpot } from "./place";

/** The message the shell reads (ui/shell/src/state/gravitySpotsMsg.ts `GRAVITY_SPOTS`). */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: the chat's row id, which of its places (null for the first), and how far through the chat (0 to 1). */
export interface PlaceMark { row: string; place: string | null; at: number }

/** How fine the share is: never finer than a twentieth of the chat. */
export const MARK_STEPS = 20;
/** At most this many marks in one message (the shell reads no more). */
export const MAX_PLACE_MARKS = 200;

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

/** What the shell said of Gravity: on or off, and a way to hear it change (ui/gravity.ts `gravityLab`). */
export interface GravityWord { readonly on: boolean; subscribe(fn: (on: boolean) => void): () => void }

export type PostMarks = (msg: { type: string; marks: PlaceMark[] }) => void;

export interface MarksTeller {
  /** The newest marks the Agent worked out. Told at once while the lab is on, and only when they changed. */
  set(marks: readonly PlaceMark[]): void;
  /** Stop hearing the lab. */
  stop(): void;
}

/**
 * Keep the shell told where the kept spots are while the lab is on: nothing said while it is off; when it goes on, the marks
 * known then; after that, only a change; once, with nothing, when it goes off.
 */
export function marksTeller(lab: GravityWord, post: PostMarks): MarksTeller {
  let marks: PlaceMark[] = [];
  let last: string | null = null;
  const tell = () => {
    const now = lab.on ? marks : [];
    const sig = JSON.stringify(now);
    if (last === null ? !lab.on : sig === last) return;
    last = sig;
    post({ type: GRAVITY_SPOTS, marks: now });
  };
  const off = lab.subscribe(tell);
  return {
    set(next) { marks = next.slice(0, MAX_PLACE_MARKS); tell(); },
    stop() { off(); },
  };
}
