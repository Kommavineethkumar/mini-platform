// A title for a tab that opens behind the one in front. Its page is not loaded until it is shown (tabManager.ts, "restorable"), so
// nothing on the network names it yet; often this computer already does: the page was visited before, or it is a bookmark.
// The page's own title replaces this one once it loads.
import { findBookmark } from "./bookmarks";
import type { BookmarksState, HistoryEntry } from "./types";
import { displayUrl, hostOf, isWebUrl } from "./url";

/**
 * The title this computer knows for an address: the newest visit to exactly that address in the same profile (another profile may see
 * another page there), else the bookmark's. Never from the agent's visits, a bookmark saved from a private tab, or a title that only
 * repeats the address. "" when nothing is known.
 */
export function knownTitle(url: string, from: { history: readonly HistoryEntry[]; bookmarks: BookmarksState; profile?: string }): string {
  if (!isWebUrl(url)) return "";
  const says = (title: string) => { const t = title.trim(); return t && t !== url && t !== hostOf(url) && t !== displayUrl(url) ? t : ""; };
  for (let i = from.history.length - 1; i >= 0; i--) {
    const h = from.history[i];
    if (!h || h.url !== url || h.by !== "you" || h.profile !== from.profile) continue;
    const title = says(h.title);
    if (title) return title;
  }
  const saved = findBookmark(from.bookmarks, url);
  return saved && !saved.private ? says(saved.title) : "";
}
