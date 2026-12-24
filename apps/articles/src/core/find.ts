// From an address a person typed to the posts behind it: the address itself, the feeds its page names, the usual places, or the page.
import { postsPerWeek } from "./cadence";
import { describePost, feedLinks, parseFeed, type ParsedFeed } from "./feed";
import { postsFromPage } from "./pagePosts";
import { ask, CANNOT_READ_LETTERS, refusal, SiteProblem, textOfAnswer, type Answer, type Ctx } from "./net";
import { kindOfAll } from "./plays";
import type { FeedPreview } from "./types";
import { addressKey, originOf, pathOf, siteOf, typedAddress, withoutHash } from "./url";

export const ACCEPT_FEED = "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5";
export const NOT_AN_ADDRESS = "This does not look like a web address. Try one like example.com.";
const WAIT = 12_000;
const PLACES_MAX = 5;
const FEEDS_MAX = 5;

/** The dates that say how often a site posts. */
export const datesOf = (feed: ParsedFeed): number[] => feed.posts.flatMap((p) => (p.at !== undefined ? [p.at] : []));

function preview(feed: ParsedFeed, address: string, following: ReadonlyMap<string, string>, now: number): FeedPreview {
  const perWeek = postsPerWeek(datesOf(feed), now), id = following.get(addressKey(address)), plays = kindOfAll(feed.posts);
  const latest = feed.posts.slice(0, 5).map((p) => ({ title: p.title || describePost(p).title, ...(p.at !== undefined ? { at: p.at } : {}), url: p.url }));
  return { feed: address, home: feed.home, title: feed.title, ...(perWeek !== undefined ? { perWeek } : {}), latest, ...(plays ? { plays } : {}), ...(id ? { following: id } : {}) };
}

/** Where sites usually keep their posts, for a page that does not say. A blog in a folder is looked for there first. */
function usualPlaces(url: string): string[] {
  const origin = originOf(url), path = pathOf(url);
  const front = ["/feed", "/rss.xml", "/atom.xml", "/feed.xml", "/index.xml"].map((p) => origin + p);
  return (path && !/\.\w{2,5}$/.test(path) ? [`${origin}${path}/feed`, ...front] : front).slice(0, PLACES_MAX);
}

/**
 * A YouTube channel's posts, from an address that has the channel's own id in it. The page names them too, but in some countries a page
 * that asks about cookies comes first. An @name says nothing of the id, so there the page has to.
 */
function channelPosts(url: string): string | undefined {
  const id = /^https?:\/\/(?:(?:www|m)\.)?youtube\.com\/channel\/(UC[\w-]{22})(?:[/?#]|$)/.exec(url)?.[1];
  return id && `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
}

/** Answers with which the page itself cannot be read either, now or later: it is not there, or not for us. */
const CLOSED = new Set([401, 402, 403, 404, 410, 451]);

/**
 * The feeds behind an address, comment feeds only when there is nothing else, with `note` in words when there is none. `following` is
 * what is followed already: address key to site id. `closed`: the page cannot be saved either.
 */
export async function findFeeds(ctx: Ctx, typed: string, following: ReadonlyMap<string, string>, now = Date.now()): Promise<{ feeds: FeedPreview[]; note?: string; closed?: true }> {
  const address = typedAddress(typed);
  if (!address) return { feeds: [], note: NOT_AN_ADDRESS, closed: true };
  const headers = { accept: ACCEPT_FEED };
  const read = async (url: string): Promise<{ answer: Answer; text: string; feed: ParsedFeed | null } | undefined> => {
    const answer = await ask(ctx, url, headers, WAIT);
    if (refusal(answer.status)) return { answer, text: "", feed: null };
    const text = textOfAnswer(answer);
    if (text === undefined) throw new SiteProblem(CANNOT_READ_LETTERS);
    return { answer, text, feed: parseFeed(text, answer.url, now) };
  };
  const quietly = async (url: string) => { try { return await read(url); } catch (e) { if (e instanceof SiteProblem) return undefined; throw e; } };

  let start = withoutHash(address.url);
  let first: Awaited<ReturnType<typeof read>>;
  try {
    try {
      first = await read(start);
    } catch (e) {
      // A person types "example.com"; a few old sites still answer only without https.
      if (!(address.assumed && e instanceof SiteProblem && e.unreachable)) throw e;
      const plain = start.replace(/^https:/, "http:");
      first = await read(plain);
      start = plain;
    }
  } catch (e) {
    if (!(e instanceof SiteProblem)) throw e;
    const site = siteOf(start);
    return { feeds: [], note: e.unreachable ? `${site} did not answer. Check the address, or try again later.` : `${e.words}.`, ...(e.unreachable ? {} : { closed: true }) };
  }
  if (!first) return { feeds: [], note: NOT_AN_ADDRESS };
  if (first.feed) return { feeds: [preview(first.feed, start, following, now)] };

  const page = first.answer.url;
  const named = first.text ? feedLinks(first.text, page) : [];
  const posts = named.filter((l) => !l.comments);
  const found = await Promise.all((posts.length ? posts : named).slice(0, FEEDS_MAX).map(async (l) => ({ url: withoutHash(l.url), got: await quietly(withoutHash(l.url)) })));
  const feeds: FeedPreview[] = [];
  const seen = new Set<string>();
  for (const { url, got } of found) {
    if (!got?.feed) continue;
    const p = preview(got.feed, url, following, now);
    // Many sites offer the same posts twice, as RSS and as Atom. One is enough.
    const same = `${p.home}\n${p.latest.map((l) => l.url + l.title).join("\n")}`;
    if (seen.has(same) && !p.following) continue;
    seen.add(same);
    feeds.push(p);
  }
  if (feeds.length) return { feeds };

  const tried = new Set([start, page, ...found.map((f) => f.url)]);
  const channel = channelPosts(start) ?? channelPosts(page);
  for (const url of [...(channel ? [channel] : []), ...usualPlaces(page)]) {
    if (tried.has(url) || (ctx.deadlineAt !== undefined && ctx.deadlineAt - Date.now() < WAIT + 2000)) continue;
    const got = await quietly(url);
    if (got?.feed) return { feeds: [preview(got.feed, url, following, now)] };
  }
  // Last, the page itself: a feed is always better, because it is meant for this.
  const listed = first.text ? postsFromPage(first.text, page, { now }) : null;
  if (listed) return { feeds: [{ ...preview(listed, start, following, now), via: "page" }] };
  const site = siteOf(page);
  if (first.answer.status === 404) return { feeds: [], note: `There is no page at that address on ${site}.`, closed: true };
  const why = refusal(first.answer.status);
  return { feeds: [], ...(CLOSED.has(first.answer.status) ? { closed: true } : {}), note: why ? `${site} did not show this page to Mini.` : `${site} does not offer its posts to follow. You can still save single pages from it.` };
}
