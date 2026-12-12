// Pins as places, the spot marked on a small page (design hub sidebar.html#places: a place is a tile with a small page and the
// spot marked on it; Labs `labs.gravity`). The spot stays on this device and nothing of it is in the published sidebar entry
// (core/place.ts). While the lab is on, the Browser tells the shell, in memory only, roughly how far down its page each kept
// spot is, so Mini's Places section can draw it (ui/shell/src/state/gravitySpots.ts). Only a share of the page in twentieths:
// never the page's words, the offsets or the page's height. Pure; placeMarks.ts posts it.
import { hasSpot, isMoved, morePlaces, type Spot } from "./place";
import type { Tab } from "./types";

/** The message the shell reads (the same name as `GRAVITY_SPOTS` in ui/shell/src/state/gravitySpotsMsg.ts). */
export const GRAVITY_SPOTS = "gravity.spots";

/** One kept spot: the tab's row id, which of its page's places (null for the first), and how far down the page (0 to 1). */
export interface PlaceMark { row: string; place: string | null; at: number }

/** How fine the share is: never finer than a twentieth of the page. */
export const MARK_STEPS = 20;
/** At most this many marks in one message (the shell reads no more). */
export const MAX_PLACE_MARKS = 200;

/** How far down its page a spot is, in twentieths; null for a spot that never knew the page's height. */
export function shareOf(spot: Spot): number | null {
  if (typeof spot.h !== "number" || !Number.isFinite(spot.h) || spot.h <= 0 || !Number.isFinite(spot.y)) return null;
  const f = Math.min(1, Math.max(0, spot.y / spot.h));
  return Math.round(f * MARK_STEPS) / MARK_STEPS;
}

/**
 * The marks for every place the tabs keep: a pinned tab's first spot unless its page lost it, then each other place on the page
 * the page has not lost, in their order. Never a private or agent tab (`hasSpot` and `morePlaces` keep only places that can be).
 */
export function placeMarks(tabs: readonly Tab[]): PlaceMark[] {
  const out: PlaceMark[] = [];
  for (const t of tabs) {
    if (out.length >= MAX_PLACE_MARKS) break;
    const first = hasSpot(t) && !isMoved(t) && t.home?.spot ? shareOf(t.home.spot) : null;
    if (first !== null) out.push({ row: t.id, place: null, at: first });
    for (const p of morePlaces(t)) {
      const at = p.moved ? null : shareOf(p.spot);
      if (at !== null && out.length < MAX_PLACE_MARKS) out.push({ row: t.id, place: p.id, at });
    }
  }
  return out;
}
