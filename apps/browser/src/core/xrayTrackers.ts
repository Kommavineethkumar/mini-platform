// Labs: X-ray, cut known trackers in one press (BRW-20 content blocking; browse.html#xray "cut a thread"). Of the other
// sites a page reached, those Mini's own bundled list (core/xrayOwners.ts) says are for ads, analytics, session recording
// or marketing, gathered so the person can cut them on this site with one press, and undo exactly that press. Pure:
// nothing is fetched, and nothing is cut until the person presses.
import type { Xray } from "./xray";
import { ownerOf, PURPOSE_WORDS, type Purpose } from "./xrayOwners";

/** What Mini's list marks as tracking: never files, fonts, video, payments, chat, bot checks or a tag manager, which
 *  pages often need to work. */
export const TRACKER_PURPOSES: readonly Purpose[] = ["ads", "analytics", "recording", "marketing"];

export interface Trackers {
  /** Sites to cut, busiest first. */
  sites: string[];
  /** What they are for, in the order of TRACKER_PURPOSES. */
  purposes: Purpose[];
}

/** The known trackers this page reached that are not cut here yet. Never the page's own site, never a site the page's own
 *  company runs (cutting Google's ads on youtube.com may break it), and never a site the person let through here. */
export function trackersOf(x: Xray, page: string, cut: readonly string[], letThrough: readonly string[] = []): Trackers {
  const pageOwner = page ? ownerOf(page)?.company : undefined;
  const found = new Set<Purpose>();
  const sites: string[] = [];
  for (const s of x.sites) {
    const o = ownerOf(s.site);
    if (!o || !TRACKER_PURPOSES.includes(o.purpose)) continue;
    if (s.site === page || (pageOwner && o.company === pageOwner)) continue;
    if (cut.includes(s.site) || letThrough.includes(s.site)) continue;
    sites.push(s.site);
    found.add(o.purpose);
  }
  return { sites, purposes: TRACKER_PURPOSES.filter((p) => found.has(p)) };
}

const join = (words: readonly string[], last = "and") => words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;

/** "Mini knows 3 of these sites as ads and analytics." */
export function trackersLine(t: Trackers): string {
  const n = t.sites.length;
  if (!n) return "";
  const what = join(t.purposes.map((p) => PURPOSE_WORDS[p]), n === 1 ? "and" : "or");
  return n === 1 ? `Mini knows 1 of these sites as ${what}.` : `Mini knows ${n} of these sites as ${what}.`;
}

/** The button: "Cut these 3", or "Cut it" for one. */
export const trackersButton = (t: Trackers): string => (t.sites.length === 1 ? "Cut it" : `Cut these ${t.sites.length}`);

/** What the press will do: "Pages of news.test load nothing more from doubleclick.net and hotjar.com." */
export const trackersTitle = (t: Trackers, page: string): string => `Pages of ${page} load nothing more from ${join(t.sites)}.`;

/** Said once the press cut them: "Cut 3 sites on news.test. Reload to see this page without them." */
export function trackersDone(n: number, page: string): string {
  return `Cut ${n} ${n === 1 ? "site" : "sites"} on ${page}. Reload to see this page without ${n === 1 ? "it" : "them"}.`;
}

// ---- The same press on every site (BRW-20 content blocking): the known trackers this page reached, cut on every site
// at once through the existing every-site cut (xrayCuts.ts `setEverywhereSites`), and undone the same way. A site the
// page's own company runs is spared on that company's pages, as for any every-site cut.

/** The button: "Cut everywhere". */
export const TRACKERS_EVERYWHERE = "Cut everywhere";

/** What that press will do: "Pages of every site load nothing more from doubleclick.net and hotjar.com, except pages the
 *  same company runs." In a private tab it holds in private tabs only, until the Browser closes. */
export function trackersEverywhereTitle(t: Trackers, isPrivate: boolean): string {
  const where = isPrivate ? "Pages in private tabs" : "Pages of every site";
  const until = isPrivate ? ", until the Browser closes" : "";
  return `${where} load nothing more from ${join(t.sites)}${until}, except pages the same company runs.`;
}

/** Said once that press cut them: "Cut 3 sites on every site. Reload to see this page without them." */
export function trackersDoneEverywhere(n: number, isPrivate: boolean): string {
  const where = isPrivate ? "on every site in private tabs" : "on every site";
  return `Cut ${n} ${n === 1 ? "site" : "sites"} ${where}. Reload to see this page without ${n === 1 ? "it" : "them"}.`;
}

/** The note under the line: where the presses cut, from what list, and what is never offered. */
export const trackersNote = (page: string): string => `From Mini's own list, on ${page} or on every site. Files, fonts, video, payments and chat stay.`;
