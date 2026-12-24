// A link goes to the page you already have open (Labs, docs/design/page-links.md): the pure part. Which open tab shows the page a
// link from another app names, how the link's address stands to that tab's, and the words that say so. The live half is
// src/sameTab.ts; when two addresses are the same page is core/pageLinks.ts.
import { parseKeptAddress } from "@mini/sdk/kept";
import type { OpenedBy } from "./kinOpened";
import { mayShowPage } from "./openQuote";
import { samePage, siteOf } from "./pageLinks";
import type { Tab } from "./types";

/**
 * Where a link points, next to the address of a tab that shows the same page. `here`: where the tab is. `section`: the same address
 * with another `#section`. `elsewhere`: another address of the page (a sub page, a query, a short link).
 */
export type LinkPlace = "here" | "section" | "elsewhere";

const sectionOf = (url: string): string => { const at = url.indexOf("#"); return at < 0 ? "" : url.slice(at + 1).trim(); };
/** "#/inbox" is a place in an app, not a section of a page: `pageIdentity` reads it the same way. */
const isRoute = (section: string): boolean => /^!?\//.test(section);

export function linkPlace(link: string, tabUrl: string): LinkPlace {
  if (link === tabUrl) return "here";
  const a = parseKeptAddress(link), b = parseKeptAddress(tabUrl);
  if (!a || !b || siteOf(a) !== siteOf(b) || a.path !== b.path || a.query !== b.query) return "elsewhere";
  const to = sectionOf(link), at = sectionOf(tabUrl);
  if (!to || to === at) return "here";
  if (isRoute(to) || isRoute(at)) return to.replace(/\/+$/, "") === at.replace(/\/+$/, "") ? "here" : "elsewhere";
  return "section";
}

/** The tab's own address at the link's section. Everything before the `#` stays letter for letter, or the page would load again. */
export const atSection = (link: string, tabUrl: string): string => `${tabUrl.split("#", 1)[0]}#${sectionOf(link)}`;

export interface OpenPageAsk {
  /** The profile the link would open in (`Tab.profile`); null for personal. A tab in any other profile is not looked at. */
  profile: string | null;
  /** The thing the link was pressed in, when Mini knows it. */
  openedBy?: OpenedBy;
  /** The tab in front here: the one the person used last, whatever the others' times say. */
  activeId?: string | null;
}

/**
 * The open tab a link should go to instead of opening one more: never a private, agent or snoozed tab or a preview; a sleeping one
 * counts. A tab already at the link's address goes before one on another address of the page, so the link is not lost while a tab
 * that is right for it is open. Then the tab the same thing opened before, then the one used last.
 */
export function openPageOf(link: string, tabs: readonly Tab[], ask: OpenPageAsk): Tab | undefined {
  const rank = (t: Tab): [number, number, number] => [
    linkPlace(link, t.url) === "elsewhere" ? 0 : 1,
    ask.openedBy && t.openedBy?.appId === ask.openedBy.appId && t.openedBy.id === ask.openedBy.id ? 1 : 0,
    t.id === ask.activeId ? Number.POSITIVE_INFINITY : t.lastActive ?? 0,
  ];
  let best: { tab: Tab; rank: [number, number, number] } | undefined;
  for (const tab of tabs) {
    if (tab.peek || !mayShowPage(tab, ask.profile) || !isPageOf(link, tab.url)) continue;
    const r = rank(tab), b = best?.rank;
    if (!b || r[0] > b[0] || (r[0] === b[0] && (r[1] > b[1] || (r[1] === b[1] && r[2] > b[2])))) best = { tab, rank: r };
  }
  return best?.tab;
}

/** Whether a tab at `tabUrl` shows the page `link` names. Equal text counts too, for an address the page rule does not read. */
export const isPageOf = (link: string, tabUrl: string): boolean => link === tabUrl || samePage(link, tabUrl);

export interface SameTabNote { text: string; label: string }

/**
 * What is said once the tab is shown, or null for nothing. `reached`: the tab is where the link points. `inFront`: it was the tab in
 * front already, so nothing changed for the person; that is said only when the link points somewhere the tab is not.
 */
export function sameTabNote(reached: boolean, inFront: boolean): SameTabNote | null {
  if (!reached) return { text: "This page was already open, at another address", label: "Open the link itself" };
  return inFront ? null : { text: "This page was already open", label: "Open another copy" };
}
