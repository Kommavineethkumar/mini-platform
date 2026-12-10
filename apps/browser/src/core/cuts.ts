// Labs: X-ray, cut a site (BRW-20, browse.html#xray "cut a thread"). Per page site, the other sites its pages load
// nothing from. Pure: reading the saved map, adding and lifting a cut, and the hosts the engine is told to block.
import { registrableDomain } from "./prompts";

/** Page sites remembered; the oldest go first past this. */
export const MAX_CUT_PAGES = 500;
/** Cut sites per page site (the engine takes 200 hosts per page). */
export const MAX_CUTS = 100;

export type Cuts = Record<string, string[]>;

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const isSite = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 253 && HOST.test(s);

/** The saved map, keeping only well-formed sites; anything else reads as no cuts. */
export function readCuts(raw: unknown): Cuts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Cuts = {};
  for (const [page, list] of Object.entries(raw as Record<string, unknown>).slice(-MAX_CUT_PAGES)) {
    if (!isSite(page) || !Array.isArray(list)) continue;
    const sites = [...new Set(list.filter(isSite))].filter((s) => s !== page).slice(0, MAX_CUTS);
    if (sites.length) out[page] = sites;
  }
  return out;
}

/** The site of a page URL (`https://www.news.test/a` → `news.test`); "" for anything that is not a web page. */
export function pageSiteOf(url: string | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return registrableDomain(u.hostname.toLowerCase());
  } catch { return ""; }
}

/** Sites cut on pages of `page`. */
export const cutsFor = (map: Cuts, page: string): string[] => (page && map[page]) || [];

/** The map with `site` cut (or lifted) on pages of `page`. A page site with no cuts left is dropped. */
export function withCut(map: Cuts, page: string, site: string, cut: boolean): Cuts {
  if (!isSite(page) || !isSite(site) || page === site) return map;
  const now = cutsFor(map, page).filter((s) => s !== site);
  const list = cut ? [...now, site].slice(-MAX_CUTS) : now;
  const { [page]: _old, ...rest } = map;
  return list.length ? { ...rest, [page]: list } : rest;
}

/** Page sites whose cuts are paused, remembered; the oldest go first past this. */
export const MAX_PAUSED = 500;

/** The saved list of page sites whose cuts are paused (BRW-20 "turned off for this site only"); anything else reads as none. */
export function readPaused(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isSite))].slice(-MAX_PAUSED);
}

/** The paused list with `page` paused (or resumed). */
export function withPaused(list: readonly string[], page: string, on: boolean): string[] {
  if (!isSite(page)) return [...list];
  const rest = list.filter((s) => s !== page);
  return on ? [...rest, page].slice(-MAX_PAUSED) : rest;
}

/** Hosts one page can be told to block (the engine's limit). Each cut site goes as is: the engine also blocks the hosts under it. */
export const MAX_HOSTS = 200;
