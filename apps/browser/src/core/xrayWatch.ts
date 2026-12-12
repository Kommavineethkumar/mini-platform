// Labs: X-ray (browse.html#xray), Watch: the hub's "you see who the page is quietly talking to". Site information reads a
// page's counts once when it opens, so a page that keeps sending after it loaded (beacons, a chat widget that wakes up,
// an ad that refreshes) looks finished. Watch reads the same counts again every few seconds while site information stays
// open, and this compares each read with the one taken at the press: which sites are new, and how many more requests
// went to each. Pure. Nothing is stored or sent, and it only reads what the engine already counts (CONTRACT `origins`).
// Round sixty-five: when each new site first turned up, so the person sees the order the page reached out in. The time is
// noted at the read that first found it (every 2 seconds, so "about"), shown on its row and its thread, and carried into
// Copy report while watching. Only the site and the seconds; kept in memory for the watch and dropped when it stops.
// Round sixty-seven: what a watch saw is kept once it stops (a second press, the 10 minute limit, a failed read, or site
// information closing), so a long watch is not lost the moment it ends. `KeptWatch` is that summary: how long it watched,
// what changed and when each new site turned up, for the same document only. The panel says "Watched for 3 minutes: ...",
// keeps the rows' marks and puts it in Copy report, until Clear, Watch again, a new page load, the tab closing or the
// switch going off (xrayWatchKept.ts). In memory only, never stored or sent.
import type { Xray } from "./xray";
import { ownerNote } from "./xrayOwners";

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

/** When each new site first turned up: milliseconds after the watch began (or after the page loaded again). */
export type FirstSeen = Readonly<Record<string, number>>;

/** Adds the sites first found at this read, at `at` ms in; the same object when nothing is new, so a render can skip. */
export function noteFirstSeen(seen: FirstSeen, d: WatchDelta, at: number): FirstSeen {
  const fresh = d.fresh.filter((s) => seen[s] === undefined);
  if (!fresh.length) return seen;
  const next: Record<string, number> = { ...seen };
  for (const s of fresh) next[s] = Math.max(0, at);
  return next;
}

const unit = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "4 seconds", "1 minute 12 seconds", "2 minutes". */
export function afterWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return unit(s, "second");
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${unit(m, "minute")} ${unit(rest, "second")}` : unit(m, "minute");
}

/** A short clock for a row: "0:04", "1:12". */
export function watchClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** When the first of these sites turned up, or undefined when none is noted. */
export function firstSeenOf(seen: FirstSeen, sites: readonly string[]): number | undefined {
  let first: number | undefined;
  for (const s of sites) {
    const at = seen[s];
    if (at !== undefined && (first === undefined || at < first)) first = at;
  }
  return first;
}

/** What a row or a thread shows while watching: new (with when) when every one of its sites is new, else "+N". */
export type WatchMarkOf = { kind: "new"; text: string; title: string; heard: string } | { kind: "grew"; text: string; title: string; heard: string };

export function watchMarkOf(d: WatchDelta | null, seen: FirstSeen, sites: readonly string[]): WatchMarkOf | null {
  if (!d) return null;
  if (sites.length && sites.every((s) => d.fresh.includes(s))) {
    const at = firstSeenOf(seen, sites);
    if (at === undefined) return { kind: "new", text: "new", title: "New since you started watching", heard: "new since you started watching" };
    const after = afterWords(at);
    return { kind: "new", text: `new ${watchClock(at)}`, title: `First reached about ${after} after you started watching`, heard: `new, first reached about ${after} after you started watching` };
  }
  const n = grewFor(d, sites);
  if (n <= 0) return null;
  const more = `${n} more ${n === 1 ? "request" : "requests"}`;
  return { kind: "grew", text: `+${n}`, title: `${more} since you started watching`, heard: `${more} since you started watching` };
}

/** The watch as Copy report gives it, while watching. */
export interface ReportWatch {
  /** How long it has watched since it began, or since the page loaded again. */
  forMs: number;
  delta: WatchDelta;
  seen: FirstSeen;
  /** The page loaded again while watching, so the counts start from then. */
  restarted: boolean;
  /** The watch has stopped, and this is what it saw (round sixty-seven). */
  stopped?: boolean;
}

/** What a watch saw, kept after it stops: for this page view and document only. */
export interface KeptWatch extends ReportWatch {
  /** The page view it watched. */
  wvId: string;
  /** The document it watched (`origins` `since`); a new load drops it. */
  since: number;
}

/** The summary kept when a watch stops. */
export function keptWatchOf(w: { wvId: string; since: number; forMs: number; delta: WatchDelta; seen: FirstSeen; restarted: boolean }): KeptWatch {
  return { wvId: w.wvId, since: w.since, forMs: Math.max(0, w.forMs), delta: w.delta, seen: w.seen, restarted: w.restarted, stopped: true };
}

/** Whether a kept summary still belongs to what the panel shows: the same page view and the same document. */
export const keptFits = (k: KeptWatch | undefined, wvId: string, since: number | undefined): k is KeptWatch => !!k && k.wvId === wvId && since !== undefined && k.since === since;

/** The line once a watch stops: "Watched for 3 minutes: 2 new sites and 41 more requests." */
export function watchedLine(k: Pick<ReportWatch, "forMs" | "delta">): string {
  const rest = watchLine(k.delta).replace(/^Watching: /, "").replace(/ since you started\.$/, ".");
  return `Watched for ${afterWords(k.forMs)}: ${rest}`;
}

/** The Clear button beside it. */
export const WATCHED_CLEAR = "Clear";
export const WATCHED_CLEAR_TITLE = "Forget what this watch saw. Nothing else changes.";

const named = (site: string) => (ownerNote(site) ? `${site} (${ownerNote(site)})` : site);

/** The report's Watching part: how long, what changed, the new sites in the order they turned up, and the busier ones. */
export function watchReportLines(w: ReportWatch): string[] {
  const d = w.delta;
  const out = [`${w.stopped ? "Watched" : "Watching"}, for ${afterWords(w.forMs)}${w.restarted ? " since the page loaded again" : ""}${w.stopped ? ", then stopped" : ""}`];
  out.push(watchLine(d).replace(/^Watching: (.)/, (_m, c: string) => c.toUpperCase()).replace(/ since you started\.$/, " while watching."));
  if (d.fresh.length) {
    out.push("New sites, in the order they turned up:");
    const order = [...d.fresh].sort((a, b) => (w.seen[a] ?? Number.MAX_SAFE_INTEGER) - (w.seen[b] ?? Number.MAX_SAFE_INTEGER));
    for (const s of order) {
      const at = w.seen[s];
      out.push(`- ${named(s)}${at === undefined ? "" : `: about ${afterWords(at)} in`}, ${d.grew[s] ?? 0} ${(d.grew[s] ?? 0) === 1 ? "request" : "requests"}`);
    }
  }
  const busier = Object.entries(d.grew).filter(([s]) => !d.fresh.includes(s)).sort((a, b) => b[1] - a[1]);
  if (busier.length) {
    out.push("More requests to sites it had already reached:");
    for (const [s, n] of busier) out.push(`- ${named(s)}: ${n} more`);
  }
  return out;
}
