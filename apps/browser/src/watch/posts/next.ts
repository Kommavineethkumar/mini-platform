// Where a list of posts goes on, as the site itself says it: the address of the page behind the one that was read, or nothing. Never a
// button and never a guess at an address. The one form that is known without being named is WordPress's own feed, which says in its head
// what made it (docs/design/new-posts.md, "More than one page"). Pure; what may be asked at all is load.ts's to say.
import { absolute, addressKey, pathOf, siteOf } from "../../../../articles/src/core/url";
import { pageTree, textBetween } from "../../../../articles/src/core/pageTree";

/** `first`: the address of the first page. `n`: the number of the page that is looked for, from 2. `posts`: the addresses that were listed, none of which is a page. */
export interface NextOf { first: string; n: number; posts: readonly string[] }

const PAGE_MAX = 1_500_000, FEED_MAX = 3_000_000;
const NAMES = "page|paged|pg|p|seite|pagina";
const IN_QUERY = new RegExp(`[?&](?:${NAMES})=(\\d{1,5})(?:&|#|$)`, "i"), IN_PATH = new RegExp(`^(.*?)/(?:(?:${NAMES})[-/]?)?(\\d{1,4})$`, "i");

const bare = (url: string): string => pathOf(url).replace(/\/index\.\w+$/i, "");
/** Is `to` page `n` of the list at `first`: the same address but for a number? Some sites count from 0. */
function isPage(to: string, first: string, n: number): boolean {
  const path = bare(to), list = bare(first), q = IN_QUERY.exec(to);
  if (path === list) return !!q && (Number(q[1]) === n || Number(q[1]) === n - 1);
  const m = IN_PATH.exec(path);
  return m?.[1] === list && Number(m[2]) === n;
}
/** On the same site, and not asked for in the open when the list was not. */
function onSite(ref: string | undefined, base: string, at: string): string | undefined {
  const url = absolute(ref, base)?.replace(/#.*$/, "");
  if (!url || siteOf(url) !== siteOf(at)) return undefined;
  return at.startsWith("https:") ? url.replace(/^http:/, "https:") : url;
}

const OLDER = /^[\s\u2190\u00ab\u2039<]*older(?: (?:posts?|entries|articles|stories|news))?[\s\u2192\u00bb\u203a>]*$/i, NEXT = /^next(?: page)?[\s\u2192\u00bb\u203a>]*$/i;

/** The page behind a page of posts: the one its head or a link calls the next, the one with the next number, or its "Older posts". */
export function nextOfPage(html: string, at: string, o: NextOf): string | undefined {
  const { els, texts } = pageTree(html.slice(0, PAGE_MAX)), base = absolute(els.find((e) => e.tag === "base" && e.attrs.href)?.attrs.href, at) ?? at;
  const not = new Set([at, o.first, ...o.posts].map(addressKey));
  const links = els.flatMap((e) => {
    const to = (e.tag === "a" || e.tag === "link") && e.attrs.href ? onSite(e.attrs.href, base, at) : undefined;
    return to && !not.has(addressKey(to)) ? [{ to, rel: (e.attrs.rel ?? "").toLowerCase().split(/\s+/), text: e.tag === "a" ? textBetween(texts, e.from, e.to, 60).trim() : "", label: (e.attrs["aria-label"] ?? "").trim() }] : [];
  });
  const named = links.find((l) => l.rel.includes("next"));
  if (named) return named.to;
  const number = new RegExp(`^(?:(?:go to )?page )?${o.n}$`, "i");
  return links.find((l) => (number.test(l.text) || number.test(l.label) || NEXT.test(l.text) || NEXT.test(l.label)) && isPage(l.to, o.first, o.n))?.to ?? links.find((l) => OLDER.test(l.text))?.to;
}

const attr = (tag: string, name: string): string => (new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? "").replace(/&amp;|&#38;/g, "&");
const MADE_BY_WORDPRESS = /<generator[^>]*>\s*https?:\/\/(?:www\.)?wordpress\.(?:org|com)\//i;

/** The part of a feed behind this one: what it calls the next, the archive before it, or the next page of a feed that WordPress made. */
export function nextOfFeed(text: string, at: string, o: NextOf): string | undefined {
  const src = text.slice(0, FEED_MAX);
  if (/^[\s\ufeff]*\{/.test(src)) {
    try { const next = (JSON.parse(src.replace(/^\ufeff/, "")) as { next_url?: unknown }).next_url; return typeof next === "string" ? onSite(next, at, at) : undefined; } catch { return undefined; }
  }
  // Only what the feed says of itself: a post has links of its own.
  const from = /<(?:[\w-]+:)?(?:item|entry)[\s>]/i.exec(src)?.index ?? src.length, to = Math.max(src.lastIndexOf("</item>"), src.lastIndexOf("</entry>"), from);
  const own = `${src.slice(0, from)}${src.slice(to)}`, links = own.match(/<(?:[\w-]+:)?link\s[^>]{1,3000}>/gi) ?? [];
  const named = (rel: string) => { const tag = links.find((l) => attr(l, "rel").toLowerCase() === rel); return tag ? onSite(attr(tag, "href"), at, at) : undefined; };
  const next = named("next") ?? named("prev-archive");
  if (next || !MADE_BY_WORDPRESS.test(own)) return next;
  const first = o.first.replace(/#.*$/, "").replace(/([?&])paged=\d+&?/i, "$1").replace(/[?&]$/, "");
  return `${first}${first.includes("?") ? "&" : "?"}paged=${o.n}`;
}
