// What changed on the pages a person watches, for the places outside the Browser that say so: Mini's sidebar (core/sidebar.ts) and
// the Dashboard's "Page updates" widget (../widgets.ts). Pure: no storage, no host, so the view, the worker and the tests share it.
//
// What is new, and what the person has looked at, is the watcher's to say (watch/updates.ts): only that is given here. The rules left are
// those of every place that shows it:
//   - newest first, one row for a watch however often its page changed;
//   - nothing is said while nothing is new, and what is counted is only what is still new, so a count goes down as it is read;
//   - never a page of a private tab: those are not watched, and a private, an agent's or a Peek tab never stands for a watched page.
// Nothing here says a page's address: a place that shows an update names it by its id, and the Browser finds the page again.
import type { Tab } from "./types";
import { hostOf, isWebUrl, urlKey } from "./url";

export interface PageUpdate {
  /** The watch's own id. */
  id: string;
  url: string;
  title: string;
  /** What is new, in a few plain words ("Price is now $89"). Without it the page is only said to have changed. */
  what?: string;
  /** Words of the page to bring into view when it is opened. */
  quote?: string;
  /** When the change was found (ms). */
  at: number;
}

/** What is said when the change has no words of its own. */
export const CHANGED = "Changed";
export const UPDATE_TITLE_MAX = 80;
export const UPDATE_WHAT_MAX = 120;
/** An id that can stand in a sidebar row and in a view's params. */
const ID = /^[A-Za-z0-9_.-]{1,100}$/;
export const isUpdateId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

/** Characters that break a line, are not drawn, or turn the text around: a page's words must not dress up the row they stand in. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
/** One line of at most `max` characters as a person counts them, cut with "…". */
export function oneLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // Bounded before the scan: a page's title can be as long as the page likes.
  const chars = [...v.slice(0, max * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join("");
}

/** The watcher's news of a page (watch/updates.ts), as much of it as a row needs. */
export interface PageNews { id: string; url: string; title: string; at: number; quote?: string; added?: readonly string[]; gone?: readonly string[]; /** Of a price, stock or new posts, in Mini's words. */ now?: string; posts?: { n: number } }
/** That news as an update: the words that are new, else the line that is gone. The page's own words stand in quotes, so they never read as Mini's. */
export function updateOfNews(n: PageNews): PageUpdate {
  const quoted = (line: string) => `“${line.replace(/[“”]/g, '"')}”`;
  const now = n.quote || n.added?.[0], gone = n.gone?.[0], what = n.now ? n.now : now ? quoted(now) : gone ? `No longer says ${quoted(gone)}` : "";
  // A single new post opens at its own page, which has nothing to look for.
  const quote = n.posts?.n === 1 ? undefined : now?.replace(/^…|…$/g, "").trim();
  return { id: n.id, url: n.url, title: n.title, at: n.at, ...(what ? { what } : {}), ...(quote ? { quote } : {}) };
}

/** The name the page goes by: its title, else its site. */
export const updateTitle = (u: Pick<PageUpdate, "title" | "url">): string => oneLine(u.title, UPDATE_TITLE_MAX) || oneLine(hostOf(u.url), UPDATE_TITLE_MAX) || "Watched page";
export const updateWhat = (u: Pick<PageUpdate, "what">): string => oneLine(u.what, UPDATE_WHAT_MAX) || CHANGED;
/** "1 update", "3 updates". */
export const updatesWord = (n: number): string => `${n} ${n === 1 ? "update" : "updates"}`;

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const mayShow = (u: PageUpdate | null | undefined): u is PageUpdate =>
  !!u && typeof u === "object" && isUpdateId(u.id) && typeof u.url === "string" && isWebUrl(u.url) && isTime(u.at);

/** The updates that can be shown, newest first, each page's watch once. Anything unreadable is left out. */
export function newUpdates(list: readonly PageUpdate[] | null | undefined): PageUpdate[] {
  const byId = new Map<string, PageUpdate>();
  for (const u of Array.isArray(list) ? list : []) {
    if (!mayShow(u)) continue;
    const had = byId.get(u.id);
    if (!had || u.at > had.at) byId.set(u.id, u);
  }
  return [...byId.values()]
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

type OpenTab = Pick<Tab, "id" | "url" | "private" | "agent" | "snoozedUntil" | "peek" | "lastActive">;

export interface PlacedUpdates {
  /** Open tab id -> its page's update: the tab's own row says it. */
  tabs: ReadonlyMap<string, PageUpdate>;
  /** The updates of pages no open tab shows, newest first. */
  others: readonly PageUpdate[];
}

/**
 * Where each new update is said, once: on the row of the open tab that shows the page (the one used last), else in a row of its own. A
 * private, agent, Peek or snoozed tab never stands for a page.
 */
export function placeUpdates(list: readonly PageUpdate[] | null | undefined, open: readonly OpenTab[]): PlacedUpdates {
  const fresh = newUpdates(list);
  const tabs = new Map<string, PageUpdate>();
  if (!fresh.length) return { tabs, others: fresh };
  const shows = new Map<string, OpenTab>();
  for (const t of open) {
    if (t.private || t.agent || t.peek || t.snoozedUntil || !isWebUrl(t.url)) continue;
    const key = urlKey(t.url);
    const had = shows.get(key);
    if (!had || t.lastActive > had.lastActive) shows.set(key, t);
  }
  const others: PageUpdate[] = [];
  for (const u of fresh) {
    const t = shows.get(urlKey(u.url));
    if (!t) others.push(u);
    // Two watches on one page: the tab says the newer one, and looking at the page is looking at both.
    else if (!tabs.has(t.id)) tabs.set(t.id, u);
  }
  return { tabs, others };
}
