// "Switch to a tab" and "Search bookmarks and history" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5
// "Launcher screens"). Data only: Mini draws it. Pure: the worker reads the stored keys; private tabs are never in them.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { historySearchText } from "./core/history";
import { identityOf, profileField } from "./core/identity";
import type { WaitingPage } from "./core/kept";
import type { Bookmark, HistoryEntry, Tab, TabsState } from "./core/types";
import { hostOf, isWebUrl, urlKey } from "./core/url";

/** Rows on a screen. With the address limit below, a screen of them stays under Mini's limit. */
export const LAUNCHER_TABS = 100;
export const LAUNCHER_PAGES = 25;
/** Pages waiting on Read later: a few, above the bookmarks. */
export const LAUNCHER_LATER = 5;
/** A longer address (one that carries its page's data) is not listed among pages, and not copied from a tab's row. */
const URL_MAX = 1_500;

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: unknown, max: number): string => (typeof s === "string" ? s : "").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
const nameOf = (title: unknown, url: string): string => oneLine(title, 200) || oneLine(hostOf(url) || url, 200) || "Untitled";
const usable = (url: unknown): url is string => typeof url === "string" && url.length <= URL_MAX && isWebUrl(url);
const linkActions = (url: string): LauncherAction[] => [
  { do: "copy", title: "Copy link", icon: "link", key: "Mod+Shift+C", text: url },
  { do: "insert", title: "Type the link where I was", icon: "edit", text: url },
];

/** Open tabs, the one used last first. Snoozed tabs come back on their own, so they are left out. */
export function tabsScreen(state: Pick<TabsState, "tabs" | "activeId" | "groups"> | undefined, now = Date.now()): LauncherAnswer {
  const groups = new Map((state?.groups ?? []).map((g) => [g.id, g.name]));
  const tabs = (state?.tabs ?? []).filter((t) => t && !t.private && !(t.snoozedUntil && t.snoozedUntil > now));
  tabs.sort((a, b) => Number(b.id === state?.activeId) - Number(a.id === state?.activeId) || (b.lastActive || 0) - (a.lastActive || 0));
  const item = (t: Tab): LauncherItem => {
    const host = oneLine(hostOf(t.url), 200), group = oneLine(t.group ? groups.get(t.group) : "", 40);
    return {
      id: t.id, title: nameOf(t.name || t.title, t.url), ...(host ? { subtitle: host } : {}), icon: t.agent ? "agent" : t.pinned ? "pin" : "globe",
      tags: [...(t.id === state?.activeId ? [{ text: "In front", tone: "ok" as const }] : []), ...(group ? [{ text: group }] : [])],
      actions: [{ do: "open", title: "Go to tab", icon: "globe", view: "main", params: { tabId: t.id } }, ...(usable(t.url) ? linkActions(t.url) : [])],
    };
  };
  return { screen: "list", placeholder: "Search tabs", items: tabs.slice(0, LAUNCHER_TABS).map(item), empty: { title: "No tabs open", text: "Open the Browser to start." } };
}

/** Pages waiting on Read later (`later`), then bookmarks, then pages visited (`history` newest first, as `searchHistory` answers), each address once. */
export function pagesScreen(bookmarks: readonly Bookmark[], history: readonly HistoryEntry[], query: string, later: readonly WaitingPage[] = []): LauncherAnswer {
  const words = historySearchText(query).split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  /** The first pages of a list that can be opened from here and are not on the screen yet. */
  const take = <T extends { url: string }>(list: readonly T[], max = LAUNCHER_PAGES): T[] => {
    const out: T[] = [];
    for (const p of list) {
      if (out.length >= max) break;
      if (!usable(p?.url) || seen.has(urlKey(p.url))) continue;
      seen.add(urlKey(p.url));
      out.push(p);
    }
    return out;
  };
  const row = (id: string, title: unknown, url: string, icon: string, params: Record<string, unknown>, more: LauncherAction[] = []): LauncherItem => ({
    id, title: nameOf(title, url), subtitle: oneLine(url.replace(/^https?:\/\/(www\.)?/i, ""), 200), icon,
    actions: [{ do: "open", title: "Open page", icon: "globe", view: "main", params: { url, ...params } }, ...linkActions(url), ...more],
  });
  const waiting = take(later.filter((x) => words.every((w) => historySearchText(`${x.title} ${x.url}`).includes(w))), LAUNCHER_LATER)
    .map((x, i) => row(`l${i}`, x.title, x.url, "book", { historyProfile: x.profile ?? null }));
  const marks = take([...bookmarks].filter((b) => words.every((w) => historySearchText(`${b.title} ${b.url}`).includes(w))).sort((a, b) => b.addedAt - a.addedAt))
    .map((b, i) => row(`b${i}`, b.title, b.url, "bookmark", {}));
  const visits = take(history).map((h, i) => row(`h${i}`, h.title, h.url, h.by === "agent" ? "agent" : "history",
    // The visit's own profile, so a page of a project opens signed in as it was.
    { historyProfile: profileField(identityOf({ private: false, agent: h.by === "agent", profile: h.profile })) ?? null },
    [{ do: "run", title: "Bookmark page", icon: "bookmark", key: "Mod+Shift+B", action: "browser.bookmark.add.v1", input: { url: h.url, title: nameOf(h.title, h.url) }, after: "refresh" }]));
  return {
    screen: "list", placeholder: "Search bookmarks and history", search: "app",
    sections: [...(waiting.length ? [{ title: "Read later", items: waiting }] : []), { title: "Bookmarks", items: marks }, { title: "Visited", items: visits }],
    empty: words.length ? { title: "No pages match", text: "Try fewer words." } : { title: "No pages yet", text: "Pages you open or bookmark show up here." },
  };
}
