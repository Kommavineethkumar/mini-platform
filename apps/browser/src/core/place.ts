// Pins as places (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"), first step: a pinned tab
// keeps the page it was pinned on as its place (`Tab.home`). Following links inside it is being away from the place, said
// in the sidebar ("Away from …") with "Back to …" one press away, and the person can make the page they are on the new
// place. Pinned tabs already have no gravity (the shell never weighs or sinks them), so being away never sinks one either.
// Pure: no DOM, no host calls. Not built yet: the scroll offset and text anchor of a place (the spec's "where you had scrolled
// to, and what you had selected"), and two places on one page.
import type { Tab, TabsState } from "./types";
import { hostOf } from "./url";

const MAX_TITLE = 200;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/**
 * What makes two addresses the same place: host without `www.`, path without a trailing slash, and the query. The scheme
 * (http and https) and the fragment (`#section`, a jump within the page) do not count. Anything that is not a web address
 * compares as written, without its fragment.
 */
export function placeKey(url: string): string {
  const raw = url.trim();
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return raw.replace(/#.*$/, "");
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${host}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  } catch {
    return raw.replace(/#.*$/, "");
  }
}

export const samePlace = (a: string, b: string) => placeKey(a) === placeKey(b);

/** Can this tab have a place: pinned, and neither private (nothing of it may be kept) nor the agent's. */
const placeable = (t: Tab) => t.pinned && !t.private && !t.agent;

/** Is this pinned tab showing another page than its place. */
export function isAway(t: Tab): boolean {
  return placeable(t) && !!t.home && !samePlace(t.url, t.home.url);
}

/** The place's name for the sidebar: its title, else its site, else its address. */
export function placeName(t: Tab): string {
  const h = t.home;
  if (!h) return "";
  return cut(h.title.trim() || hostOf(h.url) || h.url, 60);
}

/** The place for a tab that is on the page it should keep. */
const here = (t: Tab): NonNullable<Tab["home"]> => ({ url: t.url, title: cut(t.title, MAX_TITLE) });

/**
 * Keep one tab's place true to its pin: a pinned tab without one takes the page it is on (just pinned, reopened pinned,
 * dragged among the pinned, or saved before places existed); an unpinned, private or agent tab keeps none; and while the
 * tab is at its place, the place takes the page's title once it has one (pinned while the page was still loading).
 */
export function settleHome(t: Tab): Tab {
  if (!placeable(t)) {
    if (!t.home) return t;
    const rest = { ...t };
    delete rest.home;
    return rest;
  }
  if (!t.home) return { ...t, home: here(t) };
  const title = cut(t.title, MAX_TITLE);
  if (title && title !== t.home.title && samePlace(t.url, t.home.url)) return { ...t, home: { url: t.home.url, title } };
  return t;
}

/** `settleHome` over every tab; the same state object back when nothing changed. */
export function settleHomes(s: TabsState): TabsState {
  let changed = false;
  const tabs = s.tabs.map((t) => { const n = settleHome(t); if (n !== t) changed = true; return n; });
  return changed ? { ...s, tabs } : s;
}

/** Make the page the tab is on its place (only for a tab that can have one). */
export function rehome(t: Tab): Tab {
  return placeable(t) ? { ...t, home: here(t) } : t;
}
