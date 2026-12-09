// Labs: X-ray (browse.html#xray), first step. The host counts the other origins a page's current document sent requests
// to (CONTRACT § 3.1.1 `origins`); this groups them into sites, leaves out the page's own site, and says it in words.
// Pure. Nothing here is stored: the counts live in the host's memory and go with the page.
import { registrableDomain } from "./prompts";
import type { OriginsResult, StoredResult } from "../webview";

export interface SiteRow { site: string; count: number; failed: number; kinds: string[]; origins: string[] }
export interface Xray { sites: SiteRow[]; requests: number; more: number; complete: boolean }

/** The site of an origin (`https://px.ads.test:8443` → `ads.test`); WebSocket origins count as their web site. */
export function siteOfOrigin(origin: string): string {
  try {
    const u = new URL(origin.replace(/^ws(s?):/i, "http$1:"));
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return registrableDomain(u.hostname);
  } catch { return ""; }
}

/** Other sites, most requests first. Subdomains of the page's own site (a CDN on `cdn.news.test`) are the page's own. */
export function xrayOf(r: OriginsResult): Xray {
  const own = r.top ? siteOfOrigin(r.top) : "";
  const by = new Map<string, SiteRow>();
  for (const o of r.origins) {
    const site = siteOfOrigin(o.origin);
    if (!site || site === own) continue;
    const row = by.get(site) ?? { site, count: 0, failed: 0, kinds: [], origins: [] };
    row.count += o.count;
    row.failed += o.failed;
    for (const k of o.kinds) if (!row.kinds.includes(k)) row.kinds.push(k);
    if (!row.origins.includes(o.origin)) row.origins.push(o.origin);
    by.set(site, row);
  }
  const sites = [...by.values()].sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  return { sites, requests: sites.reduce((n, s) => n + s.count, 0), more: r.other, complete: r.complete };
}

/** The panel's line: "12 other sites, 84 requests". */
export function xraySummary(x: Xray): string {
  const n = x.sites.length + (x.more > 0 ? 1 : 0);
  if (!n) return "No other sites so far";
  const sites = x.more > 0 ? `${x.sites.length}+ other sites` : `${x.sites.length} other ${x.sites.length === 1 ? "site" : "sites"}`;
  return `${sites}, ${x.requests} ${x.requests === 1 ? "request" : "requests"}`;
}

const KIND_WORDS: Record<string, string> = { script: "scripts", image: "images", stylesheet: "styles", font: "fonts", media: "media", fetch: "data", xhr: "data", websocket: "a live connection", document: "a frame", other: "other" };

/** One site's line: "scripts and images, 1 failed". */
export function siteDetail(s: SiteRow): string {
  const words = [...new Set(s.kinds.map((k) => KIND_WORDS[k] ?? k))];
  const what = words.length <= 2 ? words.join(" and ") : `${words.slice(0, 2).join(", ")} and more`;
  const failed = s.failed ? `, ${s.failed} failed` : "";
  return `${what || "requests"}${failed}`;
}

// ---- "Stored about you": what this device keeps for the page's sites (CONTRACT § 3.1.1 `stored`), counts only.

export interface StoredSite { site: string; count: number; longestDays: number; own: boolean }

/** Cookie domains grouped into sites, the page's own first, then most cookies first. */
export function storedSites(r: StoredResult): StoredSite[] {
  const by = new Map<string, StoredSite>();
  for (const d of r.cookies?.domains ?? []) {
    const site = registrableDomain(d.domain);
    if (!site) continue;
    const row = by.get(site) ?? { site, count: 0, longestDays: 0, own: false };
    row.count += d.count;
    row.longestDays = Math.max(row.longestDays, d.longestDays);
    row.own = row.own || d.own;
    by.set(site, row);
  }
  return [...by.values()].sort((a, b) => Number(b.own) - Number(a.own) || b.count - a.count || a.site.localeCompare(b.site));
}

/** A lifetime in plain words: "1 day", "30 days", "about 13 months", "about 2 years". */
export function lastsWords(days: number): string {
  if (days <= 1) return "1 day";
  if (days < 60) return `${days} days`;
  if (days < 730) return `about ${Math.round(days / 30)} months`;
  return `about ${Math.round(days / 365)} years`;
}

/** A size in plain words: "512 bytes", "12 kB", "3.2 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The section's lines: cookies first, then storage; empty when the engine gave neither. */
export function storedLines(r: StoredResult): string[] {
  const out: string[] = [];
  const c = r.cookies;
  if (c) {
    if (!c.count) out.push("No cookies for these sites");
    else {
      const n = `${c.count} ${c.count === 1 ? "cookie" : "cookies"}`;
      out.push(c.longestDays > 0 ? `${n}, the longest lasts ${lastsWords(c.longestDays)}` : `${n}, all gone when you quit`);
    }
  }
  const store = (s: StoredResult["local"], where: string) => {
    if (s && s.bytes > 0) out.push(`${s.partial ? "Over " : ""}${sizeWords(s.bytes)} in ${where} (${s.keys} ${s.keys === 1 ? "entry" : "entries"})`);
  };
  store(r.local, "this site's storage");
  store(r.session, "storage for this tab");
  return out;
}

/** At most this many sites get their own "Other data" line; the rest are counted. */
export const DATA_FIRST = 5;

const DATA_WORDS: Record<string, string> = { databases: "databases", workers: "a worker that can run with the page closed", caches: "offline files", httpCache: "cached files" };
const DATA_ORDER = ["databases", "workers", "caches", "httpCache"];

/** "Other data": a line per site that keeps databases, workers or cached files here, the page's own site first, then
 *  the largest ("news.test (this site): databases and offline files, 2.1 MB"), and a line counting the rest. */
export function dataLines(r: StoredResult): string[] {
  const by = new Map<string, { site: string; own: boolean; kinds: string[]; bytes: number | null }>();
  let more = r.data?.otherDomains ?? 0;
  for (const d of r.data?.sites ?? []) {
    const site = registrableDomain(d.domain);
    if (!site) continue;
    const row = by.get(site) ?? { site, own: false, kinds: [], bytes: null };
    row.own = row.own || d.own;
    for (const k of d.kinds) if (DATA_WORDS[k] && !row.kinds.includes(k)) row.kinds.push(k);
    if (d.bytes != null) row.bytes = (row.bytes ?? 0) + d.bytes;
    by.set(site, row);
  }
  const rows = [...by.values()].filter((x) => x.kinds.length).sort((a, b) => Number(b.own) - Number(a.own) || (b.bytes ?? 0) - (a.bytes ?? 0) || a.site.localeCompare(b.site));
  const out = rows.slice(0, DATA_FIRST).map((x) => {
    const words = DATA_ORDER.filter((k) => x.kinds.includes(k)).map((k) => DATA_WORDS[k]);
    const what = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
    return `${x.site}${x.own ? " (this site)" : ""}: ${what}${x.bytes ? `, ${sizeWords(x.bytes)}` : ""}`;
  });
  more += Math.max(0, rows.length - DATA_FIRST);
  if (more > 0) out.push(`and ${more} more ${more === 1 ? "site" : "sites"}`);
  return out;
}
