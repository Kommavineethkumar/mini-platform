// The address field finds a page by the note or task that links to it (Labs, docs/design/page-links.md): people remember where they
// wrote about a page better than the page's own title. Pure: the index is already in memory (src/pageLinks.ts), so typing asks nothing.
import { identityOfRow, linkedByName, linkedIn, pageIdentity, thingsNamed, type PageIdentity, type PageLinksIndex } from "./pageLinks";
import type { Suggestion, SuggestInput } from "./suggest";
import type { Tab } from "./types";
import { displayHost, displayUrl, parseInput } from "./url";

/** Rows this adds, pages one thing may offer, and things looked at for them. */
const ROWS_MAX = 2, PAGES_EACH = 2, THINGS_MAX = 20;
/** Letters that fit on one row beside its label. A row that is already offered says where it is linked only within this. */
const ROOM = 80;

const same = (a: PageIdentity, b: PageIdentity) => a.key === b.key && (!a.query || !b.query || a.query === b.query);
/** Stricter than `same`: a title is only borrowed from the very page, never from another query of it. */
const exact = (a: PageIdentity, b: PageIdentity) => a.key === b.key && a.query === b.query;

type Known = Pick<Suggestion, "kind" | "title" | "url" | "label" | "tabId">;

/** The page as the Browser knows it, an open tab before a bookmark before a visit, else its bare address. */
function knownAs(url: string, id: PageIdentity, src: Pick<SuggestInput, "tabs" | "bookmarks" | "history">): Known {
  const is = (row: { url: string }) => { const i = identityOfRow(row); return !!i && exact(i, id); };
  const as = (page: { url: string; title: string }, kind: Known["kind"], label: string): Known => ({ kind, title: page.title || displayUrl(page.url), url: page.url, label });
  let tab: Tab | undefined;
  for (const t of src.tabs) if (is(t) && (!tab || t.lastActive > tab.lastActive)) tab = t;
  if (tab) return { ...as(tab, "tab", "Open tab"), tabId: tab.id };
  const bookmark = src.bookmarks.find(is);
  if (bookmark) return as(bookmark, "bookmark", "Bookmark");
  for (let i = src.history.length - 1; i >= 0; i--) {
    const visit = src.history[i];
    if (visit && is(visit)) return as(visit, "history", "History");
  }
  return as({ url, title: "" }, "url", "Go");
}

/**
 * `rows` for `text`, then at most two pages that things named by it link to. They come after the search, so nothing above them moves
 * and Enter does what it did. A page that is already offered keeps its row, which says where it is linked when there is room.
 * `tab` is the tab in front; `src.tabs` are the ones it may be offered.
 */
export function withLinkedPages(text: string, rows: readonly Suggestion[], index: PageLinksIndex, tab: Pick<Tab, "url"> | null, src: Pick<SuggestInput, "tabs" | "bookmarks" | "history" | "engine">): Suggestion[] {
  const by = parseInput(text, src.engine).kind === "search" ? linkedByName(index, text) : null;
  if (!by) return [...rows];
  const offered: PageIdentity[] = [];
  const out = rows.map((r) => {
    if (r.kind !== "tab" && r.kind !== "bookmark" && r.kind !== "history") return r;
    const id = pageIdentity(r.url);
    if (id) offered.push(id);
    const item = by(r);
    if (!item) return r;
    const sub = [r.sub, linkedIn(item)].filter(Boolean).join(" · ");
    return r.title.length + sub.length <= ROOM ? { ...r, sub } : r;
  });
  const here = tab && pageIdentity(tab.url);
  if (here) offered.push(here);
  const end = out.length + ROWS_MAX;
  for (const item of thingsNamed(index, text).slice(0, THINGS_MAX)) {
    for (const url of item.pages.slice(0, PAGES_EACH)) {
      if (out.length === end) return out;
      const id = pageIdentity(url);
      if (!id || offered.some((o) => same(o, id))) continue;
      offered.push(id);
      const page = knownAs(url, id, src);
      const host = page.title === displayUrl(page.url) ? "" : displayHost(page.url);
      out.push({ ...page, sub: [host, linkedIn(item)].filter(Boolean).join(" · "), score: 0 });
    }
  }
  return out;
}
