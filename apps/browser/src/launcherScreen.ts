// "Switch to a tab", "Search bookmarks and history" and "See the team's pages" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5
// "Launcher screens"). Data only: Mini draws it. Pure: the worker reads the stored keys; private tabs are never in them.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { historySearchText } from "./core/history";
import { identityOf, profileField } from "./core/identity";
import type { WaitingPage } from "./core/kept";
import type { TeamAnswer, TeamPageOut } from "./core/teamAnswer";
import { neededNow, neededWords } from "./core/teamNeeded";
import type { Bookmark, HistoryEntry, Tab, TabsState } from "./core/types";
import { hostOf, isWebUrl, urlKey } from "./core/url";

/** Rows on a screen. With the address limit below, a screen of them stays under Mini's limit. */
export const LAUNCHER_TABS = 100;
export const LAUNCHER_PAGES = 25;
/** Pages waiting on Read later: a few, above the bookmarks. */
export const LAUNCHER_LATER = 5;
/** Pages of the team: what is still to read, then everything else. */
export const LAUNCHER_TEAM = 100;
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

/** The team's pages, from the same answer an agent gets: what the person is still to read first, what is needed by a day on top. */
export function teamScreen({ pages, place, summary }: TeamAnswer, now: number): LauncherAnswer {
  const list: LauncherAction = { do: "open", title: "Open the team’s list", icon: "users", view: "main", params: { team: "pages" } };
  // A longer address is only opened: said three times over in a hundred rows, it would be more than a screen may hold.
  const short = (url: unknown): url is string => usable(url) && url.length <= 500;
  const by = (p: TeamPageOut): string => (p.sharedBy === "you" ? "You" : oneLine(p.sharedBy, 60));
  const item = (p: TeamPageOut, i: number): LauncherItem => {
    const why = oneLine(p.why, 120), old = p.outOfDate;
    return {
      id: `t${i}`, title: nameOf(p.title, p.url), icon: p.readingList ? "book" : p.groups ? "folder" : "link",
      subtitle: oneLine([hostOf(p.url), why ? `${by(p)}: ${why}` : `Shared by ${p.sharedBy === "you" ? "you" : by(p)}`].filter(Boolean).join(" · "), 200),
      // An address is found by its short name and by the group it is in, as in Mini's search.
      keywords: [...(p.shortLinks ?? []), ...(p.groups ?? [])].map((w) => oneLine(w, 40)).filter(Boolean).slice(0, 12),
      tags: [
        ...(old ? [{ text: "Out of date", tone: "warn" as const }] : []),
        ...(p.neededBy ? [{ text: neededWords(p.neededBy, now), ...(neededNow(p.neededBy, now) ? { tone: "warn" as const } : {}) }] : p.unread ? [{ text: "New to you", tone: "ok" as const }] : []),
      ],
      actions: [
        { do: "open", title: "Open page", icon: "globe", view: "main", params: { url: p.url } },
        ...(short(old?.useInstead?.url) ? [{ do: "open" as const, title: "Open the page to use instead", icon: "globe", view: "main", params: { url: old.useInstead.url } }] : []),
        ...(short(p.url) ? linkActions(p.url) : []), list,
      ],
    };
  };
  const all = pages.filter((p) => usable(p.url)).sort((a, b) => (a.neededBy ?? "9").localeCompare(b.neededBy ?? "9") || b.sharedAt - a.sharedAt);
  const rows = [...all.filter((p) => p.unread), ...all.filter((p) => !p.unread)].slice(0, LAUNCHER_TEAM).map((p, i) => ({ unread: p.unread, item: item(p, i) }));
  const part = (title: string, unread: boolean) => ({ title, items: rows.filter((r) => !!r.unread === unread).map((r) => r.item) });
  const sections = [part("To read", true), part(oneLine(place, 60) || "Shared with the team", false)].filter((s) => s.items.length);
  return { screen: "list", placeholder: "Search the team’s pages", sections, empty: { title: "No team pages", text: oneLine(summary, 300), icon: "users", ...(place ? { action: list } : {}) } };
}
