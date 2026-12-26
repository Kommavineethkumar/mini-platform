// The posts a site lists now, for a watch that waits for new ones (docs/design/new-posts.md). The site's own feed where the page names
// one that is about the page, else the list of headlines on it, else that list as the page's script draws it. All through the watcher's
// own loading (../load.ts), so an address the organisation blocks, a site Mini never keeps and the person's own network stay closed here
// too, also when a feed is what leads there. When all of the first page is new since the last look, the pages behind it are read too, where
// the site names them (next.ts). What a feed and a page say is read by Articles' readers.
import { carriesSignIn } from "@mini/types/pageAddress";
import { feedLinks, parseFeed, type ParsedFeed, type ParsedPost } from "../../../../articles/src/core/feed";
import { postsFromPage } from "../../../../articles/src/core/pagePosts";
import { addressKey, siteOf } from "../../../../articles/src/core/url";
import { BACKGROUND_LIMITS } from "../../core/backgroundLimits";
import { readingProblem, worthOpening } from "../core/health";
import { readHtml, watchUrl } from "../core/page";
import type { KnownPost, PostsFrom, ProblemCode, Via } from "../core/types";
import { askedFor, opened, rulesFor, type Blocked, type LoadCtx, type Rules } from "../load";
import { nextOfFeed, nextOfPage } from "./next";
import { andMore, newPosts } from "./posts";

export type Listed = { ok: true; posts: ParsedPost[]; /** Only so many of them are from the first page: the rest were read behind it. */ first?: number; /** What the page or the feed calls itself. */ title: string; url: string; from: PostsFrom; via: Via; bytes: number; /** The site says that it is as it was: `posts` is empty. */ same?: true } | { ok: false; problem: ProblemCode; retryAfter?: number; bytes: number };

/** What the last look knew, and when it was. */
export interface Before { known: readonly KnownPost[]; okAt?: number }
/** What the posts were read from, for the address of the page behind it. */
interface Source { text: string; at: string }
type FirstPage = (Extract<Listed, { ok: true }> & { source?: Source }) | Extract<Listed, { ok: false }>;

const ACCEPT_FEED = "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5";
const FEED_MAX = 3_000_000, PAGE_MAX = 1_500_000, TAG_MAX = 300;
/** Feeds of one page that are looked into. */
const FEEDS_ASKED = 3;
/** Pages read behind the first one, at one look and only when all of that is new. A list that is this far on is said to have more. */
const PAGES_BEHIND = 3;
/** Between two pages of one site, and how long after a look began no further one is asked for. */
const PAUSE_MS = 1000, READ_ON_MS = 15_000;
/** This much of what the page lists is in the feed: it is the feed of this page. A careers page may name only the feed of the blog. */
const SAME_LIST = 0.3;
const FEED_START = /^[\s\ufeff]*(?:<\?xml[^>]*>\s*(?:<!--[\s\S]{0,2000}?-->\s*|<\?[^>]*>\s*|<!DOCTYPE[^>]*>\s*)*)?<(?:rss|feed|rdf:RDF)[\s>]|^[\s\ufeff]*\{[\s\S]{0,2000}jsonfeed\.org/i;

const kept = (headers: Record<string, string>): Pick<PostsFrom, "etag" | "modified"> => {
  const etag = headers.etag, modified = headers["last-modified"];
  return { ...(etag && etag.length <= TAG_MAX ? { etag } : {}), ...(modified && modified.length <= TAG_MAX ? { modified } : {}) };
};
const since = (was: PostsFrom | undefined): Record<string, string> => ({ ...(was?.etag ? { "if-none-match": was.etag } : {}), ...(was?.modified ? { "if-modified-since": was.modified } : {}) });

/** The page is one post itself: its date of publication stands in its head. What it lists are others "to read next", not the site's list. */
const ONE_POST = /<meta[^>]+["']article:published_time["']/i;

type Feed = { feed: ParsedFeed; source: Source; url: string; headers: Record<string, string>; bytes: number };
const mayAsk = (url: string, rules: Rules): boolean => !!watchUrl(url) && !carriesSignIn(url) && !rules.blocked(url) && !rules.never(url);

/** The feed of a page that names one: the one that holds what the page lists, and without such a list the one that stands nearest to it. */
async function feedOf(ctx: LoadCtx, html: string, at: string, listed: readonly ParsedPost[] | undefined, rules: Rules): Promise<{ feed?: Feed; /** The page is a post of that feed. */ post?: true; bytes: number }> {
  const path = (url: string) => { try { return new URL(url).pathname.split("/").filter(Boolean); } catch { return []; } };
  const here = path(at), near = (url: string) => { const p = path(url); let n = 0; while (n < here.length && p[n] === here[n]) n++; return n; };
  const links = feedLinks(html, at).filter((l) => !l.comments && mayAsk(l.url, rules)).sort((a, b) => near(b.url) - near(a.url)).slice(0, FEEDS_ASKED);
  const onePost = ONE_POST.test(html.slice(0, 200_000));
  let bytes = 0, best: { feed: Feed; share: number } | undefined;
  for (const { url } of links) {
    const a = await askedFor(ctx, url, rules, { accept: ACCEPT_FEED });
    bytes += a.bytes;
    const feed = a.ok ? parseFeed(a.text.slice(0, FEED_MAX), a.at) : null;
    if (!a.ok || !feed?.posts.length) continue;
    const found: Feed = { feed, source: a, url: a.at.startsWith("https:") ? a.at : url, headers: a.headers, bytes: a.bytes };
    if (onePost || feed.posts.some((p) => addressKey(p.url) === addressKey(at))) return { feed: found, post: true, bytes };
    if (!listed?.length) return { feed: found, bytes };
    const in_ = new Set(feed.posts.flatMap((p) => [addressKey(p.url), p.title])), share = listed.filter((p) => in_.has(addressKey(p.url)) || in_.has(p.title)).length / listed.length;
    if (share >= SAME_LIST && share > (best?.share ?? 0)) best = { feed: found, share };
    if (share >= 0.8) break;
  }
  return best ? { feed: best.feed, bytes } : { bytes };
}

/** What a page that is here lists, with no further request. Null: Mini finds no posts on it. */
export function postsHere(html: string, url: string, place?: string): { posts: ParsedPost[]; title: string; feed: boolean; place?: string; home?: string } | null {
  const feed = FEED_START.test(html.slice(0, 5000)) ? parseFeed(html.slice(0, FEED_MAX), url) : null;
  if (feed) return { posts: feed.posts, title: feed.title, feed: true, home: feed.home };
  const page = postsFromPage(html.slice(0, PAGE_MAX), url, place !== undefined ? { place } : {});
  return page?.posts.length ? { posts: page.posts, title: page.title, feed: false, place: page.place } : null;
}

interface LoadPosts { was?: PostsFrom; allowed?: { loadMs: number; loadBytes: number }; waiting?: boolean; blocked?: Blocked }
/** `was`: where the posts were read last time. A feed that is gone is looked for again on the page. `before`: what is known; without it, only the first page is read. */
export async function loadPosts(ctx: LoadCtx, url: string, o: LoadPosts & { before?: Before } = {}): Promise<Listed> {
  const from = Date.now(), rules = await rulesFor(ctx, url, o.blocked), page = await firstPage(ctx, url, o, rules);
  if (!page.ok) return page;
  const { source, ...listed } = page;
  return o.before && source && !listed.same ? readOn(ctx, listed, source, o.before, { rules, until: from + READ_ON_MS, bytes: (o.allowed ?? BACKGROUND_LIMITS).loadBytes }) : listed;
}

/** While all that was read is new, the page behind it, where the site names one and never on another site. What cannot be read leaves the list as it is: `newPosts` then says that there may be more. */
async function readOn(ctx: LoadCtx, listed: Extract<Listed, { ok: true }>, source: Source, { known, okAt }: Before, o: { rules: Rules; until: number; bytes: number }): Promise<Listed> {
  const feed = listed.from.from === "feed", first = listed.posts.length, asked = new Set([addressKey(source.at)]);
  const rules: Rules = { never: o.rules.never, blocked: (url) => o.rules.blocked(url) || siteOf(url) !== siteOf(source.at) };
  const mayBeMore = (posts: readonly ParsedPost[]) => newPosts(posts, known, { page: !feed, first, ...(okAt !== undefined ? { okAt } : {}) }).gap;
  let { posts, bytes } = listed, { text, at } = source;
  for (let n = 2; n <= 1 + PAGES_BEHIND && mayBeMore(posts); n++) {
    const next = (feed ? nextOfFeed : nextOfPage)(text, at, { first: source.at, n, posts: posts.map((p) => p.url) });
    if (!next || asked.has(addressKey(next)) || !mayAsk(next, rules) || bytes >= o.bytes) break;
    asked.add(addressKey(next));
    await new Promise<void>((done) => setTimeout(done, PAUSE_MS));
    if (Date.now() >= o.until) break;
    const a = await askedFor(ctx, next, rules, feed ? { accept: ACCEPT_FEED } : {});
    bytes += a.bytes;
    if (!a.ok) break;
    const here = feed ? parseFeed(a.text.slice(0, FEED_MAX), a.at) : postsHere(a.text, a.at, listed.from.place), all = andMore(posts, here?.posts ?? []);
    if (all.length === posts.length) break;
    ({ text, at } = a);
    posts = all;
  }
  return { ...listed, posts, bytes, ...(posts.length > first ? { first } : {}) };
}

async function firstPage(ctx: LoadCtx, url: string, o: LoadPosts, rules: Rules): Promise<FirstPage> {
  const { was } = o;
  const no = (problem: ProblemCode, bytes: number, retryAfter?: number): FirstPage => ({ ok: false, problem, bytes, ...(retryAfter ? { retryAfter } : {}) });
  const own = rules.never(url);
  if (own) return no(own, 0);
  if (rules.blocked(url)) return no("blocked", 0);
  let bytes = 0;

  if (was?.feed && was.feed !== url && mayAsk(was.feed, rules)) {
    const a = await askedFor(ctx, was.feed, rules, { accept: ACCEPT_FEED, ...since(was) });
    bytes += a.bytes;
    if (a.ok && a.unchanged) return { ok: true, posts: [], title: "", url, from: was, via: "fetch", bytes, same: true };
    const feed = a.ok ? parseFeed(a.text.slice(0, FEED_MAX), a.at) : null;
    if (a.ok && feed) return { ok: true, posts: feed.posts, title: feed.title, url, from: { from: "feed", feed: was.feed, ...(was.home ? { home: was.home } : {}), ...kept(a.headers) }, via: "fetch", bytes, source: a };
    // The site is down or asks for time: the feed is most likely still there. Only one that is gone, or is no feed any more, is looked for anew.
    if (!a.ok && a.problem !== "gone" && a.problem !== "refused" && a.problem !== "not_a_page" && a.problem !== "sign_in") return no(a.problem, bytes, a.retryAfter);
  }

  const plain = was?.feed && was.feed !== url ? undefined : was;
  const a = await askedFor(ctx, url, rules, { accept: `text/html, application/xhtml+xml;q=0.9, ${ACCEPT_FEED}`, ...since(plain) });
  bytes += a.bytes;
  if (!a.ok && !worthOpening(a.problem)) return no(a.problem, bytes, a.retryAfter);
  if (a.ok && a.unchanged && plain) return { ok: true, posts: [], title: "", url, from: plain, via: "fetch", bytes, same: true };
  let problem: ProblemCode | null = a.ok ? null : a.problem;
  if (a.ok) {
    const found = await inPage(ctx, a.text, a.at, rules, was, kept(a.headers));
    bytes += found.bytes;
    if (found.listed) return { ...found.listed, bytes };
    problem = readingProblem(readHtml(a.text.slice(0, PAGE_MAX), a.at), url);
    if (problem && !worthOpening(problem)) return no(problem, bytes);
  }
  // Nothing in what the site sent: its script may draw the list.
  const page = await opened(ctx, url, o.allowed ?? BACKGROUND_LIMITS, { html: true, rules, waiting: o.waiting === true });
  if (!page) return no(problem ?? "no_posts", bytes);
  bytes += page.bytes;
  if (!page.ok) return no(page.problem, bytes);
  const found = await inPage(ctx, page.html ?? "", page.reading.url, rules, was);
  bytes += found.bytes;
  return found.listed ? { ...found.listed, title: page.reading.title || found.listed.title, via: "page", bytes } : no(readingProblem(page.reading, url) ?? "no_posts", bytes);
}

/** The posts of a page that is here: a feed's own, those of the feed it names, or those it lists. */
async function inPage(ctx: LoadCtx, html: string, at: string, rules: Rules, was: PostsFrom | undefined, tags: Pick<PostsFrom, "etag" | "modified"> = {}): Promise<{ listed?: Extract<FirstPage, { ok: true }>; bytes: number }> {
  const source = { text: html, at };
  const here = postsHere(html, at, was?.place);
  if (here?.feed) return { listed: { ok: true, posts: here.posts, title: here.title, url: at, from: { from: "feed", feed: at, ...(here.home && watchUrl(here.home) ? { home: here.home } : {}), ...tags }, via: "fetch", bytes: 0, source }, bytes: 0 };
  // A list that was read before goes on being read: no feed is asked for beside it at every look.
  const { feed, post, bytes } = here && was?.from === "page" ? { feed: undefined, post: undefined, bytes: 0 } : await feedOf(ctx, html, at, here?.posts, rules);
  const home = post && feed?.feed.home && watchUrl(feed.feed.home) ? feed.feed.home : undefined;
  if (feed) return { listed: { ok: true, posts: feed.feed.posts, title: (post ? feed.feed.title || readTitle(html) : readTitle(html) || feed.feed.title), url: at, from: { from: "feed", feed: feed.url, ...(home ? { home } : {}), ...kept(feed.headers) }, via: "fetch", bytes: 0, source: feed.source }, bytes };
  return here ? { listed: { ok: true, posts: here.posts, title: readTitle(html) || here.title, url: at, from: { from: "page", ...(here.place !== undefined ? { place: here.place } : {}), ...tags }, via: "fetch", bytes: 0, source }, bytes } : { bytes };
}
const readTitle = (html: string): string => readHtml(html.slice(0, 100_000), "https://title.invalid/").title;
