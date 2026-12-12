// Labs: X-ray (browse.html#xray), Watch: the hub's "you see who the page is quietly talking to". Site information reads a
// page's counts once when it opens, so a page that keeps sending after it loaded (beacons, a chat widget that wakes up,
// an ad that refreshes) looks finished. Watch reads the same counts again every few seconds while site information stays
// open, and this compares each read with the one taken at the press: which sites are new, and how many more requests
// went to each. Pure. Nothing is stored or sent, and it only reads what the engine already counts (CONTRACT `origins`).
import type { Xray } from "./xray";

/** How often a watch reads the counts again. */
export const WATCH_MS = 2000;
/** A watch stops by itself after this long, so a forgotten panel doesn't keep reading. */
export const WATCH_FOR_MS = 10 * 60_000;

/** The counts at the press, and the document they belong to. */
export interface WatchBase { since: number; counts: Record<string, number> }

/** What changed since the press: sites reached for the first time, more requests per site, and the total added. */
export interface WatchDelta { fresh: string[]; grew: Record<string, number>; added: number }

export function watchBase(x: Xray, since: number): WatchBase {
  return { since, counts: Object.fromEntries(x.sites.map((s) => [s.site, s.count])) };
}

/** Sites reached since the press, in the order the list shows them, and how many more requests each got. */
export function watchDelta(base: WatchBase, now: Xray): WatchDelta {
  const fresh: string[] = [];
  const grew: Record<string, number> = {};
  let added = 0;
  for (const s of now.sites) {
    const before = base.counts[s.site];
    const more = s.count - (before ?? 0);
    if (before === undefined) fresh.push(s.site);
    if (more > 0) { grew[s.site] = more; added += more; }
  }
  return { fresh, grew, added };
}

/** How many more requests a group of sites got (a company's row). */
export function grewFor(d: WatchDelta | null, sites: readonly string[]): number {
  if (!d) return 0;
  return sites.reduce((n, s) => n + (d.grew[s] ?? 0), 0);
}

const list = (xs: readonly string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The line under Watch: "Watching: 2 new sites and 41 more requests since you started." */
export function watchLine(d: WatchDelta): string {
  if (!d.added && !d.fresh.length) return "Watching: nothing new since you started.";
  const sites = d.fresh.length ? `${d.fresh.length} new ${d.fresh.length === 1 ? "site" : "sites"} and ` : "";
  return `Watching: ${sites}${d.added} more ${d.added === 1 ? "request" : "requests"} since you started.`;
}

/** What a screen reader hears, only when a new site turns up: "New since you started watching: hotjar.com and tiktok.com." */
export function watchHeard(d: WatchDelta | null): string {
  if (!d?.fresh.length) return "";
  const shown = d.fresh.slice(0, 3);
  const rest = d.fresh.length - shown.length;
  return `New since you started watching: ${rest > 0 ? `${shown.join(", ")} and ${rest} more` : list(shown)}.`;
}

/** Why a watch stopped by itself. */
export const WATCH_RELOADED = "This page loaded again, so the counts started over from here.";
export const WATCH_TIMED_OUT = "Stopped watching after 10 minutes.";
export const WATCH_FAILED = "Couldn't keep counting just now, so watching stopped.";
export const WATCH_LABEL = "Watch";
export const WATCH_TITLE = "Keep counting while this stays open, to see who the page talks to after it loaded. Nothing is kept.";
