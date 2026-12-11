// Labs: X-ray, what the cuts stopped on this page (BRW-20, "7 blocked on this page"; browse.html#xray, "shield counts
// cover daily use"). The engine counts, per document, each other origin's requests and how many failed (CONTRACT
// § 3.1.1 `origins`), and a request a cut stops fails there (blocked by the client). This adds up the failed requests to
// the hosts the page is told to block (and hosts under them), per cut site, and how many of them went to sites Mini's
// own list knows as trackers. Pure: counts only, from the host's memory, never stored. A request to a cut site that
// failed for another reason counts too, so the words say "didn't go through", never "blocked".
import type { OriginsResult } from "../webview";
import { ownerOf } from "./xrayOwners";
import { TRACKER_PURPOSES } from "./xrayTrackers";

export interface Stopped {
  /** Failed requests to the cut hosts since this page loaded. */
  total: number;
  /** Per cut site, most first; only sites with at least one. */
  sites: { site: string; count: number }[];
  /** Of `total`, those to sites Mini's list knows as ads, analytics, session recording or marketing. */
  trackers: number;
}

export const NO_STOPPED: Stopped = { total: 0, sites: [], trackers: 0 };

function hostOf(origin: string): string {
  try {
    const u = new URL(origin.replace(/^ws(s?):/i, "http$1:"));
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase().replace(/\.$/, "") : "";
  } catch { return ""; }
}

/** The cut host `host` falls under, as the engine matches it: the host itself or a host under it. Longest first. */
function cutOf(host: string, blocked: readonly string[]): string | undefined {
  let best: string | undefined;
  for (const b of blocked) if ((host === b || host.endsWith(`.${b}`)) && (!best || b.length > best.length)) best = b;
  return best;
}

/** The failed requests to the hosts in `blocked` (what the page was told to block), per cut site. */
export function stoppedOf(r: OriginsResult | null | undefined, blocked: readonly string[]): Stopped {
  if (!r || !blocked.length) return NO_STOPPED;
  const list = blocked.map((b) => b.toLowerCase());
  const by = new Map<string, number>();
  for (const o of r.origins) {
    if (!(o.failed > 0)) continue;
    const site = cutOf(hostOf(o.origin), list);
    if (site) by.set(site, (by.get(site) ?? 0) + o.failed);
  }
  const sites = [...by].map(([site, count]) => ({ site, count })).sort((a, b) => b.count - a.count || a.site.localeCompare(b.site));
  const total = sites.reduce((n, s) => n + s.count, 0);
  const trackers = sites.reduce((n, s) => {
    const o = ownerOf(s.site);
    return o && TRACKER_PURPOSES.includes(o.purpose) ? n + s.count : n;
  }, 0);
  return { total, sites, trackers };
}

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

/** The panel's line under the cut list: "14 requests to cut sites didn't go through on this page, 11 of them to sites
 *  Mini knows as trackers." Empty when none did. */
export function stoppedLine(s: Stopped): string {
  if (!s.total) return "";
  const tr = s.trackers === 0 ? "" : s.trackers === s.total ? (s.sites.length === 1 ? ", to a site Mini knows as a tracker" : ", all to sites Mini knows as trackers") : `, ${s.trackers} of them to sites Mini knows as trackers`;
  return `${requests(s.total)} to ${s.sites.length === 1 ? "a cut site" : "cut sites"} didn't go through on this page${tr}.`;
}

/** A cut row's count title: "7 requests to doubleclick.net didn't go through on this page". */
export const stoppedTitle = (site: string, n: number): string => `${requests(n)} to ${site} didn't go through on this page`;

/** The address field mark's added words: ", 14 requests to them didn't go through on this page". */
export const stoppedMarkPart = (n: number): string => (n > 0 ? `, ${requests(n)} to them didn't go through on this page` : "");
