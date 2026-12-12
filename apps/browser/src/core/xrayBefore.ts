// Labs: X-ray (browse.html#xray), what a cut saved: the hub's "evidence rather than a blocked count", and the "bytes
// saved" every round from forty-seven on left open. Each time site information reads a page's request log (the read
// Scripts by layer already makes, CONTRACT `network`), it keeps a short note of that load in memory: the requests and
// sizes per other site, the page's totals, and which sites the page was told to block. When a later load of the same
// page in the same tab runs with sites cut that were not cut before, the panel compares the two: what the newly cut sites
// sent on the load before the cut, what they sent this time, and the whole page's requests and size on both loads. Sites,
// counts and sizes only; the page's address is used only to tell loads of the same page apart and is never shown. Pure:
// nothing is read, kept, cut or sent here, and nothing reaches the Agent.
import { siteOfOrigin } from "./xray";
import { sizeWords } from "./xrayLayers";
import type { NetworkEntry } from "../webview";

/** What one site sent on one load: requests that went through, the bytes of those with a size, and how many had none. */
export interface SiteLoad { requests: number; bytes: number; unsized: number }

/** A note of one load of a page, as far as one read of the engine's log saw it. */
export interface LoadShot {
  /** The page's site ("news.test"). */
  page: string;
  /** The page's address without its fragment, only to tell loads of the same page apart. Never shown. */
  address: string;
  /** When this load's counts began (`origins` `since`): one value per load. */
  since: number;
  /** The hosts this load was told to block when it was first read, sorted. */
  blocked: readonly string[];
  /** The whole page, its own site included. */
  all: SiteLoad;
  /** Each other site. */
  sites: Readonly<Record<string, SiteLoad>>;
  /** The engine's log may have rolled past the start of this load. */
  partial: boolean;
}

/** What the cut changed, between the last load before it and this one. */
export interface CutSaved {
  /** The page's site. */
  page: string;
  /** Sites cut since the load before that sent something on it, most bytes first, with what they sent each time. */
  sites: { site: string; before: SiteLoad; now: SiteLoad }[];
  /** The newly cut sites added up, before and now. */
  before: SiteLoad;
  now: SiteLoad;
  /** The whole page on each load. */
  allBefore: SiteLoad;
  allNow: SiteLoad;
  /** Either read may have missed the start of its load. */
  partial: boolean;
}

/** How many entries one read of the log returns (the same read as Scripts by layer). */
const LOG_READ = 500;
const NONE: SiteLoad = { requests: 0, bytes: 0, unsized: 0 };

/** The page's address as a key: no fragment, since a fragment is the same load. "" when it is not a web address. */
export function addressKey(url: string | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return `${u.origin}${u.pathname}${u.search}`;
  } catch { return ""; }
}

const add = (s: SiteLoad, bytes: number | undefined): SiteLoad =>
  typeof bytes === "number" && bytes > 0 ? { ...s, requests: s.requests + 1, bytes: s.bytes + bytes } : { ...s, requests: s.requests + 1, unsized: s.unsized + 1 };

/** One load, from one read of the engine's log: requests since `since` that went through, per other site and in all. */
export function loadShotOf(entries: readonly NetworkEntry[], at: { page: string; address: string; since: number; blocked: readonly string[] }): LoadShot {
  const inWindow = entries.filter((e) => e.ts >= at.since);
  let all = NONE;
  const sites: Record<string, SiteLoad> = {};
  for (const e of inWindow) {
    if (e.failed) continue;
    const site = siteOfOrigin(e.url);
    if (!site) continue;
    all = add(all, e.bytes);
    if (site !== at.page) sites[site] = add(sites[site] ?? NONE, e.bytes);
  }
  const partial = entries.length >= LOG_READ && inWindow.length === entries.length;
  return { page: at.page, address: at.address, since: at.since, blocked: [...at.blocked].sort(), all, sites, partial };
}

/** Hosts blocked now that were not on the load before. */
export const newlyCut = (before: readonly string[], now: readonly string[]): string[] => now.filter((h) => !before.includes(h));

const under = (site: string, hosts: readonly string[]) => hosts.some((h) => site === h || site.endsWith(`.${h}`));

/**
 * The note to keep after reading `now`, and whether to compare. A first read, another page or a load with no new cuts
 * becomes the note. A second read of the same load keeps the cuts it was first read under (a cut made while it was open
 * did not shape what it had already loaded) with the newer figures. A later load with sites newly cut keeps the old note,
 * so each read of it, and of later loads under the same cuts, compares with the last load before the cut.
 */
export function stepLoads(base: LoadShot | null, now: LoadShot): { base: LoadShot; compare: boolean } {
  if (!base || base.page !== now.page || base.address !== now.address || !now.address) return { base: now, compare: false };
  if (base.since === now.since) return { base: { ...now, blocked: base.blocked }, compare: false };
  if (newlyCut(base.blocked, now.blocked).length) return { base, compare: true };
  return { base: now, compare: false };
}

const plus = (a: SiteLoad, b: SiteLoad): SiteLoad => ({ requests: a.requests + b.requests, bytes: a.bytes + b.bytes, unsized: a.unsized + b.unsized });

/** What the cut changed between `base` (the last load before it) and `now`, or null when there is nothing to compare:
 *  not the same page, the same load, no new cuts, or the newly cut sites sent nothing Mini saw on the load before. */
export function savedOf(base: LoadShot | null, now: LoadShot): CutSaved | null {
  if (!base || base.page !== now.page || base.address !== now.address || !now.address || base.since === now.since) return null;
  const cut = newlyCut(base.blocked, now.blocked);
  if (!cut.length) return null;
  const names = new Set([...Object.keys(base.sites), ...Object.keys(now.sites)].filter((s) => under(s, cut)));
  const sites = [...names]
    .map((site) => ({ site, before: base.sites[site] ?? NONE, now: now.sites[site] ?? NONE }))
    .filter((s) => s.before.requests > 0)
    .sort((a, b) => b.before.bytes - a.before.bytes || b.before.requests - a.before.requests || a.site.localeCompare(b.site));
  if (!sites.length) return null;
  return {
    page: now.page,
    sites,
    before: sites.reduce((n, s) => plus(n, s.before), NONE),
    now: sites.reduce((n, s) => plus(n, s.now), NONE),
    allBefore: base.all,
    allNow: now.all,
    partial: base.partial || now.partial,
  };
}

// ---- Words.

export const SAVED_TITLE = "What your cut changed";
export const SAVED_NOTE = "Compared with this tab's last load of this page before the cut, as far as Mini read each load. Pages change between loads, so take this as a guide. Only sites, counts and sizes, in memory and not kept.";
export const SAVED_PARTIAL = "Mini read only the newest requests of each load, so some early ones may be missing.";

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;

/** "12 requests, 410 kB", "12 requests, over 410 kB" when some had no size, or "12 requests" with no size at all. */
export function loadFigures(s: SiteLoad): string {
  if (!s.requests) return "nothing";
  if (!s.bytes) return requests(s.requests);
  return `${requests(s.requests)}, ${s.unsized ? "over " : ""}${sizeWords(s.bytes)}`;
}

const join = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);

/** The headline: "doubleclick.net sent 12 requests, 410 kB on the load before your cut. This time it sent nothing." */
export function savedLine(s: CutSaved): string {
  const one = s.sites.length === 1;
  const who = one ? s.sites[0]?.site ?? "" : s.sites.length <= 3 ? join(s.sites.map((x) => x.site)) : `The ${s.sites.length} sites you cut`;
  const they = one ? "it" : "they";
  return `${who} sent ${loadFigures(s.before)} on the load before your cut. This time ${they} sent ${loadFigures(s.now)}.`;
}

/** The size the newly cut sites no longer sent, when both loads gave every request a size: "That's 410 kB less." */
export function savedLess(s: CutSaved): string {
  if (s.before.unsized || s.now.unsized) return "";
  const less = s.before.bytes - s.now.bytes;
  return less > 0 ? `That's ${sizeWords(less)} less from them.` : "";
}

/** The whole page on both loads: "Whole page: 80 requests, 2.1 MB before; 68 requests, 1.7 MB now." */
export const wholeLine = (s: CutSaved): string => `Whole page: ${loadFigures(s.allBefore)} before; ${loadFigures(s.allNow)} now.`;

/** One cut site's row: "8 requests, 300 kB before; nothing now". */
export const siteSavedFigures = (x: { before: SiteLoad; now: SiteLoad }): string => `${loadFigures(x.before)} before; ${loadFigures(x.now)} now`;

/** The same, as lines for Copy report and Save report. */
export function savedReportLines(s: CutSaved): string[] {
  const less = savedLess(s);
  const out = [SAVED_TITLE, `${savedLine(s)}${less ? ` ${less}` : ""}`, wholeLine(s)];
  if (s.sites.length > 1) for (const x of s.sites) out.push(`- ${x.site}: ${siteSavedFigures(x)}`);
  out.push("Compared with this tab's last load of this page before the cut. Pages change between loads.");
  if (s.partial) out.push(SAVED_PARTIAL);
  return out;
}
