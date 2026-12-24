// The posts of a site that offers no list of them for other apps: the headlines on its page, found by their shape.
//
// A page that lists posts repeats itself: the same kind of link in the same kind of place, again and again, with words long enough to be
// a headline. This gathers such groups, leaves out what repeats for other reasons (menus, tags, prices, page numbers), and picks the
// group that is most like a list of posts. When none is, the answer is null: nothing is better than nonsense.
//
// Only plain text and checked http(s) addresses leave here. What a headline says is never read as anything but words.
import { parseDate, paragraphs, type ParsedFeed, type ParsedPost } from "./feed";
import { hash } from "./hash";
import { inside, isInline, pageTree, textBetween, type El, type PageTree } from "./pageTree";
import { cutAtWord } from "./text";
import { LIMITS } from "./types";
import { absolute, addressKey, pathOf, siteOf, withoutHash, withoutTracking } from "./url";

export interface PagePosts extends ParsedFeed {
  /** Where on the page the posts are, as a short name. Given back on the next check, the same list is preferred. */
  place: string;
  /** How sure it is that these are the site's posts, 0 to 1. Below SURE_ENOUGH the answer is null instead. */
  sure: number;
}

/** Posts taken from one page. */
const POSTS_MAX = 60;
/** Links looked at. */
const LINKS_MAX = 2000;
const SURE_ENOUGH = 0.6;
/** Enough for a list that was found before, in the same place. */
const SURE_AGAIN = 0.3;

// ------------------------------------------------------------------ words

/**
 * How much a text says, in letters of a Latin alphabet. A Chinese character says as much as three of them, a Japanese or Korean
 * syllable as two, and a Tamil or Hindi letter, whose vowels are marks upon it, as much as one and a half.
 */
export function weight(text: string): number {
  let n = 0;
  for (const c of text) {
    const p = c.codePointAt(0) ?? 0;
    if (p < 128) n += (p >= 48 && p <= 57) || (p >= 65 && p <= 90) || (p >= 97 && p <= 122) ? 1 : 0;
    else if (p >= 0x3400 && p <= 0x9fff) n += 3;
    else if ((p >= 0x3041 && p <= 0x30ff) || (p >= 0xac00 && p <= 0xd7a3)) n += 2;
    else if (/\p{L}|\p{N}/u.test(c)) n += p >= 0x0900 && p <= 0x109f ? 1.5 : 1;
  }
  return n;
}

/** Links that lead somewhere, but do not name a post. */
const NOT_A_HEADLINE = /^(?:(?:read|see|show|view|load|learn|find out)\s+(?:(?:the|this)\s+)?(?:more|all|full|rest|whole|post|article|story|entry)\b.{0,60}|more|continue(?: reading)?\b.{0,80}|\d[\d,.]*\s*(?:comments?|replies|likes|views|shares|min(?:ute)?s?(?: read)?)|(?:no|leave a) comments?|comments?|(?:older|newer|next|previous|prev)(?: (?:posts?|page|entries|articles?))?|permalink|share\b.{0,20}|tweet|edit|reply|back to top|log ?in|sign (?:in|up)|subscribe|download|続きを読む|もっと見る|阅读更多|阅读全文|查看更多|மேலும்(?: படிக்க| வாசிக்க)?|और पढ़ें|weiterlesen|lire la suite|leer más|seguir leyendo)[\s.\u2026\u2192\u00bb>:]*$/i;
const headline = (s: string): boolean => weight(s) >= 3 && /\p{L}/u.test(s) && !NOT_A_HEADLINE.test(s) && !isDate(s);

const DAY_NUMBERS = /(?:^|\D)((?:19|20)\d\d)\s?[-/.年년]\s?(\d{1,2})\s?[-/.月월]\s?(\d{1,2})(?!\d)/;
const BEFORE_DATE = /^(?:(?:first )?(?:posted|published|updated|written|date)\s*(?:on|:)?\s*|on\s+|[·|•–—-]\s*)/i;
/** A date written in a short text. One that lies ahead is no date of a post. */
function dateOf(text: string | undefined, now: number): number | undefined {
  const s = (text ?? "").trim().slice(0, 60).replace(BEFORE_DATE, "");
  if (!/\d/.test(s)) return undefined;
  const n = DAY_NUMBERS.exec(s);
  const at = parseDate(s, now) ?? (n ? parseDate(`${n[1]}-${n[2]}-${n[3]}`, now) : undefined);
  return at === undefined || at >= now + 60_000 || at === now ? undefined : at;
}
/** Is the text a date and nothing more? */
const isDate = (s: string): boolean => s.length <= 40 && /^\D{0,24}\d/.test(s) && dateOf(s, 8e12) !== undefined && weight(s.replace(/\d+/g, "").replace(BEFORE_DATE, "")) <= 20 && !/\d{4}\D*\p{L}{3,}.*\p{L}$/u.test(s.replace(/\d{1,2}:\d\d.*$/, ""));

/** What a shop writes beside a thing it sells: a price and nothing else. */
const PRICE = /^\s*(?:from\s+|now\s+|was\s+)?(?:(?:[$€£¥₹₩]|USD|EUR|GBP|INR|Rs\.?|CHF|kr)\s?\d[\d.,\s]*|\d[\d.,\s]*\s?(?:[€₹円元]|USD|EUR|INR|CHF|kr|zł|lei))\s*$/i;
const TO_BASKET = /^\s*(?:add to (?:cart|bag|basket)|buy now|sold out|in stock|choose options|quick view)\s*$/i;

/** Headings over lists that are not the newest posts, and over ones that are. */
const OTHER_LIST = /^(?:most (?:read|popular|viewed|shared|commented)|popular|trending|related|you (?:may|might) (?:also )?(?:like|enjoy)|recommended|read (?:next|also)|more (?:from|like|on|stories)|editors?['’]? (?:picks?|choice)|featured|archives?|categories|tags|topics|further reading|links|elsewhere|see also|keep reading|人気|関連|おすすめ|热门|推荐|相关|பிரபல|தொடர்புடைய)/i;
const NEWEST_LIST = /^(?:(?:the |our |all )?(?:latest|recent|newest|new|all)\b|posts\b|articles\b|blog\b|news\b|essays\b|stories\b|entries\b|changelog\b|release|writing\b|journal\b|updates\b|新着|最新|記事|最近|சமீபத்திய|புதிய)/i;

// ------------------------------------------------------------------ parts of a page that repeat links for other reasons

const ASIDE_TAGS = new Set(["nav", "footer", "aside", "form", "dialog", "head", "button", "address"]);
const ASIDE_ROLES = /^(?:navigation|contentinfo|complementary|search|dialog|alertdialog|menu|menubar|tablist|toolbar)$/i;
const ASIDE_NAMES = /^(?:[a-z]+(?:__|[-_])){0,2}(?:nav|navbar|navigation|menu|submenu|sidebar|footer|breadcrumbs?|pagination|pager|paging|comments?|commentlist|respond|share|sharing|sharedaddy|social|socials|tags|tagcloud|cookies?|newsletter|toc|modal|popup|related|related-?posts|advert|ads|byline)(?:(?:__|[-_])(?:list|links?|items?|menu|area|bar|nav|container|section|block|buttons?|icons?|notice|banner))?$/;
/** "has-sidebar", "no-sidebar" and the like say how a page is laid out, not what an element is. */
const LAYOUT_NAMES = /^(?:has|no|with|without|is|not|js|hide|show)[-_]/;

function setAside(el: El, holdsMain: (el: El) => boolean): boolean {
  if (ASIDE_TAGS.has(el.tag) || ASIDE_ROLES.test(el.attrs.role ?? "")) return true;
  if ("hidden" in el.attrs || el.attrs["aria-hidden"] === "true" || /display\s?:\s?none/i.test((el.attrs.style ?? "").slice(0, 300))) return true;
  if (el.tag === "html" || el.tag === "body" || el.tag === "main" || el.tag === "article") return false;
  return el.names.some((n) => n === "widget" || (n.length < 60 && !LAYOUT_NAMES.test(n) && ASIDE_NAMES.test(n))) && !holdsMain(el);
}

const BAD_REL = /(?:^|\s)(?:tag|category|author|next|prev|license|sponsored)(?:\s|$)/i;
/** Addresses of lists, people and tools. Only as the whole end of an address: "/author/ines", not "/author/ines/a-post". */
const BAD_PATH = /\/(?:tags?|categor(?:y|ies)|authors?|users?|profiles?|labels?|topics?|sections?)\/[^/]+$|\/page\/\d+$|\/(?:login|log-in|signin|sign-in|signup|sign-up|register|cart|basket|checkout|account|search|contact|about|about-us|privacy|terms|subscribe|feed|rss)(?:\.\w+)?$|\.(?:pdf|zip|jpe?g|png|gif|webp|svg|mp3|mp4|xml|rss|dmg|exe)$/i;
const SHOP_PATH = /\/(?:products?|shop|store|item|collections)\//i;
const LIST_NAME = /(?:^|[-_])(?:posts?|postlist|blog|articles?|entries|news|archives?|stories|changelog|releases)(?:$|[-_])/;
/** An address that says its page lists posts. */
const BLOG_PATH = /\/(?:blogs?|posts?|news|newsroom|articles?|journal|writing|essays|notes|stories|archives?|changelog|releases|updates|diary|nikki)(?:\/(?:index\.\w+\/)?)?$/i;
/** Parameters that say where on a page a link was, which changes when the page does. */
const PLACE_QUERY = /^(?:ref|ref_src|referrer|source|cmp|cmpid|icid|intcid|int_cmp|itm_[a-z]+|pk_[a-z]+|mtm_[a-z]+|_hs[a-z]+|trk|spm|at_[a-z]+|xtor)=/i;

function cleanAddress(url: string): string {
  const u = withoutHash(withoutTracking(url)), q = u.indexOf("?");
  if (q < 0) return u;
  const kept = u.slice(q + 1).split("&").filter((p) => p && !PLACE_QUERY.test(p));
  return u.slice(0, q) + (kept.length ? `?${kept.join("&")}` : "");
}

/** The same site, or a part of it: "blog.example.com" and "example.com". */
function sameSite(a: string, b: string): boolean {
  const x = siteOf(a).replace(/:\d+$/, ""), y = siteOf(b).replace(/:\d+$/, "");
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/** An address that names what it leads to: "/2026/a-long-winter", "/p/48213", "/item?id=7", or words in another script. */
function namesAPost(url: string): boolean {
  const last = pathOf(url).split("/").pop() ?? "";
  return /[^-_]+[-_][^-_]+[-_][^-_]/.test(last) || /\d{3}/.test(last) || /%[0-9a-f]{2}%/i.test(last) || /[?&](?:p|id|post|article|no|n)=\d/i.test(url) || /\/(?:19|20)\d\d\//.test(url);
}

// ------------------------------------------------------------------ links that may be headlines

interface Link {
  a: El;
  url: string;
  key: string;
  title: string;
  heading: boolean;
  /** The element that holds the headline: the link, or a part of it. */
  named: El;
  /** In no heading, list, row or post: a headline only when a date stands beside it. */
  loose?: true;
}

const HEADING = /^h[1-6]$/;
const TITLE_NAME = /(?:^|[-_])(?:title|headline|heading|hed)(?:$|[-_])/;
const isTitle = (el: El): boolean => (el.attrs.itemprop ?? "").toLowerCase().includes("headline") || el.names.some((n) => n.length < 60 && TITLE_NAME.test(n));
/** Elements that hold one post of a list. */
const ITEMS = new Set(["li", "tr", "article", "dt", "dd"]);
const ITEM_NAME = /^(?:h-entry|hentry|(?:[a-z]+(?:__|[-_]))?(?:post|entry|article|story|card|teaser|item))(?:$|(?:__|[-_])[a-z]+$)/;

class Page {
  readonly els: El[];
  readonly texts: string[];
  readonly headings: El[];
  private readonly skipped: Uint8Array;
  constructor(tree: PageTree) {
    this.els = tree.els;
    this.texts = tree.texts;
    this.skipped = new Uint8Array(this.els.length);
    const main = this.els.filter((e) => e.tag === "main" || e.tag === "h1").slice(0, 50);
    const holdsMain = (el: El) => main.some((m) => m !== el && inside(m, el));
    for (const el of this.els) if ((el.up && this.skipped[el.up.i]) || setAside(el, holdsMain)) this.skipped[el.i] = 1;
    this.headings = this.els.filter((e) => HEADING.test(e.tag) && !this.skipped[e.i]);
  }
  skips(el: El): boolean { return this.skipped[el.i] === 1; }
  text(el: El, max = 400): string { return textBetween(this.texts, el.from, el.to, max); }
  /** The elements inside `el`, at most `max`. */
  within(el: El, max = 400): El[] { return this.els.slice(el.i + 1, Math.min(el.last, el.i + max) + 1); }
}

const upTo = (el: El, levels: number, is: (el: El) => boolean): El | undefined => {
  let at: El | null = el;
  for (let n = 0; at && n <= levels; at = at.up, n++) if (is(at)) return at;
  return undefined;
};

/** The headline a link stands for, and how we know, or nothing when it is some other link. */
function readLink(page: Page, a: El): Pick<Link, "title" | "heading" | "named" | "loose"> | undefined {
  const own = page.text(a);
  const around = upTo(a, 4, (e) => HEADING.test(e.tag));
  if (around) return headline(own) ? { title: own, heading: true, named: a } : undefined;
  const parts = page.within(a, 60);
  const inner = parts.find((e) => HEADING.test(e.tag)) ?? parts.find(isTitle);
  if (inner) {
    const title = page.text(inner);
    return headline(title) ? { title, heading: true, named: inner } : undefined;
  }
  if (!headline(own)) {
    // "Read more", an arrow, or a link laid over a whole card: the one heading beside it that is no link itself names it.
    const card = upTo(a, 5, (e) => e !== a && page.within(e, 120).some((k) => HEADING.test(k.tag)));
    const near = card ? page.within(card, 200).filter((k) => HEADING.test(k.tag)) : [];
    const h = near[0];
    if (h && near.length === 1 && !page.within(h, 20).some((k) => k.tag === "a")) {
      const title = page.text(h);
      if (headline(title)) return { title, heading: true, named: h };
    }
    return undefined;
  }
  const blocks = parts.filter((e) => !isInline(e.tag) && e.tag !== "img" && e.tag !== "picture");
  if (blocks.length || parts.filter((e) => e.tag === "span").length > 1) {
    // A card without a heading: its first part that reads like one.
    const leaf = parts.find((e) => (blocks.includes(e) || e.tag === "span" || e.tag === "strong" || e.tag === "b") && !page.within(e, 5).some((k) => !isInline(k.tag)) && headline(page.text(e)) && weight(page.text(e)) >= 8);
    if (leaf) return { title: page.text(leaf), heading: false, named: leaf, ...(upTo(a, 6, (e) => ITEMS.has(e.tag) || e.names.some((n) => ITEM_NAME.test(n))) ? {} : { loose: true }) };
  }
  // Anywhere else a link is a headline only when it is what a row, a list item or a post begins with.
  if (upTo(a, 3, isTitle)) return { title: own, heading: true, named: a };
  const item = upTo(a, 6, (e) => ITEMS.has(e.tag) || e.names.some((n) => ITEM_NAME.test(n)));
  if (!item) return upTo(a, 3, (e) => e.tag === "p") ? undefined : { title: own, heading: false, named: a, loose: true };
  const cell = item.tag === "tr" ? upTo(a, 6, (e) => e.tag === "td" || e.tag === "th") ?? item : item;
  const before = textBetween(page.texts, cell.from, a.from, 200);
  // "12 May: A title" and "Essay: A title" begin a row; "See A title for more" is a sentence.
  if (before && !isDate(before) && (weight(before) > 24 || (weight(before) >= 3 && !/\d|[:\]|–—-]$/.test(before)))) return undefined;
  // A link in the middle of a sentence belongs to the sentence.
  const p = upTo(a, 3, (e) => e.tag === "p");
  if (p && inside(p, item) && weight(page.text(p)) > weight(own) * 1.6 + 20) return undefined;
  return { title: own, heading: false, named: a };
}

function findLinks(page: Page, url: string, base: string): Link[] {
  const links: Link[] = [], here = addressKey(url);
  let looked = 0;
  for (const a of page.els) {
    if (a.tag !== "a" || !a.attrs.href || page.skips(a) || BAD_REL.test(a.attrs.rel ?? "")) continue;
    if (++looked > LINKS_MAX) break;
    const whole = absolute(a.attrs.href, base);
    if (!whole || !sameSite(whole, url)) continue;
    const to = cleanAddress(whole), key = addressKey(to);
    if (key === here || (!pathOf(to) && !to.includes("?")) || BAD_PATH.test(pathOf(to))) continue;
    const read = readLink(page, a);
    if (read) links.push({ a, url: to, key, ...read });
  }
  return links;
}

// ------------------------------------------------------------------ groups

/** Class names that differ between the posts of one list. */
const OF_ONE_ITEM = /\d|^(?:first|last|odd|even|active|current|sticky|new|hidden|visible|featured|has|is|js|category|cat|tag|type|status|format|author|post_tag)(?:[-_]|$)/;
/** Where an element is, by the names of what it is in. */
function placeOf(el: El, known: Map<El, string>): string {
  const found = known.get(el);
  if (found !== undefined) return found;
  const names = el.names.filter((n) => !OF_ONE_ITEM.test(n)).sort().join(".");
  const place = hash(`${el.up ? placeOf(el.up, known) : ""}>${el.tag}.${names}`);
  known.set(el, place);
  return place;
}

/** For each link, the largest element that holds no link to another address: one post of the list. */
function itemsOf(links: readonly Link[]): El[] {
  const before: number[] = [], after: number[] = [];
  links.forEach((l, k) => { before[k] = k === 0 ? -1 : links[k - 1]?.key === l.key ? (before[k - 1] ?? -1) : (links[k - 1]?.a.i ?? -1); });
  for (let k = links.length - 1; k >= 0; k--) after[k] = k === links.length - 1 ? Number.POSITIVE_INFINITY : links[k + 1]?.key === links[k]?.key ? (after[k + 1] ?? 0) : (links[k + 1]?.a.i ?? 0);
  return links.map((l, k) => {
    let el = l.a;
    while (el.up && el.up.tag !== "body" && el.up.tag !== "html" && el.up.tag !== "main" && el.up.i > (before[k] ?? -1) && el.up.last < (after[k] ?? 0)) el = el.up;
    return el;
  });
}

function groupsOf(links: readonly Link[], places: Map<El, string>): Link[][] {
  const parent = links.map((_, k) => k);
  const root = (k: number): number => { let at = k; while (parent[at] !== at) { parent[at] = parent[parent[at] ?? at] ?? at; at = parent[at] ?? at; } return at; };
  const first = new Map<string, number>();
  const join = (name: string, k: number) => { const other = first.get(name); if (other === undefined) first.set(name, k); else parent[root(k)] = root(other); };
  const items = itemsOf(links);
  links.forEach((l, k) => {
    // The same kind of place in the page.
    join(`${l.heading} ${placeOf(l.a, places)}`, k);
    // Beside each other in one list, whatever the names on each of them.
    const list = items[k]?.up ?? null;
    let path = "";
    for (let el: El | null = l.a; el && el !== list; el = el.up) path = `${el.tag}>${path}`;
    join(`${l.heading} ${list?.i ?? "page"}>${path}`, k);
  });
  const groups = new Map<number, Link[]>();
  links.forEach((l, k) => { const r = root(k), g = groups.get(r); if (g) g.push(l); else groups.set(r, [l]); });
  return [...groups.values()];
}

/** Each address once, where it comes first; of several links in one post, the one that is a heading. */
function once(links: readonly Link[]): Link[] {
  const by = new Map<string, Link>();
  for (const l of links) { const had = by.get(l.key); if (!had || (l.heading && !had.heading)) by.set(l.key, had ? { ...l, a: l.a } : l); }
  return [...by.values()].sort((x, y) => x.a.i - y.a.i);
}

// ------------------------------------------------------------------ one post

interface Item { link: Link; /** The elements that belong to it: its own, and what follows it up to the next post when the list is flat. */ from: number; to: number; at?: number; summary: string; shop: boolean }

const SUMMARY_NAME = /(?:^|[-_])(?:summary|excerpt|description|desc|dek|intro|teaser|standfirst|snippet|lede?)(?:$|[-_])/;

function readItem(page: Page, link: Link, from: number, to: number, now: number): Item {
  const els = page.els.slice(from, Math.min(to, from + 400) + 1);
  let at: number | undefined, summary = "", prices = false;
  for (const e of els) {
    if (at === undefined && (e.tag === "time" || e.attrs.datetime || (e.attrs.itemprop ?? "").toLowerCase() === "datepublished")) at = dateOf(e.attrs.datetime || e.attrs.content || page.text(e, 60), now);
    if (e.attrs.itemprop === "price") prices = true;
  }
  const named = link.named;
  for (const e of els) {
    if (inside(named, e) || inside(e, named) || page.skips(e)) continue;
    const text = page.text(e, 700);
    if (!text) continue;
    if (text.length <= 60) {
      if (PRICE.test(text) || TO_BASKET.test(text)) prices = true;
      at ??= dateOf(text, now);
    } else if (!summary && (e.tag === "p" || e.names.some((n) => SUMMARY_NAME.test(n))) && weight(text) >= 30 && text !== link.title) summary = text;
  }
  // A date written beside the link, in no element of its own: "<li>2026-12-15 <a>".
  const first = els[0], last = page.els[to];
  if (at === undefined && first && last) {
    at = dateOf(textBetween(page.texts, first.from, Math.min(named.from, link.a.from), 60), now);
    const after = at === undefined ? textBetween(page.texts, Math.max(named.to, link.a.to), last.to, 80) : "";
    if (after.length <= 60) at ??= dateOf(after, now);
  }
  if (!summary && first?.tag === "li" && last) {
    const rest = textBetween(page.texts, Math.max(named.to, link.a.to), Math.max(first.to, last.to), 700).replace(/^[\s:,.–—-]+/, "");
    if (weight(rest) >= 30) summary = rest;
  }
  at ??= dateOf(/\/((?:19|20)\d\d[/-]\d{1,2}[/-]\d{1,2})(?=[/_-]|$)/.exec(pathOf(link.url))?.[1], now);
  return { link, from, to, ...(at !== undefined ? { at } : {}), summary: cutAtWord(summary, LIMITS.summary), shop: prices };
}

function readItems(page: Page, links: readonly Link[], now: number): Item[] {
  const own = itemsOf(links);
  const read = links.map((l, k) => { const el = own[k] ?? l.a; return readItem(page, l, el.i, el.last, now); });
  // A flat list: the headline, its date and its first lines stand beside each other, not inside one element.
  const flat = links.every((_, k) => { const up = own[k]?.up, next = own[k + 1]; return !next || next.up === up; });
  if (!flat || links.length < 2 || read.filter((r) => r.at !== undefined || r.summary).length > links.length / 2) return read;
  // A page may leave out its <body>, and then nothing is around them.
  const siblings = (el: El): El[] => (el.up ? page.within(el.up, 20_000) : page.els.slice(0, 20_000)).filter((e) => e.up === el.up);
  const row = siblings(own[0] as El), first = row.indexOf(own[0] as El);
  const leads = first > 0 && isDate(page.text(row[first - 1] as El, 60));
  return links.map((l, k) => {
    const el = own[k] as El, next = own[k + 1], place = row.indexOf(el);
    const start = leads ? row[place - 1] ?? el : el;
    let end = next ? row.indexOf(next) - (leads ? 2 : 1) : place + 6;
    end = Math.max(place, Math.min(end, row.length - 1, place + 40));
    return readItem(page, l, start.i, (row[end] ?? el).last, now);
  });
}

// ------------------------------------------------------------------ is it a list of posts?

const share = <T>(list: readonly T[], is: (v: T) => boolean): number => (list.length ? list.filter(is).length / list.length : 0);
const middle = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

interface Judged { items: Item[]; sure: number; score: number; place: string }

function judge(page: Page, group: readonly Link[], places: Map<El, string>, prose: readonly { i: number; weight: number }[], o: { place?: string; article: boolean; blog: boolean; now: number }): Judged | undefined {
  // What stands in one list again and again is what the posts are about, not one of them.
  const times = new Map<string, number>();
  for (const l of group) times.set(l.key, (times.get(l.key) ?? 0) + 1);
  let links = once(group.filter((l) => (times.get(l.key) ?? 0) < 3));
  const again = o.place !== undefined && links.some((l) => placeOf(l.a, places) === o.place);
  if (links.length < (again ? 1 : 2)) return undefined;
  let items = readItems(page, links, o.now);
  if (share(items, (i) => i.at !== undefined) >= 0.5) {
    // Two lists of one shape, and only one of them has dates: the other is a menu.
    const own = itemsOf(links), dated = new Set(own.filter((_, k) => items[k]?.at !== undefined).map((el) => el.up));
    links = links.filter((_, k) => dated.has(own[k]?.up ?? null));
    if (links.length < items.length) items = readItems(page, links, o.now);
  }
  const n = items.length, dated = share(items, (i) => i.at !== undefined), headings = share(links, (l) => l.heading), says = middle(links.map((l) => weight(l.title)));
  const start = items[0]?.from ?? 0;
  if (share(links, (l) => l.loose === true) > 0.5 && dated < 0.8) return undefined;
  if (n === 2 && !again && !(headings === 1 && dated === 1)) return undefined;
  if (share(items, (i) => i.shop) >= 0.4 || share(links, (l) => SHOP_PATH.test(l.url)) >= 0.5) return undefined;
  // Several of them in one header are the site's own links, not posts.
  const headers = new Set(links.map((l) => upTo(l.a, 40, (e) => e.tag === "header")?.i ?? -1));
  if (!headers.has(-1) && headers.size <= n / 2) return undefined;
  // A long text that is not part of any of them: this page is an article, and these links stand around it.
  const apart = prose.filter((p) => !items.some((i) => p.i >= i.from && p.i <= i.to));
  const before = apart.reduce((sum, p) => (p.i < start ? sum + p.weight : sum), 0), all = apart.reduce((sum, p) => sum + p.weight, 0);
  if (before > (o.article ? 300 : 900) || all > (o.article ? 900 : 3000)) return undefined;

  const over = [...page.headings].reverse().find((h) => h.i < start && !links.some((l) => inside(l.named, h) || inside(h, l.named)) && start - h.i < 60);
  const label = over ? page.text(over, 80) : "";
  let sure = 0.2 + 0.3 * headings + 0.35 * dated + 0.15 * share(links, (l) => namesAPost(l.url)) + 0.1 * share(items, (i) => i.summary !== "");
  sure += says >= 30 ? 0.2 : says >= 20 ? 0.12 : says >= 16 ? 0.06 : says >= 12 ? 0 : dated > 0.5 ? -0.05 : -0.35;
  sure += n >= 8 ? 0.08 : n >= 5 ? 0.04 : 0;
  if (headings < 0.5 && dated < 0.5 && n < 5) sure -= 0.25;
  if (upTo(links[0]?.a as El, 60, (e) => e.tag === "main" || (e.attrs.role ?? "") === "main")) sure += 0.05;
  if (OTHER_LIST.test(label)) sure -= 0.35;
  // Does the page itself call them posts: over the list, around it, or in its own address?
  const called = NEWEST_LIST.test(label) || /^(?:19|20)\d\d$/.test(label) || upTo(links[0]?.a as El, 6, (e) => e.names.some((x) => x.length < 60 && LIST_NAME.test(x))) !== undefined;
  if (called && !OTHER_LIST.test(label)) sure += 0.1;
  if (o.blog) sure += 0.1;
  // With no date and no such word, a list of links may be a manual's contents, services or questions.
  if (dated < 0.5 && !called && !o.blog) sure = headings < 0.5 ? Math.min(sure, SURE_ENOUGH - 0.05) : sure - 0.2;
  sure = Math.min(1, Math.max(0, sure));
  if (sure < (again ? SURE_AGAIN : SURE_ENOUGH)) return undefined;
  const counts = new Map<string, number>();
  for (const l of links) { const p = placeOf(l.a, places); counts.set(p, (counts.get(p) ?? 0) + 1); }
  const place = again && o.place ? o.place : ([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
  return { items, sure, score: sure * sure * Math.sqrt(Math.min(n, 30)) * (0.5 + Math.min(says, 40) / 40) * (again ? 100 : 1), place }; // the list read before wins over any other
}

/** The story at the top of a front page is larger than the others and shaped differently: a headline in the same part of the page joins them. */
function withLead(page: Page, best: Judged, links: readonly Link[], now: number): Item[] {
  const items = best.items, firstItem = items[0], lastItem = items[items.length - 1];
  if (!firstItem || !lastItem || items.length < 3) return items;
  let list: El | null = page.els[firstItem.from] ?? null;
  while (list && list.last < lastItem.to) list = list.up;
  if (!list || list.tag === "body" || list.tag === "html") return items;
  const had = new Set(items.map((i) => i.link.key));
  const lead = once(links).filter((l) => l.heading && !had.has(l.key) && l.a.i < firstItem.from && inside(l.a, list as El) && weight(l.title) >= 16 && namesAPost(l.url)).slice(0, 5);
  return lead.length ? [...readItems(page, lead, now), ...items] : items;
}

/** The paragraphs of the page that are a text of its own: not the first lines on a card that leads to a post. */
function proseOf(page: Page, links: readonly Link[]): { i: number; weight: number }[] {
  // Of a page with more links than are looked at, only the part with those links.
  const end = links.length && page.els.filter((e) => e.tag === "a").length > LINKS_MAX ? links[links.length - 1]?.a.i ?? 0 : Number.POSITIVE_INFINITY;
  const all = page.els.flatMap((e) => {
    if (e.tag !== "p" || e.i > end || page.skips(e) || upTo(e, 6, (o) => o.tag === "a")) return [];
    const w = weight(page.text(e, 1500));
    return w >= 40 ? [{ i: e.i, weight: w }] : [];
  });
  const cards = itemsOf(once(links.filter((l) => l.heading)));
  if (cards.length < 3) return all;
  const lines = new Set(cards.flatMap((c) => { const own = all.filter((p) => p.i >= c.i && p.i <= c.last); return own.length <= 3 ? own : []; }));
  return all.filter((p) => !lines.has(p));
}

// ------------------------------------------------------------------ the page's name

function nameOf(page: Page, url: string): string {
  const meta = (key: string) => page.els.find((e) => e.tag === "meta" && (e.attrs.property ?? e.attrs.name ?? "").toLowerCase() === key)?.attrs.content;
  const line = (s: string | undefined) => cutAtWord(textBetween([s ?? ""], 0, 1, 300), 120);
  const site = line(meta("og:site_name"));
  if (site) return site;
  const tab = page.els.find((e) => e.tag === "title"), title = tab ? page.text(tab, 300) : "";
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  // "Blog | Harbour Notes" on harbournotes.example is Harbour Notes.
  const host = plain(siteOf(url).split(".").slice(0, -1).join(""));
  const part = title.split(/\s+[|–—·•:»›\\/-]\s+|\s*[|｜]\s*/).find((s) => { const p = plain(s); return p.length > 2 && (host.includes(p) || p.includes(host)); });
  return line(part || title) || siteOf(url);
}

// ------------------------------------------------------------------ all of it

/**
 * The posts a page lists, newest first where all have a date and otherwise in its order, or null when it is not a page that lists posts. `url` is where the page was read from;
 * `place` is what the last check answered, so that a page with several lists goes on being read at the same one.
 */
export function postsFromPage(html: string, url: string, o: { now?: number; place?: string } = {}): PagePosts | null {
  const now = o.now ?? Date.now();
  if (!/<a\s/i.test(html)) return null;
  const page = new Page(pageTree(html));
  const base = absolute(page.els.find((e) => e.tag === "base" && e.attrs.href)?.attrs.href, url) ?? url;
  const links = findLinks(page, url, base);
  if (!links.length) return null;
  const places = new Map<El, string>();
  const prose = proseOf(page, links);
  const article = page.els.some((e) => e.tag === "meta" && (e.attrs.property ?? "").toLowerCase() === "og:type" && /^(?:article|product)/i.test(e.attrs.content ?? ""));
  const h1 = page.headings.find((h) => h.tag === "h1");
  const blog = BLOG_PATH.test(`${pathOf(url)}/`) || (h1 !== undefined && NEWEST_LIST.test(page.text(h1, 80)));
  let best: Judged | undefined;
  for (const group of groupsOf(links, places)) {
    const j = judge(page, group, places, prose, { article, blog, now, ...(o.place !== undefined ? { place: o.place } : {}) });
    if (j && (!best || j.score > best.score)) best = j;
  }
  if (!best) return null;
  const found = withLead(page, best, links, now);
  // An archive may begin with its oldest. Where every post has a date, the newest are the ones to take.
  const items = (found.every((i) => i.at !== undefined) ? found.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : found).slice(0, POSTS_MAX);
  const posts = items.map(({ link, at, summary }): ParsedPost => {
    const title = cutAtWord(link.title, LIMITS.title), text = paragraphs(summary);
    return { id: hash(link.key), url: link.url, title, ...(at !== undefined ? { at } : {}), html: text, short: "", whole: false, stamp: hash(`${title}\n${text}`) };
  });
  return { title: nameOf(page, url), home: withoutHash(url), posts, place: best.place, sure: Math.round(best.sure * 100) / 100 };
}
