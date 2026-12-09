// Pins as places (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"), the shell's half. The Browser
// keeps each pinned tab's place (the page it was pinned on) and, while the tab shows another page, publishes the entry with a
// `home` action labelled "Back to …" (apps/browser/src/core/place.ts). The favourites grid reads that action to show the tile
// as away from its place, with the way back one press away. Pinned tabs carry no weight, so Gravity never sinks one.
import type { SbEntry } from "./sidebarModel";

/** The action id the Browser offers on a pinned tab that is away from its place. */
export const PLACE_HOME_ACTION = "home";

export interface Away {
  /** The button's words, as the app gave them ("Back to Bulk API"). */
  back: string;
  /** The place's name ("Bulk API"). */
  place: string;
}

/** Is this favourite a pinned tab away from its place: the app offers the way back. Never for a placeholder or a private row. */
export function placeAway(e: SbEntry): Away | null {
  if (e.kind !== "tab" || !e.pinned || e.redacted || e.private) return null;
  const a = e.actions?.find((x) => x.id === PLACE_HOME_ACTION);
  if (!a || !a.label.trim()) return null;
  const back = a.label.trim();
  return { back, place: back.replace(/^Back to\s+/i, "") || back };
}
