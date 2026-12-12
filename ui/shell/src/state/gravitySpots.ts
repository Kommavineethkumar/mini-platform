// Gravity, with Pins as places (lab `labs.gravity`; design hub sidebar.html#places: a place is a tile with a small page and the
// spot marked on it). The Browser keeps each spot on this device and publishes nothing of it in the sidebar entry; while the lab
// is on it tells the shell, in memory only, roughly how far down its page each kept spot is (`gravity.spots`,
// state/gravitySpotsMsg.ts). The Places section draws that as a small page with a mark (frame/sidebar/Places.tsx). It only shows:
// nothing is stored, sent on or acted on, and turning the lab off forgets it all (frame/gravityBrowser.ts).
import { signal } from "@preact/signals";
import type { Place } from "./places";
import { markKey, type PlaceMark } from "./gravitySpotsMsg";

/** The app whose spots the shell reads (its manifest id). */
export const SPOTS_APP = "dev.mini.browser";

/** How far down its page each kept spot is, by `markKey`. Memory only; the Browser's newest word replaces the last. */
export const placeMarks = signal<ReadonlyMap<string, number>>(new Map());

/** The Browser said where its kept spots are. */
export function setPlaceMarks(marks: readonly PlaceMark[]): void {
  const next = new Map<string, number>();
  for (const m of marks) next.set(markKey(m.row, m.place), m.at);
  const cur = placeMarks.peek();
  if (next.size === cur.size && [...next].every(([k, v]) => cur.get(k) === v)) return;
  placeMarks.value = next;
}

/** Forget every mark (the lab went off, or a test starts over). */
export function clearPlaceMarks(): void {
  if (placeMarks.peek().size) placeMarks.value = new Map();
}

/**
 * How far down its page a place's spot is, 0 to 1, or null when the shell does not know: only for a Browser tab's place with a
 * kept spot that has not moved, and only what the Browser said for that very place.
 */
export function markOf(p: Pick<Place, "entry" | "more" | "spot" | "moved" | "away">, marks: ReadonlyMap<string, number> = placeMarks.value): number | null {
  const e = p.entry;
  if (e.appId !== SPOTS_APP || e.kind !== "tab" || e.private || e.redacted || p.moved) return null;
  // The first place keeps a spot when the tab offers "Back to where you were", or while it is away from its page (the spot stays).
  if (!p.more && !p.spot && !p.away) return null;
  return marks.get(markKey(e.id, p.more)) ?? null;
}

/** Where on the page, in words, as the Browser names another place on a page (apps/browser/src/core/place.ts `whereOnPage`). */
export function whereOnPage(at: number): string {
  if (at < 0.1) return "near the top";
  if (at < 0.35) return "a third of the way down";
  if (at < 0.6) return "halfway down";
  if (at < 0.8) return "further down";
  return "near the end";
}
