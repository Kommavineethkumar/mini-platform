// Labs: X-ray (browse.html#xray), threads: "trackers become threads running to the companies on the right ... cut a
// thread to block it". The same company rows site information lists (core/xrayOwners.ts), drawn as threads from this page
// to each company or lone site, thicker the more requests went down it, marked when Mini's bundled list knows it as a
// tracker, and broken once it is cut. A thread is a control: its Cut cuts that company's sites on this site, on the
// person's press, through the existing cut path. Pure: this only says what to draw, which sites a press would cut and
// what the words say; nothing is fetched or kept.
import { ownerOf, PURPOSE_WORDS, type OwnerRow } from "./xrayOwners";
import { TRACKER_PURPOSES } from "./xrayTrackers";

/** Threads drawn before "Show all". */
export const THREADS_FIRST = 6;
/** Each thread's row, in CSS pixels; the drawing and the list of ends share it so each line meets its end. */
export const THREAD_ROW = 32;
/** The width of the drawn part between the page and the ends. */
export const THREAD_SPAN = 44;

/** tracker: Mini's list knows it for ads, analytics, session recording or marketing. own: the page's own company runs it. */
export type ThreadTone = "tracker" | "other" | "own";
/** live: nothing of it is cut here. part: some of its sites are. cut: all of them. */
export type ThreadState = "live" | "part" | "cut";

export interface Thread {
  key: string;
  name: string;
  /** What it is for, short: "ads", "analytics and more", or "" when Mini doesn't know. */
  short: string;
  count: number;
  /** Stroke width in pixels, 1 to 4, by its share of the busiest thread's requests. */
  width: number;
  tone: ThreadTone;
  state: ThreadState;
  sites: string[];
}

export interface Threads {
  threads: Thread[];
  /** Rows left out of `threads`, and their requests. */
  more: number;
  moreRequests: number;
  /** Rows in all, companies Mini knows among them, and rows whose every site is cut here. */
  total: number;
  companies: number;
  cut: number;
}

/** 1 to 4 px, in half pixels, so a busy thread reads heavier without one drowning the rest. */
export function threadWidth(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 1;
  return Math.round((1 + 3 * Math.sqrt(Math.min(1, count / max))) * 2) / 2;
}

function toneOf(r: OwnerRow): ThreadTone {
  if (r.sameOwner) return "own";
  return r.purposes.some((p) => TRACKER_PURPOSES.includes(p)) ? "tracker" : "other";
}

function shortOf(r: OwnerRow): string {
  if (!r.purposes.length) return "";
  const first = PURPOSE_WORDS[r.purposes[0]];
  return r.purposes.length > 1 ? `${first} and more` : first;
}

/** The rows as threads, in the list's own order (busiest first, the page's own company last). */
export function threadsOf(rows: readonly OwnerRow[], cut: readonly string[], all = false): Threads {
  const max = rows.reduce((m, r) => Math.max(m, r.count), 0);
  const shown = all ? rows : rows.slice(0, THREADS_FIRST);
  const rest = rows.slice(shown.length);
  const stateOf = (sites: string[]): ThreadState => {
    const n = sites.filter((s) => cut.includes(s)).length;
    return !n ? "live" : n === sites.length ? "cut" : "part";
  };
  const threads = shown.map((r): Thread => {
    const sites = r.sites.map((s) => s.site);
    return { key: r.known ? `c:${r.name}` : `s:${r.name}`, name: r.name, short: shortOf(r), count: r.count, width: threadWidth(r.count, max), tone: toneOf(r), state: stateOf(sites), sites };
  });
  return {
    threads,
    more: rest.length,
    moreRequests: rest.reduce((n, r) => n + r.count, 0),
    total: rows.length,
    companies: rows.filter((r) => r.known).length,
    cut: rows.filter((r) => stateOf(r.sites.map((s) => s.site)) === "cut").length,
  };
}

/** A thread's curve, from the page's side at the middle of the drawing to its own row's middle on the far side. */
export function threadPath(i: number, rows: number, span = THREAD_SPAN, row = THREAD_ROW): string {
  const y0 = (rows * row) / 2;
  const y1 = row * (i + 0.5);
  const c = span / 2;
  return `M0 ${y0} C ${c} ${y0}, ${c} ${y1}, ${span} ${y1}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The line over the drawing: "Threads to 4 companies and 3 other sites. 2 are cut here." */
export function threadsLine(t: Threads): string {
  if (!t.total) return "No threads to other sites so far";
  const alone = t.total - t.companies;
  const to = t.companies && alone
    ? `${plural(t.companies, "company", "companies")} and ${plural(alone, "other site", "other sites")}`
    : t.companies ? plural(t.companies, "company", "companies") : plural(alone, "other site", "other sites");
  const cut = t.cut ? ` ${t.cut === 1 ? "1 is" : `${t.cut} are`} cut here.` : "";
  return `Threads to ${to}.${cut}`;
}

/** The sites a thread's Cut would cut on this site: never the page's own site, never a site the page's own company runs,
 *  never one already cut here or on every site, and never one the person let through here. */
export function threadCutSites(thread: Thread, page: string, cut: readonly string[], letThrough: readonly string[] = []): string[] {
  if (!page || thread.tone === "own") return [];
  const pageOwner = ownerOf(page)?.company;
  return thread.sites.filter((site) => {
    if (site === page || cut.includes(site) || letThrough.includes(site)) return false;
    return !(pageOwner && ownerOf(site)?.company === pageOwner);
  });
}

const joinSites = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);

/** What a thread's Cut will do: "Pages of news.test load nothing more from doubleclick.net and google-analytics.com." */
export function threadCutTitle(thread: Thread, sites: readonly string[], page: string): string {
  const unknown = thread.tone === "other" && !thread.short ? " Mini doesn't know what this site is for, so this may break the page." : "";
  return `Pages of ${page} load nothing more from ${joinSites(sites)}.${unknown}`;
}

/** A thread's end, read aloud and as its tooltip: "Google, ads and more, 3 sites, 14 requests, cut here". */
export function threadLabel(thread: Thread): string {
  const what = thread.short ? `, ${thread.short}` : "";
  const sites = thread.sites.length > 1 ? `, ${thread.sites.length} sites` : "";
  const reqs = `, ${plural(thread.count, "request", "requests")}`;
  const state = thread.tone === "own" ? ", same owner as this site" : thread.state === "cut" ? ", cut here" : thread.state === "part" ? ", partly cut here" : "";
  return `${thread.name}${what}${sites}${reqs}${state}`;
}

/** The faint last row: "and 3 more, 12 requests". */
export function threadsMore(t: Threads): string {
  return t.more ? `and ${t.more} more, ${plural(t.moreRequests, "request", "requests")}` : "";
}
