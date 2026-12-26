// The site chips over gathered highlights ("All reading"): the few sites with the most highlights among what the search found,
// most first, so one press narrows the list to one site. Pure; nothing is kept.
import { hostOf } from "../core/url";

export interface SiteCount { host: string; count: number }

/**
 * The top `max` sites by highlight count (ties: the site marked most recently first, as `pages` comes newest first), and
 * `keep` too when it is further down or has no matches, so a chosen site keeps its clear control. Without a chosen site,
 * fewer than two matching sites need no chips.
 */
export function topSites(pages: readonly { url: string; items: readonly unknown[] }[], max = 4, keep?: string): SiteCount[] {
  const counts = new Map<string, number>();
  for (const p of pages) {
    const host = hostOf(p.url);
    if (host) counts.set(host, (counts.get(host) ?? 0) + p.items.length);
  }
  if (!keep && counts.size < 2) return [];
  const all = [...counts].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count);
  const top = all.slice(0, max);
  return keep && !top.some(s => s.host === keep) ? [...top, { host: keep, count: counts.get(keep) ?? 0 }] : top;
}

export const countWords = (n: number) => `${n} highlight${n === 1 ? "" : "s"}`;

/** The note title "Send these highlights to Notes" gives gathered highlights: the chosen site and the search words, when there are any. */
export function readingNoteTitle(search: string, site?: string): string {
  const q = search.trim();
  if (site) return q ? `Highlights from ${site}: ${q}` : `Highlights from ${site}`;
  return q ? `Highlights: ${q}` : "Highlights from my reading";
}
