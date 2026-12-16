// Palette quicklinks (P5): the core setting `palette.quicklinks` is a list of `{title, url, icon?}`. A `{query}` in the
// URL is replaced with what the person typed after the title, URL-encoded ("Docs mini sdk" → …?q=mini%20sdk). Pure.
// The host checks a write with the same limits (crates/mini-host/src/quicklinks.rs).

export interface Quicklink { title: string; url: string; icon?: string }
export interface QuicklinkMatch { link: Quicklink; query: string; url: string; needsQuery: boolean; score: number }

export const QUICKLINKS_KEY = "palette.quicklinks";
const MAX = 50;
/** The longest name kept, in characters. */
export const QUICKLINK_TITLE_MAX = 80;
/** The longest address kept (the host refuses longer ones). */
export const QUICKLINK_URL_MAX = 2048;

/** Only web and mail links: no `javascript:`, `data:`, `file:` or app-internal schemes. */
export function safeUrl(url: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(url.trim());
}

/** Keep the well-formed entries of a stored setting (anything else is dropped, never thrown). */
export function parseQuicklinks(raw: unknown): Quicklink[] {
  if (!Array.isArray(raw)) return [];
  const out: Quicklink[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const { title, url, icon } = x as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim() || typeof url !== "string" || !safeUrl(url) || url.trim().length > QUICKLINK_URL_MAX) continue;
    out.push({ title: title.trim().slice(0, QUICKLINK_TITLE_MAX), url: url.trim(), ...(typeof icon === "string" && icon.trim() && icon.trim().length <= 64 ? { icon: icon.trim() } : {}) });
    if (out.length >= MAX) break;
  }
  return out;
}

export const hasQuery = (url: string) => url.includes("{query}");

/** Fill `{query}` (every occurrence) with the URL-encoded query. */
export function expandQuicklink(url: string, query: string): string {
  return url.split("{query}").join(encodeURIComponent(query.trim()));
}

const low = (s: string) => s.toLowerCase();

/**
 * Quicklinks for what the person typed, best first. "gh mini" matches a link titled "GH" (query "mini") and one titled
 * "GitHub" (the first word is a prefix of the title); "hub" matches "GitHub" with no query.
 */
export function matchQuicklinks(links: readonly Quicklink[], q: string): QuicklinkMatch[] {
  const s = q.trim();
  if (!s) return [];
  const ls = low(s);
  const [first = "", ...rest] = s.split(/\s+/);
  const out: QuicklinkMatch[] = [];
  for (const link of links) {
    const t = low(link.title);
    let query: string | null = null, score = 0;
    if (ls === t) { query = ""; score = 100; }
    else if (ls.startsWith(`${t} `)) { query = s.slice(link.title.length).trim(); score = 90; }
    else if (t.startsWith(low(first))) { query = rest.join(" "); score = 70 - (t.length - first.length); }
    else if (!rest.length && t.includes(ls)) { query = ""; score = 40; }
    if (query === null) continue;
    const needsQuery = hasQuery(link.url);
    // A link without {query} only matches its own name, never a name plus extra words.
    if (!needsQuery && query) continue;
    out.push({ link, query, needsQuery, url: expandQuicklink(link.url, query), score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 6);
}
