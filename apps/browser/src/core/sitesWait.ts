// Sites that wait while you focus (Labs, Mini's own `labs.siteswait`, off by default): which page waits for the end of the person's
// focus block, and where Back leads. Pure; sitesWait.ts holds the state and sitesWaitLive.ts acts on it. Focus owns the block and the
// list (apps/focus/src/waitingSites.ts). It is the person's own choice and no lock, so a page is covered and never refused.

/** The running block, as Focus tells it. */
export interface Block { startedAt: number; until: number; title: string; sites: string[] }
/** What was opened anyway during one block: site → until when. */
export interface Opened { block: number; until: Record<string, number> }
export interface Wait { site: string; startedAt: number; until: number; title: string }

/** How long "Open it anyway" lasts. */
export const ANYWAY_MIN = 5;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function parseBlock(answer: unknown): Block | null {
  const o = rec(rec(answer).waits);
  const sites = Array.isArray(o.sites) ? o.sites.filter((s): s is string => typeof s === "string" && !!s) : [];
  if (typeof o.startedAt !== "number" || typeof o.until !== "number" || !sites.length) return null;
  return { startedAt: o.startedAt, until: o.until, title: typeof o.title === "string" ? o.title.trim() : "", sites };
}

export function parseOpened(v: unknown): Opened | null {
  const o = rec(v);
  if (typeof o.block !== "number") return null;
  return { block: o.block, until: Object.fromEntries(Object.entries(rec(o.until)).filter((e): e is [string, number] => typeof e[1] === "number")) };
}

const bare = (host: string) => host.replace(/\.$/, "");

/**
 * The site on the list a page belongs to, or null. A site is its whole domain: `example.com` takes in `www.` and every other name
 * under it, never a name that only ends the same (`notexample.com`). A site with a port is that port alone.
 */
export function siteWaiting(sites: readonly string[], url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = bare(u.hostname), port = u.port || (u.protocol === "https:" ? "443" : "80");
  for (const site of sites) {
    let s: URL;
    try { s = new URL(`http://${site}`); } catch { continue; }
    const name = bare(s.hostname);
    if ((host === name || host.endsWith(`.${name}`)) && (!s.port || s.port === port)) return site;
  }
  return null;
}

/** Whether a tab waits now. An agent's tab never does: its work goes on. */
export function waitOf(tab: { url: string; agent?: boolean } | null | undefined, block: Block | null, opened: Opened | null, now: number): Wait | null {
  if (!tab || tab.agent || !block || now >= block.until) return null;
  const site = siteWaiting(block.sites, tab.url);
  if (!site || (opened?.block === block.startedAt && (opened.until[site] ?? 0) > now)) return null;
  return { site, startedAt: block.startedAt, until: block.until, title: block.title };
}

/** When the answer above changes next by itself: the block's end, or a site opened anyway that waits again. */
export function nextChange(block: Block | null, opened: Opened | null, now: number): number | null {
  if (!block || now >= block.until) return null;
  const opens = opened?.block === block.startedAt ? Object.values(opened.until).filter((t) => t > now) : [];
  return Math.min(block.until, ...opens);
}

/** The site opened for a few minutes, beside the others opened in this block. */
export function openAnyway(opened: Opened | null, wait: Wait, now: number): Opened {
  const had = opened?.block === wait.startedAt ? opened.until : {};
  return { block: wait.startedAt, until: { ...had, [wait.site]: now + ANYWAY_MIN * 60_000 } };
}

// ------------------------------------------------------------------ the way back

/** A page the person was on. */
export interface Spot { tabId: string; url: string; title: string }
const SPOTS = 12;

/** The pages the person was on, newest last. A page that only got its title is the same one, and one whose title is dropped as it is
 *  left keeps the name it had. */
export function withSpot(spots: readonly Spot[], s: Spot): Spot[] {
  const same = (x: Spot) => x.tabId === s.tabId && x.url === s.url;
  return [...spots.filter((x) => !same(x)), s.title ? s : { ...s, title: spots.find(same)?.title ?? "" }].slice(-SPOTS);
}

/**
 * What to go back to: the last page the person was on that does not wait and is still there. One in another tab counts while that
 * tab still shows a page that is fine; one earlier in this same tab can be gone back to.
 */
export function backTo(spots: readonly Spot[], here: string, open: readonly { id: string; url: string; title: string }[], fine: (url: string) => boolean): { spot: Spot; how: "tab" | "page" } | null {
  for (const s of [...spots].reverse()) {
    if (s.tabId === here) { if (fine(s.url)) return { spot: s, how: "page" }; continue; }
    const t = open.find((x) => x.id === s.tabId);
    if (t && fine(t.url)) return { spot: { tabId: t.id, url: t.url, title: t.title || (t.url === s.url ? s.title : "") }, how: "tab" };
  }
  return null;
}
