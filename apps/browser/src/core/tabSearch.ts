// Tab search (everyday basics, round two): find an open tab by its title, the name the person gave it, or its address, to switch to
// it. Pure: the dialog (ui/TabSearch.tsx) passes the tabs the person may switch to (tabActions.ts `switchableTabs`) and shows the
// rows. Nothing is read from a page and nothing is kept; the words typed live only in the dialog.
import { displayHost, displayUrl } from "./url";
import type { Tab } from "./types";

/** How many rows the list shows; the rest are counted (`moreLine`), so ten thousand tabs cost one pass and fifty rows. */
export const TAB_SEARCH_LIMIT = 50;
const MAX_QUERY = 200;
const MAX_TERMS = 8;

export interface TabSearchRow { id: string; title: string; url: string; sub: string; current?: true }
export interface TabSearchResult { rows: TabSearchRow[]; more: number }
type SearchTab = Pick<Tab, "id" | "title" | "url" | "name" | "lastActive">;

/**
 * The tabs that match every word typed (any order, any letter case) in the title, the person's name for the tab or the address. A
 * title or name that starts with what was typed comes first, then one that holds it, then the rest; ties go to the tab used last.
 * With nothing typed: every tab, the one used last first.
 */
export function searchTabs(tabs: readonly SearchTab[], text: string, currentId?: string | null): TabSearchResult {
  const query = text.trim().toLowerCase().slice(0, MAX_QUERY).replace(/\s+/g, " ");
  const terms = query ? query.split(" ").slice(0, MAX_TERMS) : [];
  const rank = (v: string) => (v.startsWith(query) ? 3 : v.includes(query) ? 2 : 0);
  const hits: { tab: SearchTab; rank: number }[] = [];
  for (const t of tabs) {
    if (!terms.length) { hits.push({ tab: t, rank: 0 }); continue; }
    const title = t.title.toLowerCase(), name = t.name?.toLowerCase() ?? "", url = t.url.toLowerCase();
    if (!terms.every((term) => title.includes(term) || name.includes(term) || url.includes(term))) continue;
    hits.push({ tab: t, rank: Math.max(rank(title), name ? rank(name) : 0, 1) });
  }
  hits.sort((a, b) => b.rank - a.rank || b.tab.lastActive - a.tab.lastActive);
  const rows = hits.slice(0, TAB_SEARCH_LIMIT).map(({ tab: t }) => {
    const row: TabSearchRow = { id: t.id, title: t.name || t.title || displayUrl(t.url), url: t.url, sub: displayHost(t.url) };
    if (t.id === currentId) row.current = true;
    return row;
  });
  return { rows, more: hits.length - rows.length };
}

/** The line under a cut list. */
export const moreLine = (more: number): string =>
  more > 0 ? `${more.toLocaleString()} more ${more === 1 ? "tab matches" : "tabs match"}. Type more to narrow them down.` : "";
