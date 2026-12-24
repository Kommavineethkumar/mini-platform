// "Follow this site": whether a page belongs to a site whose new posts can be followed. Pure, and a small script for the page.
// A page says so itself with `<link rel="alternate">` in its head; where the page has not been asked, its address is a fair guess.
import { isWebUrl, hostOf } from "./url";

/** Evaluated in the page, read only: the feeds its head names, as full addresses. */
export const FEED_LINKS_SCRIPT = `(function(){try{var out=[],l=document.querySelectorAll('link[rel][type][href]');
for(var i=0;i<l.length&&out.length<12;i++){var k=l[i];
if(/(^|\\s)alternate(\\s|$)/i.test(k.getAttribute('rel')||'')&&/^\\s*application\\/(rss\\+xml|atom\\+xml|feed\\+json)\\s*(;|$)/i.test(k.getAttribute('type')||''))out.push({url:String(k.href),title:String(k.getAttribute('title')||'').slice(0,200)});}
return {url:location.href,feeds:out};}catch(e){return null;}})()`;

const ADDRESS_MAX = 4096;

/** The site's own feed among the answers of FEED_LINKS_SCRIPT, or null. A feed of comments is passed over: it is not the site's posts. */
export function siteFeed(raw: unknown): string | null {
  const feeds = raw && typeof raw === "object" ? (raw as { feeds?: unknown }).feeds : null;
  if (!Array.isArray(feeds)) return null;
  for (const f of feeds.slice(0, 12)) {
    const { url, title } = (f ?? {}) as { url?: unknown; title?: unknown };
    if (typeof url !== "string" || url.length > ADDRESS_MAX || !isWebUrl(url)) continue;
    if (/\bcomments?\b/i.test(typeof title === "string" ? title : "") || /\/comments(\/|$|\?)/i.test(url)) continue;
    return url;
  }
  return null;
}

/** Places that give every site on them a feed. */
const BLOG_HOSTS = /(^|\.)(substack\.com|wordpress\.com|blogspot\.com|tumblr\.com|ghost\.io|bearblog\.dev|hashnode\.dev|micro\.blog|medium\.com|dev\.to)$/i;
const BLOG_NAME = /^(blogs?|news|journal|weblog)\./i;
const BLOG_PATH = /^\/([a-z]{2}(-[a-z]{2})?\/)?(blogs?|posts?|news|articles?|journal|weblog|essays|writing|feed|rss|atom)(\/|\.xml|$)/i;
const DATED_PATH = /\/(19|20)\d\d\/(0?[1-9]|1[0-2])(\/|$)/;

/** A page whose address reads like a blog or a news site. A guess: Articles looks for the feed, and says so when there is none. */
export function likelyHasFeed(url: string): boolean {
  if (!isWebUrl(url)) return false;
  const host = hostOf(url);
  let path = "/";
  try { path = new URL(url).pathname; } catch { return false; }
  return BLOG_HOSTS.test(host) || BLOG_NAME.test(host) || BLOG_PATH.test(path) || DATED_PATH.test(path);
}
