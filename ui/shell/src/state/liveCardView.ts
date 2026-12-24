// What the hover card and the card's own window both need to draw a live card (Labs, `labs.sitecards`). Pure.
import { wgAgo } from "@mini/kit";
import type { LiveCard } from "./siteCard";

/** `next` with the drawn parts of `was` where they are the same, so an unchanged part is not drawn again. */
export function sameLook(was: LiveCard | null, next: LiveCard | null): LiveCard | null {
  if (!was?.data || !next?.data || !was.copies || !next.copies) return next;
  const old = was.copies;
  return { ...next, copies: next.copies.map((c, i) => (old[i] && JSON.stringify(old[i]) === JSON.stringify(c) ? old[i] : c)) };
}


/** "Just now", "14 min ago, tab is asleep", or why there is nothing to show. */
export function liveCardLine(c: LiveCard, now: number): string {
  if (!c.data) return c.note;
  return [wgAgo(c.at, now), c.note].filter(Boolean).join(", ");
}
