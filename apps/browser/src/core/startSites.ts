// What the person decided about New Tab's Recent tiles: sites kept at the front, and sites that stay off it. Pure.
import { historySite } from "./history";
import type { HistoryEntry } from "./types";

export interface KeptSite { url: string; title: string }
export interface StartSites { kept: KeptSite[]; off: string[] }

export const NO_START_SITES: StartSites = { kept: [], off: [] };
/** A row of tiles, and the most sites that can be kept (two rows). */
export const START_ROW = 4;
export const START_KEPT_MAX = START_ROW * 2;
/** Far more than anyone takes off by hand; the oldest go first. */
const START_OFF_MAX = 200;

/** What storage holds, with anything that is not a site left out. */
export function readStartSites(raw: unknown): StartSites {
  const r = raw && typeof raw === "object" ? (raw as { kept?: unknown; off?: unknown }) : {};
  const kept: KeptSite[] = [];
  for (const k of Array.isArray(r.kept) ? r.kept : []) {
    const { url, title } = (k && typeof k === "object" ? k : {}) as { url?: unknown; title?: unknown };
    if (typeof url !== "string" || !/^https?:/i.test(url) || kept.some((x) => historySite(x.url) === historySite(url))) continue;
    kept.push({ url, title: typeof title === "string" ? title : "" });
  }
  const off = (Array.isArray(r.off) ? r.off : []).filter((x): x is string => typeof x === "string" && x !== "");
  return { kept: kept.slice(0, START_KEPT_MAX), off: [...new Set(off)].slice(-START_OFF_MAX) };
}

export const keptOnStart = (s: StartSites, url: string): boolean => s.kept.some((k) => historySite(k.url) === historySite(url));

/** Keep a site at the front, after the ones kept before it. Unchanged when it is kept already or there is no room. */
export function keepSite(s: StartSites, site: KeptSite): StartSites {
  if (keptOnStart(s, site.url) || s.kept.length >= START_KEPT_MAX) return s;
  return { kept: [...s.kept, { url: site.url, title: site.title }], off: s.off.filter((x) => x !== historySite(site.url)) };
}

export const letGoSite = (s: StartSites, url: string): StartSites => ({ ...s, kept: s.kept.filter((k) => historySite(k.url) !== historySite(url)) });

/** Take a site off Recent for good: also when it is visited again. */
export function takeSiteOff(s: StartSites, url: string): StartSites {
  const site = historySite(url);
  return { kept: letGoSite(s, url).kept, off: [...s.off.filter((x) => x !== site), site].slice(-START_OFF_MAX) };
}

/** Undo for `takeSiteOff`: the site may show again, and is kept in its old place when it was kept. Other choices made since stay. */
export function putSiteBack(s: StartSites, url: string, was: StartSites): StartSites {
  const site = historySite(url);
  const at = was.kept.findIndex((k) => historySite(k.url) === site), item = was.kept[at];
  const kept = [...s.kept];
  if (item && !keptOnStart(s, url) && kept.length < START_KEPT_MAX) kept.splice(at, 0, item);
  return { kept, off: s.off.filter((x) => x !== site) };
}

/**
 * The Recent tiles: kept sites first, in the order they were kept, then the last page of each other site visited, newest first. One row, or two
 * once the kept ones fill the first, so recent pages always have room beside them.
 */
export function startTiles(history: readonly HistoryEntry[], s: StartSites): KeptSite[] {
  const out: KeptSite[] = s.kept.map(({ url, title }) => ({ url, title }));
  const max = out.length < START_ROW ? START_ROW : START_KEPT_MAX;
  const seen = new Set([...s.off, ...out.map((k) => historySite(k.url))]);
  for (let i = history.length - 1; i >= 0 && out.length < max; i--) {
    const h = history[i];
    if (!h) continue;
    const site = historySite(h.url);
    if (seen.has(site)) continue;
    seen.add(site);
    out.push({ url: h.url, title: h.title });
  }
  return out;
}
