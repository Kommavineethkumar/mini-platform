// Pins as places on the favourite tile itself (design hub sidebar.html#places: "Favourites that remember where you were", where a
// place is a tile with a small page and the spot marked on it, and "Two pins on one page are two different places"). Round
// sixty-six drew that small page only on the Places section's rows, which are folded until opened; the favourites grid, where
// pins live, still showed an icon alone. Now a pinned tab whose kept spot the Browser said it knows (state/gravitySpots.ts, in
// memory only, while Gravity is on) draws a small page in the tile's lower left corner: the spot as the accent mark, and each
// other place kept on the page as a quieter mark. At the place, the small page is also a press target, "Back to your spot",
// which shows the tab and asks the Browser for its own `place` step, as the Places row does; away from the place the small
// page only shows, since the corner pin already takes the tab back (and the Browser brings the spot back with it). Nothing is
// stored, sent or moved without that press, and with Gravity off, a spot that moved or no word from the Browser, the tile is as
// it was.
import { markOf, placeMarks, whereOnPage } from "../../state/gravitySpots";
import { morePlacesOf, PLACE_SPOT_ACTION, placeOf, type Place } from "../../state/places";
import type { SbEntry } from "../../state/sidebarModel";

/** What a favourite tile draws and says about its kept spot. */
export interface TileSpot {
  /** The page's first place, as the Places section reads it. */
  place: Place;
  /** How far down the page the spot is, 0 to 1. */
  at: number;
  /** How far down each other place kept on the page is, where the Browser said. */
  others: number[];
  /** The words added to the tile's name ("your spot is halfway down, 1 more place on this page"). */
  said: string;
  /** The tooltip's line ("Your spot is halfway down. 1 more place is kept on this page."). */
  line: string;
  /** The small page's own button name, when a press on it goes back to the spot; null when it only shows. */
  back: string | null;
}

const morePlaces = (n: number) => (n === 1 ? "1 more place" : `${n} more places`);

/**
 * The kept spot of a favourite, when the Browser said where it is: only a pinned Browser tab that is a place with a spot that
 * has not moved (`markOf`), never a private or placeholder row. Call it only while Gravity is on.
 */
export function tileSpotOf(e: SbEntry, marks: ReadonlyMap<string, number> = placeMarks.value): TileSpot | null {
  if (e.kind !== "tab" || !e.pinned) return null;
  const place = placeOf(e);
  if (!place) return null;
  const at = markOf(place, marks);
  if (at === null) return null;
  const more = morePlacesOf(e).filter((m) => m.spot);
  const others = more.flatMap((m) => {
    const o = markOf(m, marks);
    return o === null ? [] : [o];
  });
  const where = whereOnPage(at);
  const said = more.length ? `your spot is ${where}, ${morePlaces(more.length)} on this page` : `your spot is ${where}`;
  const line = more.length
    ? `Your spot is ${where}. ${morePlaces(more.length)} ${more.length === 1 ? "is" : "are"} kept on this page.`
    : `Your spot is ${where}.`;
  // At the place with a kept spot, the Browser offers "Back to where you were"; away, the corner pin is the way back.
  const back = !place.away && place.spot && place.open === PLACE_SPOT_ACTION ? `Back to your spot in ${place.name}, ${where}` : null;
  return { place, at, others, said, line, back };
}

/** The small page with the spot marked, and the page's other places marked more quietly. Only shows. */
export function TilePage({ at, others }: { at: number; others: readonly number[] }) {
  return (
    <span class="sb-place-page" aria-hidden="true" data-at={at}>
      {others.map((o, i) => <i key={`o${i}`} class="sb-place-mark sb-place-other" data-at={o} style={{ "--spot": `${o}` }} />)}
      <i class="sb-place-mark" style={{ "--spot": `${at}` }} />
    </span>
  );
}
