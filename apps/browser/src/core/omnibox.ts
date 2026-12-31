// What pressing Return in the address field does. One definition for the Browser's own field (ui/Omnibox.tsx) and for the field the
// shell draws in the top band (toolbar.commit), so both go where the person means. Paste and go (`pasteAndGo`) sends clipboard text down the same parser.
import { TAB_SEARCH_PREFIX } from "@mini/types/toolbar";
import { displayHost, displayUrl, hostOf, isWebUrl, parseInput, readableUrl, searchUrl } from "./url";
import { historyUrlKey } from "./history";
import { siteRows, type SiteSearch } from "./siteSearch";
import { withLinkedPages } from "./pageLinksSuggest";
import type { PageLinksIndex } from "./pageLinks";
import { completion, suggest, type Suggestion, type SuggestInput } from "./suggest";
import { linkFor, linkSuggestions, type TeamLinkRow } from "./teamLinks";
import type { Group, SearchChoice, Tab } from "./types";

function canSuggestTab(t: Tab, tab: Tab | null): boolean {
  return !t.agent && !t.peek && !t.snoozedUntil && t.private === !!tab?.private && t.profile === tab?.profile;
}

/** Tab rows can outlive a navigation, a close, or a change of profile while the palette is open. */
export function isCurrentTabPick(row: Pick<Suggestion, "url" | "tabId">, tab: Tab | null, list: readonly Tab[]): boolean {
  return list.some(t => t.id === row.tabId && t.url === row.url && canSuggestTab(t, tab));
}

/** Both address fields pass the visits for this profile. On focus, show a few recent destinations without searching the current URL. */
export function addressSuggestions(text: string, tab: Tab | null, source: Pick<SuggestInput, "tabs" | "history" | "bookmarks" | "engine" | "team" | "jobs"> & { /** The tabs' groups: "@tabs" finds a tab by its group's name too, and says it. */ groups?: readonly Group[]; /** Sites that can be searched from here: their rows come last, so nothing above them moves. */ sites?: readonly SiteSearch[]; /** The team's short names, looked at only for "go/…". */ links?: readonly TeamLinkRow[]; /** Labs, What links to this page: what the person's things link to. Never looked at for a private tab or the Agent's. */ linked?: PageLinksIndex | null }): Suggestion[] {
  const tabs = source.tabs.filter(t => canSuggestTab(t, tab));
  if (TAB_SEARCH_PREFIX.test(text)) {
    if (tab?.agent) return [];
    const query = text.replace(TAB_SEARCH_PREFIX, "").trim().toLowerCase();
    const terms = query.split(/\s+/);
    // Rank whole labels or page titles first. Keep duplicate tabs and format only visible rows.
    const textRank = (value: string) => value === query && query ? 3 : value.startsWith(query) ? 2 : value.includes(query) ? 1 : 0;
    const groups = new Map(source.groups?.map(g => [g.id, { name: g.name.trim(), low: g.name.trim().toLowerCase() }]));
    const groupOf = (t: Tab) => t.group ? groups.get(t.group) : undefined;
    const hits: { tab: Tab; rank: number }[] = [];
    for (const t of tabs) {
      if (t.id === tab?.id) continue;
      const title = t.title.toLowerCase(), name = t.name?.toLowerCase();
      let rank = Math.max(textRank(title), name ? textRank(name) : 0);
      if (!rank) {
        const url = t.url.toLowerCase(), group = groupOf(t)?.low;
        if (!terms.every(term => title.includes(term) || name?.includes(term) || url.includes(term) || group?.includes(term))) continue;
        if (url.includes(query)) rank = 1;
      }
      const i = hits.findIndex(hit => rank > hit.rank || (rank === hit.rank && t.lastActive > hit.tab.lastActive));
      if (i >= 0) hits.splice(i, 0, { tab: t, rank });
      else if (hits.length < 8) hits.push({ tab: t, rank });
      if (hits.length > 8) hits.pop();
    }
    return hits.map(({ tab: t }) => ({
      kind: "tab", tabId: t.id, title: t.name || t.title || displayUrl(t.url), url: t.url, sub: [groupOf(t)?.name, displayHost(t.url)].filter(Boolean).join(" · "), label: "Switch to tab", score: 0,
    }));
  }
  // An empty new tab is no destination: without this, typing in one lists the very tab the person is typing in ("mini://newtab").
  if (text.trim()) {
    const open = tabs.filter(t => t.url && t.url !== "mini://newtab");
    const found = suggest(text, { ...source, team: tab?.private || tab?.agent ? undefined : source.team, jobs: source.jobs && !tab?.private && !tab?.agent, tabs: open, currentTab: tab?.id });
    // "go/…" asks for one of the team's names, so those lead. A tab an agent works in has none.
    const links = tab?.agent || !source.links ? [] : linkSuggestions(text, source.links);
    const search = found.filter((r) => r.kind === "search");
    // The row that Enter takes leads, since that one is highlighted.
    if (links.length) return links[0]?.link ? [...links, ...search] : [...search, ...links];
    const rows = source.linked && !tab?.private && !tab?.agent ? withLinkedPages(text, found, source.linked, tab, { ...source, tabs: open }) : found;
    return source.sites?.length ? [...rows, ...siteRows(text, source.sites, completion(text, rows[0]) !== null)] : rows;
  }
  if (tab?.agent) return [];

  const limit = 6;
  const seen = new Set(tab ? [historyUrlKey(tab.url)] : []);
  // Keep only the displayed URLs and the current page, even when every visit is to the same site.
  const shown = new Set(tab ? [tab.url] : []);
  const rows: Suggestion[] = [];
  const add = (page: { title: string; url: string }, kind: "tab" | "history" | "bookmark", label: string, tabId?: string) => {
    if (shown.has(page.url) || !isWebUrl(page.url)) return;
    const key = historyUrlKey(page.url);
    if (seen.has(key)) return;
    seen.add(key);
    shown.add(page.url);
    const host = hostOf(page.url);
    const title = !page.title || page.title === host ? key : page.title;
    rows.push({ kind, url: page.url, title, label, sub: title === key ? undefined : key, score: 0, tabId });
  };
  // Reserve space for history and a bookmark, then fill any gaps with the remaining tabs and visits.
  tabs.sort((a, b) => b.lastActive - a.lastActive);
  let next = 0, visit = source.history.length;
  const addTabs = (limit: number) => {
    while (next < tabs.length && rows.length < limit) {
      const t = tabs[next++];
      if (t && t.id !== tab?.id) add(t, "tab", "Open tab", t.id);
    }
  };
  const addVisits = (limit: number) => {
    while (visit > 0 && rows.length < limit) {
      const h = source.history[--visit];
      if (h?.by === "you") add(h, "history", "History");
    }
  };
  if (tab?.private) { addTabs(limit); return rows; }
  addTabs(2);
  addVisits(limit - 1);
  for (let i = source.bookmarks.length - 1; i >= 0 && rows.length < limit; i--) {
    const b = source.bookmarks[i];
    if (b) add(b, "bookmark", "Bookmark");
  }
  addTabs(limit);
  addVisits(limit);
  return rows;
}

const withoutWww = (url: string) => url.replace(/^(https?:\/\/)www\./i, "$1").replace(/\/$/, "");
/**
 * The page behind a typed address that was typed without "www.", as the list and ⇥ write it: some sites only answer with it, so
 * the address it was visited at is the one to open. An address typed with its https:// or "www." is opened as it is.
 */
function knownWithWww(text: string, url: string, rows: readonly Suggestion[]): Suggestion | undefined {
  if (/^\s*(?:https?:|www\.)/i.test(text)) return undefined;
  const page = rows.find((r) => (r.kind === "history" || r.kind === "bookmark" || r.kind === "tab") && r.url !== url && withoutWww(r.url) === withoutWww(url));
  // Return opens the address in this tab, also when another tab shows it.
  return page && { ...page, kind: "url", tabId: undefined };
}

/**
 * Without moving the highlight, the typed text wins: a URL goes there, words search, unless the top hit starts with them; a question
 * asks Mini when the list leads with "Ask Mini: …" (BRW-02). After moving the highlight, the highlighted row wins.
 */
export function enterPick(text: string, rows: readonly Suggestion[], sel: number, moved: boolean, engine: SearchChoice): Suggestion | undefined {
  if (moved) return rows[sel];
  if (TAB_SEARCH_PREFIX.test(text)) return rows[0];
  const link = rows.find((r) => r.link);
  if (link) return link;
  const q = text.trim().toLowerCase();
  const top = rows.find((r) => r.top);
  const strong = !!top && top.kind !== "search" && (top.title.toLowerCase().startsWith(q) || readableUrl(top.url).toLowerCase().startsWith(q));
  const typed = parseInput(text, engine);
  if (typed.kind === "url") return rows.find((r) => r.kind === "url") ?? knownWithWww(text, typed.url, rows);
  if (strong) return top;
  return rows[0]?.kind === "ask" ? rows[0] : rows.find((r) => r.kind === "search");
}

export type Commit =
  | { kind: "ask"; query: string }
  /** Mini does it in the background and brings the answer back (core/jobs.ts). */
  | { kind: "job"; query: string }
  | { kind: "switch"; tabId: string }
  | { kind: "open"; url: string; beside: boolean; /** The person forced a search (Shift+Enter): never open it as a change. */ forced?: true };

/**
 * Where a pick leads: ⌘↵ or the "Ask Mini" row asks the agent, ⇧⌘↵ or the "Let Mini do it" row makes it a job in
 * the background (the command bar's "Answer here" key), a tab row switches, anything else opens (⌥↵ beside). ⇧↵ searches the
 * text itself with the engine, even when it looks like an address, and ignores the highlighted row. Null when there is nothing to do.
 */
export function resolveCommit(text: string, row: Suggestion | undefined, mods: { alt?: boolean; meta?: boolean; shift?: boolean }, engine: SearchChoice, currentTabId?: string | null): Commit | null {
  const raw = text.trim();
  if (TAB_SEARCH_PREFIX.test(raw)) return row?.kind === "tab" && row.tabId && row.tabId !== currentTabId ? { kind: "switch", tabId: row.tabId } : null;
  if (((mods.meta && mods.shift) || (row?.kind === "job" && !mods.meta)) && raw) return { kind: "job", query: raw };
  if ((mods.meta || row?.kind === "ask") && raw) return { kind: "ask", query: raw };
  if (row?.kind === "ask" || row?.kind === "job") return null;
  if (mods.shift && raw) return { kind: "open", url: searchUrl(raw, engine), beside: !!mods.alt, forced: true };
  if (row?.kind === "tab" && row.tabId && row.tabId !== currentTabId) return { kind: "switch", tabId: row.tabId };
  const target = row?.url ?? (() => { const p = parseInput(raw, engine); return p.kind === "empty" ? "" : p.url; })();
  if (!target) return null;
  return { kind: "open", url: target, beside: !!mods.alt };
}

/** Most characters Paste and go takes (an extra rule: typing has none). A copy of a whole page is not an address or a question, and it would only become a navigation that is megabytes long. Real addresses are far below this. */
export const PASTE_MAX = 32768;
export type Pasted = { kind: "go"; url: string } | { kind: "empty" } | { kind: "long" };
/** Paste and go: the clipboard text read as if it were typed and sent with Return: trimmed, one of the team's "go/name"s, then `parseInput`, nothing more (a line break inside the text makes it a search, as when typed). Never a tab search, an Ask Mini query or a suggestion pick. */
export function pasteAndGo(clip: string, engine: SearchChoice, links: readonly TeamLinkRow[] = []): Pasted {
  if (clip.length > PASTE_MAX) return { kind: "long" };
  const text = clip.trim();
  if (!text) return { kind: "empty" };
  const link = linkFor(text, links);
  if (link) return { kind: "go", url: link.url };
  const p = parseInput(text, engine);
  return p.kind === "empty" ? { kind: "empty" } : { kind: "go", url: p.url };
}
