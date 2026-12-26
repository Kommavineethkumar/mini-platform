// New posts of a site: which of the listed posts were not there before, and how that is said (docs/design/new-posts.md). Reading them is
// load.ts beside this and the words are words.ts; what a feed or a page lists comes from Articles' readers, so the two never disagree about what a post is. Pure.
import { describePost, type ParsedPost } from "../../../../articles/src/core/feed";
import { addressKey } from "../../../../articles/src/core/url";
import { isTracking } from "../../core/neverList";
import { clean, cut, watchUrl } from "../core/page";
import { DAY, type KnownPost, type PostBrief, type PostsFound } from "../core/types";
import { POSTS_TOLD } from "./words";

/** Posts remembered of one site. What a list shows now always stays. */
export const KNOWN_MAX = 300;
const NAME_MAX = 160, ADDRESS_MAX = 600;
/** Where nothing we know has a date: a post dated this long before the last good look was there already. */
const OLD = 3 * DAY;
/** Of a page whose list is another one all at once, at most this many posts without a date are taken for new. */
const NEW_AT_MOST = 3;
/** At most this many posts a site holds at the top of its list, whatever comes after them. */
const HELD_MAX = 3;

/** Often where a click came from, and now and then the post itself ("?ref=4711"): only with the same headline is it one post. */
const PERHAPS_TRACKING = /^(?:ref|referrer|source|src|from|via|cmp|cmpid|campaign|medium|ocid|smid|at_\w+)$/i;
/** The address by which a post is known again, without what only follows the reader. */
function placeOf(url: string, also?: RegExp): string {
  const key = addressKey(url), at = key.indexOf("?");
  if (at < 0) return key;
  const kept = key.slice(at + 1).split("&").filter((q) => { const name = q.split("=", 1)[0] ?? ""; return name && !isTracking(name) && !also?.test(name); });
  return `${key.slice(0, at)}${kept.length ? `?${kept.join("&")}` : ""}`;
}
const byName = (url: string, title: string): string => `${placeOf(url, PERHAPS_TRACKING)}\n${title}`;

const nameOf = (p: ParsedPost): string => cut(clean(p.title || describePost(p).title), NAME_MAX);
export const knownOf = (posts: readonly ParsedPost[]): KnownPost[] => posts.slice(0, KNOWN_MAX).map((p) => ({ id: p.id, url: p.url, title: nameOf(p), ...(p.at !== undefined ? { at: p.at } : {}), on: true as const }));
const brief = (p: ParsedPost): PostBrief => ({ title: nameOf(p), ...(p.url.length <= ADDRESS_MAX && watchUrl(p.url) ? { url: p.url } : {}) });

/**
 * What of `listed` is new beside what is `known`, newest first, and what to know from now on. Not new: another headline on a post we know,
 * a post whose address differs only in what follows the reader ("?utm_source=rss"), a post at another address (its old one is gone and the headline is the same), one that was away and came back, and an old one that only
 * now shows. `page`: the list was found on a page, which has fewer dates and no ids to go by. `okAt`: the last good look. `first`: this many are
 * from the first page, the rest from those behind it. `gap`: the list ends before it comes to what was known, so there may be more new ones behind it.
 */
export function newPosts(listed: readonly ParsedPost[], known: readonly KnownPost[], o: { page: boolean; okAt?: number; first?: number }): { fresh: ParsedPost[]; known: KnownPost[]; gap: boolean } {
  const keys = listed.map((p) => placeOf(p.url)), own = new Set(keys).size === keys.length;
  const ids = new Map(known.map((k) => [k.id, k])), places = new Map(known.map((k) => [placeOf(k.url), k])), named = new Map(known.map((k) => [byName(k.url, k.title), k]));
  // The same words at the same place on another day are another post: "Friday links", one a week.
  const sameDay = (p: ParsedPost, k: KnownPost | undefined) => (k && (p.at === undefined || k.at === undefined || Math.abs(p.at - k.at) <= DAY) ? k : undefined);
  // A show may give every episode the address of its own page: then an address says nothing.
  const had = (p: ParsedPost, i: number) => ids.get(p.id) ?? (own ? (places.get(keys[i] ?? "") ?? sameDay(p, named.get(byName(p.url, nameOf(p))))) : undefined);
  const here = new Set<KnownPost>(), seen: { k: KnownPost; i: number }[] = [], unseen: { p: ParsedPost; i: number }[] = [], first = o.first ?? listed.length;
  listed.forEach((p, i) => { const k = had(p, i); if (k) { here.add(k); seen.push({ k, i }); } else unseen.push({ p, i }); });

  const moved = movedOf(listed, unseen.map((u) => u.p), known.filter((k) => k.on), here);
  let rest = unseen.filter((u) => !moved.has(u.p));
  // Older than the oldest one that was listed: the list got longer, or was filled up at its end. A post put in with an earlier date is new.
  const dates = known.flatMap((k) => (k.on && k.at !== undefined ? [k.at] : [])), oldest = dates.length ? Math.min(...dates) : o.okAt === undefined ? undefined : o.okAt - OLD;
  rest = rest.filter(({ p }) => p.at === undefined || oldest === undefined || p.at >= oldest);
  const reached = moved.size > 0 || reachesBack(seen, unseen, known, here, o.okAt), joined = reached && first < listed.length;
  if (o.page || joined) {
    // Found again on a page behind the first one, it is the same list, however much is new on it.
    const turned = !joined && unseen.length >= 4 && unseen.length >= listed.length * 0.6;
    let undated = 0;
    if (turned) rest = rest.filter(({ p }) => p.at !== undefined || ++undated <= NEW_AT_MOST);
    // Without a date, and under all the ones we know while something above went away: it moved up from the page behind this one.
    else if (joined || known.some((k) => k.on && !here.has(k))) {
      const last = listed.reduce((at, p, i) => (had(p, i) || moved.has(p) ? i : at), -1);
      if (last >= 0) rest = rest.filter(({ p, i }) => p.at !== undefined || i < last);
    }
  }
  const fresh = rest.sort((a, b) => (a.p.at !== undefined && b.p.at !== undefined ? b.p.at - a.p.at : 0) || a.i - b.i).map((u) => u.p);
  // Only the first page is what the next look compares with.
  const now = knownOf(listed).map(({ on: _on, ...k }, i): KnownPost => (i < first ? { ...k, on: true } : k)), ofNow = new Set(now.map((k) => k.id)), gone = new Set(moved.values());
  const before = known.filter((k) => !here.has(k) && !gone.has(k) && !ofNow.has(k.id)).map(({ on: _on, ...k }) => k);
  return { fresh, known: [...now, ...before].slice(0, KNOWN_MAX), gap: fresh.length > 0 && unseen.length > 1 && !reached };
}

/** Does the list go back to what was known? Then nothing new lies behind its end. A post that the site holds at the top, or that stands last by its date, does not say so. */
function reachesBack(seen: readonly { k: KnownPost; i: number }[], unseen: readonly { p: ParsedPost }[], known: readonly KnownPost[], here: ReadonlySet<KnownPost>, okAt: number | undefined): boolean {
  if (seen.length) {
    const gone = known.filter((k) => k.on && !here.has(k)), newest = Math.max(...seen.map(({ k }) => k.at ?? Number.POSITIVE_INFINITY));
    const held = seen.length <= HELD_MAX && unseen.length > seen.length && gone.length > 0 && (seen.every(({ i }) => i < seen.length) || gone.filter((k) => k.at !== undefined && k.at > newest).length >= 3);
    if (!held) return true;
  }
  // Dated well before the last look, they were there then or never were on this list.
  const looked = okAt ?? Math.max(...known.map((k) => k.at ?? Number.NEGATIVE_INFINITY));
  return unseen.filter(({ p }) => p.at !== undefined && p.at < looked - DAY).length > 1;
}

/** The posts of one more page behind those that are read: a page moves on by one with each new post, and then begins with what the last one ended with. */
export function andMore(posts: readonly ParsedPost[], more: readonly ParsedPost[]): ParsedPost[] {
  const ids = new Set(posts.map((p) => p.id)), places = new Set(posts.map((p) => placeOf(p.url))), own = places.size === posts.length;
  return [...posts, ...more.filter((p) => { const at = placeOf(p.url), had = ids.has(p.id) || (own && places.has(at)); ids.add(p.id); places.add(at); return !had; })];
}

/**
 * Posts that only have another address now: the same headline, on the list once, whose old address left it. A headline that comes back
 * every week ("Friday links") is not one: there the old one slid off the end of the list, or its date is another.
 */
function movedOf(listed: readonly ParsedPost[], unseen: readonly ParsedPost[], on: readonly KnownPost[], here: ReadonlySet<KnownPost>): Map<ParsedPost, KnownPost> {
  const count = <T>(list: readonly T[], of: (v: T) => string) => list.reduce((m, v) => m.set(of(v), (m.get(of(v)) ?? 0) + 1), new Map<string, number>());
  const names = count(listed, nameOf), was = count(on, (k) => k.title);
  const gone = new Map(on.flatMap((k, i) => (!here.has(k) && was.get(k.title) === 1 ? [[k.title, { k, i }] as const] : [])));
  const pairs = unseen.flatMap((p) => { const name = nameOf(p), old = names.get(name) === 1 ? gone.get(name) : undefined; return old ? [{ p, ...old }] : []; });
  // Most of them at once: the site changed how its addresses look.
  const rebuilt = pairs.length >= 3 && pairs.length >= unseen.length / 2;
  const same = pairs.filter(({ p, k, i }) => rebuilt || (p.at !== undefined && k.at !== undefined ? Math.abs(p.at - k.at) <= DAY : i < on.length - unseen.length));
  return new Map(same.map(({ p, k }) => [p, k]));
}

/** What is told of new posts: how many, the first few by name, and whether there may be more. */
export const foundOf = (fresh: readonly ParsedPost[], more = false): PostsFound | undefined => (fresh.length ? { n: fresh.length, list: fresh.slice(0, POSTS_TOLD).map(brief), ...(more ? { more: true as const } : {}) } : undefined);
