// Labs: X-ray, the shield's quick view (BRW-20, browse.html#xray: "the shield is the quiet version that stays in the
// address", "shield counts cover daily use"). Pressing the address field's shield opens a small view instead of the
// whole of site information: how many of this page's requests to the cut sites didn't go through, by kind ("Ads 5 ·
// doubleclick.net, adnxs.com"), how many sites are cut here, and one switch that turns the cuts off for this site only
// (the same pause as site information's Pause cuts), with Reload on the person's press. Pure words and grouping, from
// the counts core/xrayStopped.ts already makes. Sites and counts only, never an address.
import { LAYER_NAMES } from "./xrayLayers";
import { ownerOf } from "./xrayOwners";
import type { Stopped } from "./xrayStopped";

/** The popover's name, and the words the shield ends with. */
export const QUICK_LABEL = "Cuts on this page";
/** Sites named on a kind's line before "and N more". */
export const QUICK_SITES = 2;
/** Name used for cut sites Mini's bundled list doesn't know. */
export const UNKNOWN_KIND = "Sites Mini doesn't know";

/** One kind of cut site with the requests to it that didn't go through on this page. */
export interface QuickKind {
  name: string;
  count: number;
  /** Most first. */
  sites: string[];
}

/** The stopped requests folded by what Mini's list says each cut site is for: most first, unknown sites last. */
export function stoppedKinds(s: Stopped): QuickKind[] {
  const by = new Map<string, QuickKind>();
  for (const { site, count } of s.sites) {
    const o = ownerOf(site);
    const name = o ? LAYER_NAMES[o.purpose] : UNKNOWN_KIND;
    const k = by.get(name) ?? { name, count: 0, sites: [] };
    k.count += count;
    k.sites.push(site);
    by.set(name, k);
  }
  const unknownLast = (k: QuickKind) => (k.name === UNKNOWN_KIND ? 1 : 0);
  return [...by.values()].sort((a, b) => unknownLast(a) - unknownLast(b) || b.count - a.count || a.name.localeCompare(b.name));
}

/** "doubleclick.net, adnxs.com and 2 more". */
export function kindSites(k: QuickKind): string {
  const shown = k.sites.slice(0, QUICK_SITES).join(", ");
  const more = k.sites.length - QUICK_SITES;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

/** A kind's line, read in words: "Ads: 5 requests, to doubleclick.net and adnxs.com". */
export function kindWords(k: QuickKind): string {
  const shown = k.sites.slice(0, QUICK_SITES);
  const more = k.sites.length - QUICK_SITES;
  const list = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length === 2 ? `${shown[0]} and ${shown[1]}` : shown.join("");
  return `${k.name}: ${requests(k.count)}, to ${list}`;
}

/** The view's first line. While the cuts are off, it says so; otherwise what didn't go through on this page. */
export function quickHead(s: Stopped, page: string, cutsOff: boolean): string {
  if (cutsOff) return `Cuts are off on ${page}, so its pages can load from the cut sites.`;
  if (!s.total) return "No requests to the cut sites on this page so far.";
  return `${requests(s.total)} to cut sites didn't go through on this page.`;
}

/** "3 sites cut here, 1 of them on every site." */
export function cutsLine(here: number, everywhereN: number): string {
  const n = here + everywhereN;
  const all = everywhereN === 0 ? "" : everywhereN === n ? (n === 1 ? ", on every site" : ", all on every site") : `, ${everywhereN} of them on every site`;
  return `${n} ${n === 1 ? "site" : "sites"} cut here${all}.`;
}

/** The switch's words. Ticked while the cuts hold for this page's site. */
export const toggleLabel = (page: string): string => `Cuts on for ${page}`;
export const TOGGLE_SUB = "Turning this off lets this site's pages load from the cut sites again. The list stays.";

/** What the person's press did, and what is left for them to do. */
export type QuickChange = "off" | "on";
export function changeNote(c: QuickChange): string {
  return c === "off"
    ? "Turned off for this site only. Reload to load this page with the cut sites."
    : "Cuts are on again. Reload to see this page without the cut sites.";
}

/** Why the switch can't be used here. */
export const OUTSIDE_NOTE = "Turned off from a regular tab. Turn it back on there.";
export const CANT_CUT_NOTE = "This computer's engine can't cut sites yet.";
export const READ_FAILED = "Couldn't read this page's requests just now.";
export const READ_UNSUPPORTED = "This page's engine can't count its requests.";
export const READING = "Reading this page's requests…";
