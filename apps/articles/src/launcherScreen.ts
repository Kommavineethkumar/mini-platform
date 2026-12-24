// "Search saved pages" and "Show new posts" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"):
// each with what can be done with it. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { cadenceWords, orderQuietFirst, readingTime } from "./core/cadence";
import { watchedFirst } from "./core/chosen";
import { openPost, openSaved, openSite } from "./core/open";
import { ACT, ICON, KIND, lengthText } from "./core/plays";
import type { Plays, Post, SavedPage, Site } from "./core/types";

/** Rows on a screen. With the text limits below, a screen of them stays under Mini's limit whatever they are written in. */
export const LAUNCHER_ROWS = 100;

/** Sites on a screen; Mini takes 20 sections. */
const LAUNCHER_SITES = 20;
/** The longest address a row may open or copy. */
const URL_MAX = 2048;

/** One line without control or invisible characters, at most `max` long: what a row may hold. */
const oneLine = (s: string | undefined, max: number): string => (s ?? "").replace(/[\u200b\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "");
/** What can be done with an address that is on the web, for a page and a post alike. */
const siteActions = (url: string): LauncherAction[] => (!url || url.length > URL_MAX ? [] : [
  { do: "link", title: "Open on its site", icon: "globe", url },
  { do: "copy", title: "Copy address", icon: "copy", key: "Mod+Shift+C", text: url },
]);
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** What it is and how long, for something to watch or to hear. */
const playsTags = (p: Plays) => [{ text: KIND[p.kind] }, ...(p.seconds !== undefined ? [{ text: lengthText(p.seconds) }] : [])];
/** Watch or listen at once. On a video its page is the same address, so that is not offered twice. */
const playsActions = (p: Plays, url: string): LauncherAction[] => {
  const rest = siteActions(url).filter((a) => !(a.do === "link" && p.url === url));
  return p.url.length > URL_MAX ? rest : [{ do: "link", title: ACT[p.kind], icon: ICON[p.kind], url: p.url }, ...rest];
};

/** `line` and `find`: where the words stand that it was found by, and those words. */
function pageItem(p: SavedPage, line?: string, find?: string): LauncherItem {
  const time = readingTime(p.words), excerpt = oneLine(line || p.excerpt, 280);
  const state = p.finishedAt !== undefined ? "Finished" : p.progress ? `${Math.max(1, Math.round(p.progress * 100))}% read` : time;
  return {
    id: p.id, title: oneLine(p.title, 200) || "Untitled", ...(oneLine(p.site, 100) ? { subtitle: oneLine(p.site, 100) } : {}), icon: "bookmark",
    tags: p.plays ? playsTags(p.plays) : state ? [{ text: state }] : [],
    detail: { text: excerpt, facts: [{ label: "Saved", value: day(p.savedAt) }, ...(p.plays ? (p.plays.seconds !== undefined ? [{ label: "Length", value: lengthText(p.plays.seconds) }] : []) : time ? [{ label: "Time to read", value: time }] : [])] },
    actions: [
      { do: "open", title: p.plays ? "Open in Articles" : "Read page", icon: "reader", view: "main", params: openSaved(p.id, find) },
      ...(p.plays ? playsActions(p.plays, p.url) : siteActions(p.url)),
      { do: "run", title: "Remove page", icon: "trash", tone: "danger", action: "articles.saved.remove.v1", input: { id: p.id }, after: "refresh" },
    ],
  };
}

const savedList = (items: LauncherItem[], empty: { title: string; text: string }): LauncherAnswer => ({ screen: "list", placeholder: "Search saved pages", search: "app", items, empty });
/** All saved pages, newest first. */
export const savedScreen = (pages: readonly SavedPage[]): LauncherAnswer =>
  savedList(pages.slice(0, LAUNCHER_ROWS).map((p) => pageItem(p)), { title: "No saved pages yet", text: "Save a page to read it later, also without a connection." });
/** The ones a search found, best first. Each opens where the words stand. */
export const foundPages = (found: readonly { page: SavedPage; line?: string }[], query: string): LauncherAnswer =>
  savedList(found.slice(0, LAUNCHER_ROWS).map(({ page, line }) => pageItem(page, line, oneLine(query, 200))), { title: "No saved pages match", text: "Every word has to be there. Try fewer words." });

function siteItem(s: Site): LauncherItem {
  return {
    id: `site.${s.id}`, title: oneLine(s.title, 200) || "Untitled", subtitle: "Site you follow", icon: "reader",
    actions: [{ do: "open", title: "Show its posts", icon: "reader", view: "main", params: openSite(s.id) }, ...siteActions(s.home)],
  };
}

/** The most rows a launcher answer holds. */
const FOUND_ROWS = 200;
/** For the launcher's search: sites and saved pages, those named by the words first. Mini keeps the ones that fit. */
export function findScreen(sites: readonly Site[], pages: readonly SavedPage[], query: string): LauncherAnswer {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), named = (i: LauncherItem) => { const t = `${i.title} ${i.subtitle ?? ""}`.toLowerCase(); return words.every((w) => t.includes(w)); };
  const all = [...sites.map(siteItem), ...pages.map((p) => pageItem(p))];
  return {
    screen: "list", placeholder: "Find a site or a saved page", items: (all.length > FOUND_ROWS ? [...all.filter(named), ...all.filter((i) => !named(i))] : all).slice(0, FOUND_ROWS),
    empty: { title: "Nothing here yet", text: "Follow a site or save a page in Articles." },
  };
}

function postItem(p: Post): LauncherItem {
  const time = readingTime(p.words), summary = oneLine(p.summary, 200);
  return {
    id: `${p.siteId}.${p.id}`, title: oneLine(p.title, 200) || "Untitled", ...(summary ? { subtitle: summary } : {}), icon: p.plays ? ICON[p.plays.kind] : "reader",
    tags: p.plays ? playsTags(p.plays) : time && !p.partial ? [{ text: time }] : [],
    actions: [
      { do: "open", title: p.plays ? "Open in Articles" : "Read post", icon: "reader", view: "main", params: openPost(p.siteId, p.id) },
      ...(p.plays ? playsActions(p.plays, p.url) : siteActions(p.url)),
      { do: "run", title: p.plays ? "Mark as seen" : "Mark as read", icon: "check", key: "Mod+Shift+R", action: "articles.posts.mark.v1", input: { items: [{ siteId: p.siteId, id: p.id }], read: true }, after: "refresh" },
    ],
  };
}

/** New, as the app shows it: what the person watches for, then a section for each site, the one that posts least first. */
export function newScreen(sites: readonly Site[], posts: readonly Post[], now = Date.now()): LauncherAnswer {
  const { watched, rest } = watchedFirst(posts), named = new Map(sites.map((s) => [s.id, s.title]));
  const first = watched.filter((p) => named.has(p.siteId)).slice(0, 20).map((p) => {
    const words = p.watched?.join(", "), item = postItem(p);
    return { ...item, subtitle: oneLine(`${named.get(p.siteId)} · You watch for: ${words}`, 200) };
  });
  let left = LAUNCHER_ROWS - first.length;
  const quiet = orderQuietFirst(sites, rest).slice(0, LAUNCHER_SITES - 1).flatMap(({ site, shown, folded }) => {
    const rows = [...shown, ...folded].slice(0, Math.min(left, 10)), often = cadenceWords(site.perWeek, rows[0]?.at, now);
    left -= rows.length;
    return rows.length ? [{ title: `${oneLine(site.title, 28) || "Untitled"}${often ? ` · ${often}` : ""}`, items: rows.map(postItem) }] : [];
  });
  const sections = [...(first.length ? [{ title: "Watched", items: first }] : []), ...quiet];
  return {
    screen: "list", placeholder: "Find a new post", sections,
    empty: sites.length ? { title: "Nothing new", text: "You are up to date." } : { title: "No sites yet", text: "Follow a site in Articles to see its new posts here." },
  };
}
