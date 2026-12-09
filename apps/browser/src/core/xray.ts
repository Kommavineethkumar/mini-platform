// Labs: X-ray (browse.html#xray), first step. The host counts the other origins a page's current document sent requests
// to (CONTRACT § 3.1.1 `origins`); this groups them into sites, leaves out the page's own site, and says it in words.
// Pure. Nothing here is stored: the counts live in the host's memory and go with the page.
import { registrableDomain } from "./prompts";
import type { OriginsResult } from "../webview";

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
