// What the Browser tells Recipes about, for a routine that waits for it (docs/design/cross-app-flow.md, "Apps to Recipes"): a page
// newly bookmarked, by its address and name. A bookmark made in a private tab is never told, nor is an edit of one.
import { tellRoutinesFromView } from "@mini/sdk/routineEvents";
import { mini } from "./mini";

export const BOOKMARKED = "browser.bookmarked";

/** What to send for a bookmark just saved from its sheet, or null when there is nothing to tell. */
export function bookmarkedEvent(ask: { url: string; private?: boolean; edit?: unknown }, title: string): { url: string; title: string } | null {
  return ask.edit || ask.private ? null : { url: ask.url, title };
}

/** After the person saved a bookmark. Never waited for, and never the bookmark's failure. */
export function tellBookmarked(ask: { url: string; private?: boolean; edit?: unknown }, title: string): void {
  const payload = bookmarkedEvent(ask, title);
  if (payload) void tellRoutinesFromView(mini, BOOKMARKED, payload);
}
