// What a site sends when asked for its posts: RSS 2.0 and its older forms, RSS 1.0, Atom and JSON Feed, read into one shape.
//
// Real feeds break every rule there is, so this reads what is there and leaves out what it cannot. It works in two steps because a
// site is asked every hour and mostly has nothing new: `parseFeed` is cheap and names every post, `describePost` reads one post's text
// and is only called for a new or edited one.
import { countWords } from "./cadence";
import { faceOf } from "./face";
import { hash, sampleHash } from "./hash";
import { countOf, decide, fileOf, secondsOf, type PlaysHint } from "./playsIn";
import { cutAtWord, escapeHtml, fold, plainText, tagEnd, titleText } from "./text";
import { LIMITS, type Plays } from "./types";
import { absolute, addressKey, originOf, siteOf, withoutHash, withoutTracking } from "./url";
import { withoutAddresses } from "./words";
import { elements, innerHtml, parseXml, textOf, type XmlNode } from "./xml";

export interface ParsedPost {
  /** The same on every check: from the post's own id, else its address, else its title and date. */
  id: string;
  /** Changes when the post was edited. */
  stamp: string;
  /** Empty when the site gives none; `describePost` then makes one from the text. */
  title: string;
  url: string;
  author?: string;
  /** When the site says it was published. */
  at?: number;
  /** The post as HTML text: everything the feed has of it. */
  html: string;
  /** A separate short text, when the feed has both. */
  short: string;
  /** The site's own labels for it: plain words, at most LIMITS.topics. */
  topics?: string[];
  /** The feed says that `html` is the whole post, not a description of it. */
  whole: boolean;
  /** Something to watch or to hear: `html` is then its description, and its picture is here and not in it. */
  plays?: Plays;
  /** The address of the picture that stands for it in a list (core/face.ts). */
  picture?: string;
}

export interface ParsedFeed { title: string; home: string; posts: ParsedPost[] }

export interface PostText { title: string; summary: string; words: number; partial: boolean; html: string; cut: boolean }

/** Characters read of one feed. More is a feed gone wrong. */
const FEED_MAX = 6_000_000;
/** Posts named per feed before the newest are chosen: some feeds list a whole archive, oldest first. */
const ITEMS_MAX = 5000;
const DAY = 86_400_000;

// ------------------------------------------------------------------ dates

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Hours from UTC of the zone names RFC 822 has, and a few that feeds use. */
const ZONES: Record<string, number> = { ut: 0, utc: 0, gmt: 0, z: 0, est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7, bst: 1, cet: 1, cest: 2, ist: 5.5, jst: 9 };

function zoneMinutes(z: string | undefined): number {
  if (!z) return 0;
  const m = /^([+-])(\d{2}):?(\d{2})?$/.exec(z);
  if (m) return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  return (ZONES[z.toLowerCase()] ?? 0) * 60;
}

/**
 * A date as feeds write it: RFC 822 ("Tue, 03 Jun 2025 09:39:21 GMT") or ISO 8601, each with the slips that are common. Undefined for
 * anything else and for a year no blog has. One that is more than a day ahead is a mistake at the site, and becomes now.
 */
export function parseDate(text: string | undefined, now: number): number | undefined {
  const s = (text ?? "").trim().slice(0, 80);
  let t: number | undefined;
  const iso = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?\s*(Z|[A-Z]{2,4}|[+-]\d{2}:?(?:\d{2})?)?)?/i.exec(s);
  if (iso) t = stamp(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3] ?? 1), iso[4], iso[5], iso[6], iso[7]);
  else {
    const rfc = /^(?:[a-z\u00c0-\uffff]+\.?,?\s+)?(\d{1,2})[\s-]+([a-z]{3})[a-z]*\.?,?[\s-]+(\d{4}|\d{2})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([A-Z]{1,5}|[+-]\d{2}:?\d{2})?)?/i.exec(s);
    const us = rfc ? null : /^(?:[a-z]+,\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([A-Z]{1,5}|[+-]\d{2}:?\d{2})?)?/i.exec(s);
    if (rfc) t = stamp(year(rfc[3]), MONTHS.indexOf((rfc[2] ?? "").toLowerCase()), Number(rfc[1]), rfc[4], rfc[5], rfc[6], rfc[7]);
    else if (us) t = stamp(Number(us[3]), MONTHS.indexOf((us[1] ?? "").toLowerCase()), Number(us[2]), us[4], us[5], us[6], us[7]);
  }
  if (t === undefined) return undefined;
  return t > now + DAY ? now : t;
}

const year = (s: string | undefined): number => { const n = Number(s); return n < 70 ? 2000 + n : n < 100 ? 1900 + n : n; };

function stamp(y: number, month: number, d: number, h = "0", min = "0", sec = "0", zone?: string): number | undefined {
  if (y < 1980 || y > 2200 || month < 0 || month > 11 || d < 1 || d > 31 || Number(h) > 24 || Number(min) > 59) return undefined;
  return Date.UTC(y, month, d, Number(h), Number(min) - zoneMinutes(zone), Math.min(59, Number(sec)));
}

// ------------------------------------------------------------------ reading XML

/** The first element `name` of one of `spaces` directly inside `node` that holds something. */
function kid(node: XmlNode, name: string, ...spaces: string[]): XmlNode | undefined {
  let empty: XmlNode | undefined;
  for (const k of node.kids) {
    if (typeof k === "string" || k.name !== name || !spaces.includes(k.ns)) continue;
    if (k.kids.length || Object.keys(k.attrs).length) return k;
    empty ??= k;
  }
  return empty;
}
const kidsOf = (node: XmlNode, name: string, ...spaces: string[]): XmlNode[] => elements(node).filter((k) => k.name === name && spaces.includes(k.ns));
/** What an element holds as HTML, whether the site escaped it, put it in CDATA or wrote its tags straight into the feed. */
const htmlOf = (node: XmlNode | undefined): string => (!node ? "" : (node.kids.some((k) => typeof k !== "string") ? innerHtml(node) : textOf(node)).trim());
const line = (s: string, max: number): string => cutAtWord(fold(s), max);

/** A person's name from "me@example.com (Name)" and the like. An address alone names nobody, and is not kept. */
function authorName(raw: string): string | undefined {
  const s = titleText(raw.slice(0, 500));
  const inside = /\(([^()]+)\)\s*$/.exec(s)?.[1] ?? s.replace(/<?[^\s<>@]+@[^\s<>]+>?/g, "").trim();
  return inside ? line(inside, 80) : undefined;
}

/** A post's own picture, put before its text when the text has none. */
const withPicture = (html: string, picture: string | undefined): string =>
  picture && !/<img[\s>]/i.test(html) ? `<p><img src="${escapeHtml(picture)}" alt=""></p>${html}` : html;

function mediaOf(item: XmlNode, base: string): { picture?: string; text: string; hint?: PlaysHint } {
  const groups = kidsOf(item, "group", "media"), beside = kidsOf(item, "content", "media");
  let picture: string | undefined, text = "";
  for (const g of [item, ...groups]) {
    for (const m of kidsOf(g, "content", "media")) if (m.attrs.medium === "image" || m.attrs.type?.startsWith("image/")) picture ??= absolute(m.attrs.url, base);
    picture ??= absolute(kid(g, "thumbnail", "media")?.attrs.url, base);
    const d = kid(g, "description", "media");
    if (d && !text) text = d.attrs.type === "html" ? htmlOf(d) : paragraphs(textOf(d));
  }
  const attached = [...kidsOf(item, "enclosure", ""), ...kidsOf(item, "link", "atom", "").filter((l) => l.attrs.rel === "enclosure").map((l) => ({ ...l, attrs: { ...l.attrs, url: l.attrs.href ?? "" } as Record<string, string> }))].slice(0, 20);
  for (const e of attached) if (e.attrs.type?.startsWith("image/")) picture ??= absolute(e.attrs.url, base);
  // Vimeo puts the picture of a video inside its `media:content`.
  for (const m of beside) if (kid(m, "player", "media")) picture ??= absolute(kid(m, "thumbnail", "media")?.attrs.url, base);
  const own = (name: string) => textOf(kid(item, name, "itunes")).trim();
  const player = [item, ...groups, ...beside].some((n) => kid(n, "player", "media") ?? kid(n, "embed", "media"));
  const files = [
    ...attached.flatMap((e) => { const f = fileOf({ url: e.attrs.url, type: e.attrs.type }, base); return f ? [{ ...f, own: true as const }] : []; }),
    ...groups.flatMap((g) => kidsOf(g, "content", "media").slice(0, 20)).flatMap((m) => fileOf({ url: m.attrs.url, type: m.attrs.type, medium: m.attrs.medium, lasts: m.attrs.duration }, base) ?? []),
  ];
  const page = textOf(kid(item, "videoid", "yt")).trim() ? "video" : player ? "player" : undefined;
  if (!page && !files.length) return { ...(picture ? { picture } : {}), text };
  const seconds = secondsOf(own("duration")) ?? secondsOf(beside.find((m) => m.attrs.duration)?.attrs.duration), episode = countOf(own("episode")), season = countOf(own("season"));
  const face = absolute(kid(item, "image", "itunes")?.attrs.href || undefined, base) ?? picture;
  return { ...(picture ? { picture } : {}), text, hint: { files, ...(page ? { page } : {}), ...(seconds !== undefined ? { seconds } : {}), ...(episode !== undefined ? { episode } : {}), ...(season !== undefined ? { season } : {}), ...(face ? { picture: face } : {}) } };
}

/** Plain text as HTML, keeping its line breaks. */
export const paragraphs = (text: string): string =>
  text.trim() ? text.trim().split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`).join("") : "";

/** A site's labels as single lines of words, each once. An address says nothing to a person, and is no label. */
function topicsOf(raw: readonly string[]): { topics?: string[] } {
  const out = new Map<string, string>();
  for (const r of raw.slice(0, 60)) {
    const t = line(titleText(r.slice(0, 500)), LIMITS.topic), key = t.toLowerCase();
    if (/\p{L}|\p{N}/u.test(t) && !/^https?:/i.test(t) && !out.has(key)) out.set(key, t);
    if (out.size === LIMITS.topics) break;
  }
  return out.size ? { topics: [...out.values()] } : {};
}

/** Before it is decided what the post is: with its picture and what it says there is to play. */
type Raw = Omit<ParsedPost, "id" | "stamp" | "plays" | "picture"> & { guid: string; picture?: string | undefined; hint?: PlaysHint | undefined };

function rssItem(item: XmlNode, base: string, now: number): Raw {
  const text = (name: string, ...ns: string[]) => textOf(kid(item, name, ...ns)).trim();
  const guid = kid(item, "guid", ""), guidText = textOf(guid).trim() || (item.attrs["rdf:about"] ?? "");
  const permalink = guidText && guid?.attrs.ispermalink?.toLowerCase() !== "false" && /^https?:/i.test(guidText) ? guidText : "";
  const url = [text("origlink", "feedburner"), text("link", ""), item.attrs["rdf:about"] ?? "", permalink, kid(item, "link", "atom")?.attrs.href ?? "", kid(item, "enclosure", "")?.attrs.url ?? ""]
    .map((u) => (u ? absolute(u, base) : undefined)).find((u) => u !== undefined) ?? "";
  const full = htmlOf(kid(item, "encoded", "content")) || htmlOf(kid(item, "body", "xhtml")) || htmlOf(kid(item, "content", "atom"));
  const description = htmlOf(kid(item, "description", "")) || htmlOf(kid(item, "summary", "atom", "itunes"));
  const media = mediaOf(item, base);
  const author = authorName(text("creator", "dc") || text("author", "") || textOf(kid(kid(item, "author", "atom") ?? item, "name", "atom")) || text("author", "itunes"));
  const at = parseDate(text("pubdate", "") || text("date", "dc", "") || text("published", "atom") || text("updated", "atom") || text("created", "dc"), now);
  const topics = topicsOf([...kidsOf(item, "category", ""), ...kidsOf(item, "subject", "dc"), ...kidsOf(item, "category", "atom")].map((c) => textOf(c) || (c.attrs.label ?? c.attrs.term ?? "")));
  return { ...topics, guid: guidText, title: line(titleText(htmlOf(kid(item, "title", ""))), LIMITS.title), url, ...(author ? { author } : {}), ...(at !== undefined ? { at } : {}), html: full || description || media.text, short: full ? description : "", whole: !!full, picture: media.picture, hint: media.hint };
}

/** An Atom text element (title, summary, content) as HTML, by its `type`. */
function atomText(node: XmlNode | undefined): string {
  if (!node) return "";
  const type = (node.attrs.type ?? "text").toLowerCase();
  if (type === "xhtml" || type.includes("xml")) return htmlOf(elements(node).find((k) => k.name === "div") ?? node);
  if (type.includes("html")) return htmlOf(node);
  return node.kids.some((k) => typeof k !== "string") ? innerHtml(node) : paragraphs(textOf(node));
}

/** The page an Atom element is about: its `alternate` link, a web page before anything else. */
function atomLink(node: XmlNode, base: string): string | undefined {
  const links = kidsOf(node, "link", "atom", "").filter((l) => l.attrs.href && (l.attrs.rel ?? "alternate") === "alternate");
  const best = links.find((l) => (l.attrs.type ?? "text/html").includes("html")) ?? links[0];
  return best ? absolute(best.attrs.href, absolute(best.attrs["xml:base"], base) ?? base) : undefined;
}

function atomEntry(entry: XmlNode, feedBase: string, now: number): Raw {
  const base = absolute(entry.attrs["xml:base"], feedBase) ?? feedBase;
  const text = (name: string) => textOf(kid(entry, name, "atom", "")).trim();
  const content = kid(entry, "content", "atom", ""), summary = kid(entry, "summary", "atom", "");
  // `src` says that the text is somewhere else.
  const full = content && !content.attrs.src ? atomText(content) : "";
  const media = mediaOf(entry, base), id = text("id");
  const titleNode = kid(entry, "title", "atom", "");
  const title = (titleNode?.attrs.type ?? "text").toLowerCase() === "text" ? fold(textOf(titleNode)) : titleText(atomText(titleNode));
  const url = atomLink(entry, base) ?? (/^https?:/i.test(id) ? absolute(id) : undefined) ?? "";
  const author = authorName(textOf(kid(kid(entry, "author", "atom", "") ?? entry, "name", "atom", "")));
  const at = parseDate(text("published") || text("issued") || text("updated") || text("modified") || text("created"), now);
  const topics = topicsOf(kidsOf(entry, "category", "atom", "").map((c) => c.attrs.label || c.attrs.term || textOf(c)));
  return { ...topics, guid: id, title: line(title, LIMITS.title), url, ...(author ? { author } : {}), ...(at !== undefined ? { at } : {}), html: full || atomText(summary) || media.text, short: full ? atomText(summary) : "", whole: !!full, picture: media.picture, hint: media.hint };
}

function readXml(src: string, feedUrl: string, now: number): { title: string; home: string | undefined; raw: Raw[]; /** The picture of a show. */ face?: string | undefined } | null {
  // Some sites print a warning or blank lines before the feed. What counts is where it starts, and that it is not a web page.
  const start = /<(?:[a-z][\w-]*:)?(?:rss|feed|rdf)[\s>]/i.exec(src.slice(0, 20_000));
  if (!start || /<html[\s>]/i.test(src.slice(0, start.index))) return null;
  const root = elements(parseXml(src.slice(start.index)))[0];
  if (!root) return null;
  const base = absolute(root.attrs["xml:base"], feedUrl) ?? feedUrl;
  if (root.name === "feed") {
    const title = kid(root, "title", "atom", "");
    return { title: titleText(atomText(title)), home: atomLink(root, base), raw: kidsOf(root, "entry", "atom", "").slice(0, ITEMS_MAX).map((e) => atomEntry(e, base, now)) };
  }
  const channel = kid(root, "channel", "") ?? root;
  const inside = absolute(channel.attrs["xml:base"], base) ?? base;
  const items = [...kidsOf(channel, "item", ""), ...(channel === root ? [] : kidsOf(root, "item", ""))].slice(0, ITEMS_MAX);
  const link = kidsOf(channel, "link", "").map((l) => textOf(l).trim()).find(Boolean) ?? kidsOf(channel, "link", "atom").find((l) => (l.attrs.rel ?? "alternate") === "alternate")?.attrs.href;
  const home = link ? absolute(link, inside) : undefined;
  const face = absolute(kid(channel, "image", "itunes")?.attrs.href || undefined, inside) ?? absolute(textOf(kid(kid(channel, "image", "") ?? channel, "url", "")).trim() || undefined, inside);
  return { title: titleText(htmlOf(kid(channel, "title", ""))), home, face, raw: items.map((i) => rssItem(i, absolute(i.attrs["xml:base"], inside) ?? inside, now)) };
}

// ------------------------------------------------------------------ JSON Feed

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function readJson(src: string, feedUrl: string, now: number): ReturnType<typeof readXml> {
  let doc: Record<string, unknown>;
  try { doc = obj(JSON.parse(src)); } catch { return null; }
  if (!Array.isArray(doc.items) || !(str(doc.version).includes("jsonfeed.org") || typeof doc.title === "string")) return null;
  const home = absolute(str(doc.home_page_url) || undefined, feedUrl);
  const raw = doc.items.slice(0, ITEMS_MAX).map((v): Raw => {
    const i = obj(v), first = Array.isArray(i.authors) ? obj(i.authors[0]) : obj(i.author);
    const author = authorName(str(first.name)), at = parseDate(str(i.date_published) || str(i.date_modified), now);
    const full = str(i.content_html) || paragraphs(str(i.content_text)), short = paragraphs(str(i.summary));
    const picture = absolute(str(i.image) || str(i.banner_image) || undefined, feedUrl);
    const files = (Array.isArray(i.attachments) ? i.attachments.slice(0, 20) : []).flatMap((v) => { const a = obj(v), f = fileOf({ url: str(a.url), type: str(a.mime_type), lasts: str(a.duration_in_seconds) }, feedUrl); return f ? [{ ...f, own: true as const }] : []; });
    return { ...topicsOf(Array.isArray(i.tags) ? i.tags.slice(0, 60).map(str) : []), guid: str(i.id), title: line(str(i.title), LIMITS.title), url: absolute(str(i.url) || str(i.external_url) || str(i.id) || undefined, home ?? feedUrl) ?? "", ...(author ? { author } : {}), ...(at !== undefined ? { at } : {}), html: full || short, short: full ? short : "", whole: !!full, picture, ...(files.length ? { hint: { files, ...(picture ? { picture } : {}) } } : {}) };
  });
  return { title: str(doc.title), home, raw };
}

// ------------------------------------------------------------------ a feed

/** A guid that is an address keeps its id when the site moves to https or drops "www.". */
const idSource = (guid: string): string => (/^https?:/i.test(guid) ? addressKey(guid) : guid);

/**
 * A feed's name, its site and its newest posts (at most LIMITS.postsPerSite, newest first), or null when `text` is not a feed.
 * `feedUrl` is the address it came from.
 */
export function parseFeed(text: string, feedUrl: string, now = Date.now()): ParsedFeed | null {
  const src = text.slice(0, FEED_MAX);
  const head = /^[\s\ufeff]*(\S)/.exec(src.slice(0, 1000))?.[1];
  const read = head === "{" ? readJson(src, feedUrl, now) : readXml(src, feedUrl, now);
  if (!read) return null;
  const home = withoutHash(read.home ?? `${originOf(feedUrl)}/`);
  const seen = new Map<string, string>();
  const posts: (Omit<ParsedPost, "stamp" | "picture"> & Pick<Raw, "picture" | "hint">)[] = [];
  /** How many posts have this address: a show may give every episode its own page's. */
  const at = new Map<string, number>([[addressKey(home), 2]]);
  for (const { guid, ...r } of read.raw) {
    if (!r.url && !r.title && !r.html) continue;
    const url = r.url ? withoutTracking(r.url) : home;
    let source = guid ? idSource(guid) : r.url ? addressKey(url) : `${r.title}\n${r.at ?? ""}`;
    let id = hash(source);
    const other = seen.get(id);
    if (other !== undefined) {
      // The same post twice, or a site that gives all its posts one id.
      if (other === url + r.title) continue;
      source = `${source}\n${url}\n${r.title}`;
      id = hash(source);
      if (seen.has(id)) continue;
    }
    seen.set(id, url + r.title);
    at.set(addressKey(url), (at.get(addressKey(url)) ?? 0) + 1);
    posts.push({ ...r, id, url });
  }
  // The site's own order decides between posts without a date and posts with the same one.
  const order = new Map(posts.map((p, i) => [p, i]));
  if (posts.some((p) => p.at !== undefined)) posts.sort((a, b) => (b.at ?? now) - (a.at ?? now) || (order.get(a) ?? 0) - (order.get(b) ?? 0));
  /** What each of the newest is. A post to watch or to hear has its picture beside its text; an article has it in it. */
  const whatItIs = ({ picture, hint, ...p }: (typeof posts)[number]): ParsedPost => {
    const face = hint?.picture ?? (hint?.page || hint?.files[0]?.kind === "watch" ? undefined : read.face);
    const plays = hint && decide({ ...hint, ...(face ? { picture: face } : {}) }, { url: p.url === home ? "" : p.url, words: () => countWords(plainText(p.html)) });
    const html = plays ? p.html : withPicture(p.html, picture);
    // Two episodes at one address would be one page to save and to mark.
    const url = plays && (at.get(addressKey(p.url)) ?? 0) > 1 ? plays.url : p.url;
    const shows = plays ? undefined : faceOf(html, p.url, picture);
    return { ...p, url, html, ...(plays ? { plays } : {}), ...(shows ? { picture: shows } : {}), stamp: sampleHash(`${p.title}\n${html}`) };
  };
  return { title: line(read.title, 120) || siteOf(home) || siteOf(feedUrl), home, posts: posts.slice(0, LIMITS.postsPerSite).map(whatItIs) };
}

/** Words that end a text that goes on at the site. */
const GOES_ON = /(?:\[?(?:\u2026|\.\.\.)\]?|(?:continue reading|read more|read the rest|read full (?:article|post|story))[^.!?]{0,120})$/i;
/** What WordPress adds under every post in a feed. */
const FOOTER = /\s*The post .{1,300}? (?:first )?appeared first on .{1,200}$/i;
/** A description this long, in characters of plain text, is taken for the whole post. */
const WHOLE_FROM = 1500;

/** One post's text: its summary, how long it is, whether the site sent only the start of it, and the HTML to keep. */
export function describePost(p: Pick<ParsedPost, "title" | "html" | "short" | "whole" | "plays">): PostText {
  const text = plainText(p.html).replace(FOOTER, "");
  const short = p.short ? plainText(p.short).replace(FOOTER, "") : "";
  const from = (short.length >= 40 || !text ? short : text).slice(0, 4000);
  // The description of a video is half links; a list has no use for them.
  const summary = cutAtWord((p.plays ? withoutAddresses(from) : from).replace(GOES_ON, (m) => (/^(?:\[|\u2026|\.)/.test(m) ? "\u2026" : "")).trim(), LIMITS.summary);
  // A post without a title is a short note, and all of it is there. Otherwise a short description, or one that breaks off, is a start.
  const partial = p.plays ? false : p.whole ? text.length < WHOLE_FROM && GOES_ON.test(text) : !!p.title && (text.length < WHOLE_FROM || GOES_ON.test(text));
  let html = p.html, cut = false;
  if (html.length > LIMITS.body) {
    cut = true;
    html = html.slice(0, LIMITS.body);
    const lt = html.lastIndexOf("<");
    if (lt > html.length - 5000 && tagEnd(html, lt) < 0) html = html.slice(0, lt);
  }
  return { title: p.title || cutAtWord(text || short, 80) || "Untitled", summary, words: countWords(text), partial, html, cut };
}

// ------------------------------------------------------------------ feeds a page names

/** Kinds of feed as a page's head names them. WordPress also offers "application/json" for programs, which is not one. */
const FEED_TYPE = /^(?:application|text)\/(?:rss\+xml|atom\+xml|rdf\+xml|feed\+json|x-rss\+xml|xml)\b/i;

/** The feeds a page names in its head, whole addresses, comment feeds last. */
export function feedLinks(html: string, pageUrl: string): { url: string; title: string; comments: boolean }[] {
  const out: { url: string; title: string; comments: boolean }[] = [];
  const src = html.slice(0, 1_000_000);
  // A page may name another address as the start of its links.
  const baseTag = /<base\s[^>]{0,2000}>/i.exec(src.slice(0, 200_000))?.[0];
  const base = absolute(baseTag ? elements(parseXml(baseTag))[0]?.attrs.href : undefined, pageUrl) ?? pageUrl;
  const re = /<link\b/gi;
  for (let m = re.exec(src), n = 0; m && n < 500 && out.length < 20; m = re.exec(src), n++) {
    const end = tagEnd(src, m.index + 1);
    if (end < 0) break;
    re.lastIndex = end;
    const attrs = elements(parseXml(src.slice(m.index, end + 1)))[0]?.attrs ?? {};
    if (!/(?:^|\s)(?:alternate|feed)(?:\s|$)/i.test(attrs.rel ?? "") || !FEED_TYPE.test((attrs.type ?? "").trim())) continue;
    const url = absolute(attrs.href, base), title = fold(attrs.title ?? "");
    if (!url || out.some((o) => o.url === url)) continue;
    out.push({ url, title, comments: /comment/i.test(title) || /\/comments?(?:\/|$|\.|\?)/i.test(url) });
  }
  return out.sort((a, b) => Number(a.comments) - Number(b.comments));
}
