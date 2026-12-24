// Following a page that lists its posts, check after check: which of the headlines are new, and how often to look. A page says less than
// a feed does (often no date, no lasting id), and it can change its whole look overnight, so this is careful about what counts as new.
import type { ParsedPost } from "./feed";
import type { StoredPost, StoredSite } from "./store";
import { addressKey } from "./url";

const HOUR = 3_600_000, DAY = 24 * HOUR;

/** What a page is asked with: a page, and nothing meant for other apps. */
export const ACCEPT_PAGE = "text/html, application/xhtml+xml;q=0.9, */*;q=0.5";
/** Checks in a row without a list of posts before the person is told. One may be an error page or a site at work. */
export const LOST_AFTER = 3;
/** Undated posts taken as new when most of the list is. */
const NEW_AT_MOST = 3;

/** How long to leave a page alone: an hour, three when nothing came for two days, six after two weeks. A whole page is more to send than a feed. */
export function pageRest(site: Pick<StoredSite, "newAt" | "addedAt">, now: number): number {
  const quiet = now - (site.newAt ?? site.addedAt);
  return quiet < 2 * DAY ? HOUR : quiet < 14 * DAY ? 3 * HOUR : 6 * HOUR;
}

export interface PageNews {
  /** Listed posts that are kept already at another address: the site moved them. */
  moved: Map<string, StoredPost>;
  /** Posts not seen before that go under the site, not under New. */
  quiet: Set<string>;
}

/**
 * Looks at one check's list beside what is kept. When most of the list is new at once, the page was probably rebuilt or shows another
 * list now: a headline kept already is then the same post at a new address, and of the others only those dated since the last good
 * check, and three without a date, count as new.
 */
export function pageNews(listed: readonly ParsedPost[], kept: readonly StoredPost[], o: { okAt?: number }): PageNews {
  const out: PageNews = { moved: new Map(), quiet: new Set() };
  if (!kept.length) return out;
  const ids = new Set(kept.map((p) => p.id)), addresses = new Set(kept.map((p) => addressKey(p.url)));
  const isKept = (p: ParsedPost) => ids.has(p.id) || addresses.has(addressKey(p.url));
  const unseen = listed.filter((p) => !isKept(p));
  const here = new Set(listed.flatMap((p) => [p.id, addressKey(p.url)]));
  const gone = kept.filter((p) => !here.has(p.id) && !here.has(addressKey(p.url)));

  if (unseen.length >= 4 && unseen.length >= listed.length * 0.6) {
    const times = new Map<string, number>(), byTitle = new Map<string, StoredPost | null>();
    for (const p of listed) times.set(p.title, (times.get(p.title) ?? 0) + 1);
    for (const p of gone) byTitle.set(p.title, byTitle.has(p.title) ? null : p);
    let taken = 0;
    for (const p of unseen) {
      const same = times.get(p.title) === 1 ? byTitle.get(p.title) : undefined;
      if (same) out.moved.set(p.id, same);
      // A date without a time is the start of its day.
      else if (p.at !== undefined ? p.at < (o.okAt ?? 0) - DAY : ++taken > NEW_AT_MOST) out.quiet.add(p.id);
    }
    return out;
  }
  // A post without a date that shows up under all the known ones was there before: something above it went away. On a page that only
  // grows, nothing goes away, and the end is where its new posts are.
  if (gone.length) {
    let last = listed.length - 1;
    while (last >= 0 && !isKept(listed[last] as ParsedPost)) last--;
    for (const p of listed.slice(last + 1)) if (p.at === undefined && last >= 0) out.quiet.add(p.id);
  }
  return out;
}
