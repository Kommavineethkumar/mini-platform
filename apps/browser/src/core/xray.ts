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
