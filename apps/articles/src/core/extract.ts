// Finds the article in a whole web page: its title, who wrote it, the site's name and its blocks (core/blocks.ts).
//
// The idea is the Browser's reader mode (apps/browser/src/core/reader.ts), which cannot be imported from another app: text in
// paragraphs scores the elements around it, and the best-scoring element is the article. Two things differ. The page is read in
// passes over one flat list, so a page of two megabytes costs as much as its length and no more. And nothing is taken out of the
// document: what does not belong is put in a set the block reader passes by, so a wrong guess can be undone by trying again.
import { blockText, clip, cleanText, countWords, isHidden, linkAddress, nameOf, oneLine, parseHtml, pictureAddress, readBlocks, stepHeadings, textOf, walk, type ReadOptions } from "./blocks";
import { LIMITS, type Block } from "./types";

export interface PageArticle {
  title: string;
  byline?: string;
  site?: string;
  blocks: Block[];
  /** False when there is too little text to call an article; `blocks` is then the best there is. */
  readable: boolean;
}

const HTML_MAX = 2_500_000;
/** The words an article has at least. Fewer is a login page, a notice or a page its script would have written. */
const MIN_WORDS = 60;

const setOf = (names: string) => new Set(names.split(" "));

// ------------------------------------------------------------------ what the page says about itself

interface Said { title: string[]; author: string[]; site: string[]; picture?: string; pictureAlt?: string }

const texts = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.slice(0, 10).flatMap(texts) : v && typeof v === "object" ? texts((v as { name?: unknown }).name) : []);

/** Reads JSON-LD, the page's description of itself for search engines, for a headline, authors and the site's name. */
function readLinkedData(raw: string, said: Said) {
  if (raw.length > 300_000) return;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return; }
  const queue: unknown[] = [data];
  for (let i = 0; i < queue.length && i < 200; i++) {
    const v = queue[i];
    if (Array.isArray(v)) { queue.push(...v.slice(0, 100)); continue; }
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const type = texts(o["@type"]).join(" ");
    if (/Article|Posting|Report|Review/i.test(type)) {
      said.title.push(...texts(o.headline));
      const who = texts(o.author);
      if (who.length) said.author.push(who.slice(0, 4).join(", "));
      said.site.push(...texts(o.publisher));
    }
    if (o["@graph"]) queue.push(o["@graph"]);
    if (o.mainEntity) queue.push(o.mainEntity);
  }
}

/** The elements a page describes itself with, found in one pass. */
interface Marks { metas: Element[]; data: Element[]; base?: Element; tab?: Element; h1?: Element; author?: Element; named?: Element }

function findMarks(doc: Document): Marks {
  const m: Marks = { metas: [], data: [] };
  walk(doc.documentElement, 3_000_000, (node) => {
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    switch (nameOf(el)) {
      case "meta": if (m.metas.length < 500) m.metas.push(el); return false;
      case "script": if (m.data.length < 10 && /^application\/ld\+json/i.test(el.getAttribute("type")?.trim() ?? "")) m.data.push(el); return false;
      case "base": if (el.hasAttribute("href")) m.base ??= el; return false;
      case "title": m.tab ??= el; return false;
      case "style": case "svg": case "template": case "noscript": return false;
      case "h1": if (!isHidden(el)) m.h1 ??= el; break;
      default:
    }
    if (!m.author && (/(?:^|\s)author(?:\s|$)/i.test(el.getAttribute("rel") ?? "") || el.getAttribute("itemprop") === "author")) m.author = el;
    if (!m.named && /(?:^| )(?:byline|author name|post author|entry author|author)(?= |$)/.test(namesOf(el)) && !/comment/.test(namesOf(el))) m.named = el;
    return true;
  });
  return m;
}

function readMeta(marks: Marks, base: string): Said {
  const said: Said = { title: [], author: [], site: [] };
  const got = new Map<string, string>();
  for (const m of marks.metas) {
    const name = (m.getAttribute("property") ?? m.getAttribute("name") ?? "").trim().toLowerCase();
    const content = m.getAttribute("content")?.trim();
    if (name && content && !got.has(name)) got.set(name, content);
  }
  const put = (to: string[], ...names: string[]) => { for (const n of names) { const v = got.get(n); if (v) to.push(v); } };
  put(said.title, "og:title", "twitter:title");
  put(said.author, "author", "article:author", "parsely-author", "sailthru.author", "dc.creator", "dcterms.creator");
  put(said.site, "og:site_name", "application-name");
  for (const s of marks.data) readLinkedData(s.textContent ?? "", said);
  put(said.author, "twitter:creator");
  for (const n of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    said.picture ??= pictureAddress(got.get(n), base) ?? undefined;
  }
  said.pictureAlt = got.get("og:image:alt") ?? got.get("twitter:image:alt");
  return said;
}

/** Letters and figures only, so a title is recognised whatever dashes and quotes it is written with. */
const bare = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "");

/** "How bread rises | The Oven" without " | The Oven": when the end names the site, or is short and set off by a bar. */
function withoutSite(title: string, names: readonly string[]): string {
  const m = /^(.{8,})\s+([|\u2013\u2014\u00b7\u2022\u00ab\u00bb:/-]{1,2})\s+([^|\u2013\u2014\u00b7\u2022\u00ab\u00bb]{2,60})$/u.exec(title);
  if (!m?.[1] || !m[3]) return title;
  const end = bare(m[3]);
  const named = !!end && names.some((n) => { const b = bare(n); return !!b && (b === end || (end.length >= 4 && b.includes(end)) || (b.length >= 4 && end.includes(b))); });
  return named || (/[|\u00b7\u2022\u00ab\u00bb]/.test(m[2] ?? "") && m[3].length <= 40) ? m[1].trim() : title;
}

const cleanByline = (raw: string): string => {
  const s = oneLine(raw, 200).replace(/^(?:written |posted |words |story )?by[:\s]+/i, "").replace(/\s*[|\u00b7\u2022].*$/, "").trim();
  return !s || s.length > 100 || /^(?:https?:|www\.)/i.test(s) || /^[@\d\s]*$/.test(s) ? "" : s;
};

// ------------------------------------------------------------------ the page as a flat list

interface Rec {
  el: Element;
  tag: string;
  /** The place of the element around it in the list, always earlier; -1 for the first. */
  up: number;
  /** The class and id as lower-case words. */
  cls: string;
  /** Characters of text, of text inside links, and inside links to a place on this same page. */
  text: number; link: number; inPage: number;
  links: number;
  commas: number;
  /** Characters in paragraphs, outside links. */
  prose: number;
  /** It holds what an article is known by: a `main`, an `h1` or a marked article body. */
  core: boolean;
  articles: number;
  /** The nearest paragraph this is part of, or -1. */
  para: number;
  inLink: boolean; inHere: boolean;
  own: number;
  junk: boolean;
}

const NEVER = setOf("script style noscript template svg iframe canvas video audio object embed button select input textarea head title math");
const JUNK_TAG = setOf("nav footer dialog menu");
const JUNK_ROLE = /^\s*(?:navigation|banner|contentinfo|complementary|search|dialog|alertdialog|menu|menubar|toolbar|tablist)\b/i;
const PARA = setOf("p pre blockquote td li dd figcaption");

/** Words in a class or id that say an element is not the article, whatever else it is called. */
const JUNK_SURE = /(?:^| )(?:comments?|commentlist|disqus|respond|replies|share|shares|sharing|sharebar|sharedaddy|addtoany|social|socials|related|relatedposts|recirc|recirculation|recommended|recommendations?|newsletters?|subscribe|subscription|signup|mailchimp|cookies?|consent|gdpr|onetrust|advert|adverts|advertisement|adsbygoogle|sponsored|promo|promos|promotion|breadcrumbs?|pagination|pager|sidebar|outbrain|taboola|popup|modal|lightbox|paywall|trending|most read|read next|read more|up next|more from|more stories|author bio|author box|about author|donate|toc|table of contents|jump to|edit section|editsection|navbox|catlinks|site header|site footer|post navigation|nav links|print only|no print|noprint)(?= |$)/;
/** Words that say so only when nothing beside them says the opposite. */
const JUNK_MAYBE = /(?:^| )(?:ads?|nav|navbar|navigation|menu|widgets?|footer|header|masthead|skip|toolbar|banner|tags|tagcloud|meta|aside|popular|login|search|language|languages)(?= |$)/;
const LIKELY = /(?:^| )(?:article|articles|body|content|contents|entry|main|page|post|story|text|blog|prose|markdown)(?= |$)/;
/** Lines beside the title: who, when, how long. They are shown in the page's own head, so the article starts with the article. */
const ABOUT = /(?:^| )(?:byline|dateline|timestamp|pubdate|reading time|read time|posted on|published|publish date|entry date|post date|entry meta|post meta|article meta|post info|author name|author)(?= |$)/;
/** Notes that belong to the text although they stand in an `aside` or a `footer`. */
const NOTES = /(?:^| )(?:foot ?notes?|end ?notes?|notes?|callout|admonition|tip|warning|references)(?= |$)/;

const namesOf = (el: Element): string => {
  const raw = `${(el.getAttribute("class") ?? "").slice(0, 400)} ${(el.getAttribute("id") ?? "").slice(0, 100)}`;
  return raw.length < 2 ? "" : raw.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
};

function flatten(root: Element): Rec[] {
  const recs: Rec[] = [];
  const stack: { at: number; kids: ArrayLike<Node>; n: number; i: number }[] = [];
  const open = (el: Element, up: number) => {
    const tag = nameOf(el), parent = recs[up];
    const href = tag === "a" ? el.getAttribute("href") : null;
    const at = recs.length;
    recs.push({
      el, tag, up, cls: namesOf(el), text: 0, link: 0, inPage: 0, links: href === null ? 0 : 1, commas: 0, prose: 0, own: 0, articles: 0, junk: false,
      core: tag === "h1" || tag === "main" || /articlebody/i.test(el.getAttribute("itemprop") ?? ""),
      inLink: !!parent?.inLink || href !== null, inHere: !!parent?.inHere || !!href?.trim().startsWith("#"),
      para: parent && parent.para >= 0 ? parent.para : PARA.has(tag) ? at : -1,
    });
    stack.push({ at, kids: el.childNodes, n: el.childNodes.length, i: 0 });
  };
  open(root, -1);
  for (let f = stack[stack.length - 1]; f; f = stack[stack.length - 1]) {
    if (f.i >= f.n) { stack.pop(); continue; }
    const node = f.kids[f.i++];
    if (node?.nodeType === 1) {
      const el = node as Element;
      if (!NEVER.has(nameOf(el)) && !isHidden(el) && stack.length < 20_000) open(el, f.at);
    } else if (node?.nodeType === 3) {
      const s = (node.nodeValue ?? "").trim();
      const r = recs[f.at];
      if (!s || !r) continue;
      r.text += s.length;
      r.own += s.length;
      if (r.inLink) r.link += s.length;
      if (r.inHere) r.inPage += s.length;
      for (let k = 0; k < s.length; k++) { const c = s.charCodeAt(k); if (c === 44 || c === 0xff0c || c === 0x3001 || c === 0x60c) r.commas++; }
    }
  }
  return recs;
}

/** Adds up what is under each element. With `live`, what is under a set-aside element does not count for the ones around it. */
function addUp(recs: Rec[], live: boolean) {
  if (live) {
    for (const r of recs) { r.text = 0; r.link = 0; r.inPage = 0; r.prose = 0; r.articles = 0; }
    for (const r of recs) { r.text = r.own; if (r.inLink) r.link = r.own; if (r.inHere) r.inPage = r.own; }
  }
  for (let i = recs.length - 1; i >= 0; i--) {
    const r = recs[i];
    if (!r) continue;
    // Old pages break lines instead of writing paragraphs: an element with much text of its own is one.
    const isPara = r.para === i || (r.para < 0 && r.own >= 80 && !r.inLink);
    const words = r.text - r.link;
    if (isPara && words >= 25) r.prose = words;
    const up = recs[r.up];
    if (!up || (live && r.junk)) continue;
    up.text += r.text; up.link += r.link; up.inPage += r.inPage; up.prose += r.prose;
    up.articles += r.articles + (r.tag === "article" ? 1 : 0);
    if (!live) { up.commas += r.commas; up.links += r.links; up.core ||= r.core; }
  }
}

/** Marks what is not the article. Answers the outermost elements marked. */
function setAside(recs: Rec[], byName: boolean): Set<Element> {
  const skip = new Set<Element>();
  const all = recs[0]?.prose || 1;
  /** For each element, whether it is inside the article proper. */
  const inside: boolean[] = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r) continue;
    const up = recs[r.up];
    inside[i] = !!inside[r.up] || r.tag === "article" || r.tag === "main";
    if (up?.junk) { r.junk = true; continue; }
    if (!up || r.tag === "body" || r.tag === "main") continue;
    const comments = /(?:^| )(?:comments?|commentlist|disqus|respond|replies)(?= |$)/.test(r.cls);
    // A wrapper can be called anything ("content-sidebar-wrap"). One that holds the headline and much of the text is not set aside.
    const holdsArticle = (r.core && r.prose > all * 0.3) || (!comments && r.prose > all * 0.6);
    const plain = Math.max(0, r.text - r.link);
    let junk = false;
    if (!holdsArticle) {
      const dense = r.text > 0 && r.link / r.text;
      junk = (JUNK_TAG.has(r.tag) && !(r.tag === "footer" && NOTES.test(r.cls)))
        || JUNK_ROLE.test(r.el.getAttribute("role") ?? "")
        || (r.tag === "aside" && !NOTES.test(r.cls))
        || (r.tag === "header" && !inside[i] && r.prose < all * 0.2)
        // A list of places on this same page is its table of contents.
        || ((r.tag === "ul" || r.tag === "ol") && r.text > 0 && r.inPage / r.text > 0.8 && r.el.childNodes.length > 2)
        // A column of nothing but links, in a page laid out before `nav` existed.
        || ((r.tag === "td" || (r.tag === "div" && !inside[i])) && r.links > 2 && r.link / r.text > 0.9 && r.prose < 25);
      if (!junk && byName && r.cls && r.tag !== "article") {
        junk = JUNK_SURE.test(r.cls)
          || (JUNK_MAYBE.test(r.cls) && !LIKELY.test(r.cls) && r.tag !== "header")
          || (ABOUT.test(r.cls) && r.text < 200 && r.prose < 160 && !r.core)
          || (/(?:^| )(?:tags|categories|topics|cat links)(?= |$)/.test(r.cls) && plain < 80 && dense !== false && dense > 0.4);
        // `class="comment"` on an article is how WordPress writes a comment.
      } else if (!junk && byName && r.tag === "article") junk = comments || /(?:^| )(?:related|teaser|card)(?= |$)/.test(r.cls);
    }
    if (junk) { r.junk = true; skip.add(r.el); }
  }
  return skip;
}

/** The element that is the article: the best score from the paragraphs in it, then as far out as real text goes on. */
function findArticle(recs: Rec[]): number {
  const scores = new Map<number, number>();
  const add = (i: number, v: number) => { if (i >= 0) scores.set(i, (scores.get(i) ?? 0) + v); };
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r || r.junk) continue;
    const loose = r.para < 0 && r.own >= 80 && !r.inLink;
    if ((r.para !== i && !loose) || r.prose < 25) continue;
    const v = 1 + Math.min(r.commas, 20) + Math.min(Math.floor(r.prose / 100), 3);
    if (loose) { add(i, v); add(r.up, v / 2); } else { add(r.up, v); add(recs[r.up]?.up ?? -1, v / 2); }
  }
  let best = 0, top = 0;
  for (const [i, s] of scores) {
    const r = recs[i];
    if (!r) continue;
    let v = s * (1 - Math.min(0.9, r.text ? r.link / r.text : 0));
    if (LIKELY.test(r.cls)) v *= 1.25;
    if (r.tag === "article" || r.tag === "main" || /articlebody/i.test(r.el.getAttribute("itemprop") ?? "")) v *= 1.4;
    if (v > top) { best = i; top = v; }
  }
  // An article in sections: go on outwards while that brings more text and not mostly links, but never from one post into a list of them.
  let from = recs[best];
  let inArticle = false;
  for (let i = best; i >= 0; i = recs[i]?.up ?? -1) if (recs[i]?.tag === "article") inArticle = true;
  for (let i = from?.up ?? -1; i >= 0 && from; i = recs[i]?.up ?? -1) {
    const r = recs[i];
    if (!r || r.tag === "html" || (inArticle && r.articles > 1)) break;
    if (r.prose > from.prose * 1.15 && r.text > 0 && r.link / r.text < 0.35) { best = i; from = r; }
  }
  return best;
}

// ------------------------------------------------------------------ the blocks, tidied

/** A line that is a button or a label, not a sentence of the article. */
const LABEL = /^(?:advertisements?|share(?: this)?(?: (?:article|post|story|page))?|share on .{1,30}|copy link|read more|continue reading|skip to (?:main )?content|follow us(?: on .{1,40})?|sign up for .{1,60}|subscribe (?:to|now|for) .{0,60}|save (?:this )?article|listen to (?:this )?article|back to top|(?:table of )?contents|on this page|in this article|jump to)[\s.:\u2026!]*$/i;
/** These can be a step in a list of steps too, so only a link that says no more is a button. */
const BUTTON = /^(?:tweet|pin it|print|email|share|save|listen|loading|subscribe|sign up|log in|sign in|sponsored)[\s.:\u2026!]*$/i;
/** A heading after which a page speaks of other things. */
const ELSEWHERE = /^(?:related(?: (?:articles?|posts?|stories|reading|content|links))?|more (?:from|in|on|stories|articles|posts|news)\b.*|read next|up next|keep reading|you (?:may|might) (?:also )?(?:like|enjoy|be interested in).*|recommended(?: .{1,30})?|share this.*|(?:our )?newsletter|subscribe.*|sign up.*|trending.*|most (?:read|popular).*|latest (?:posts|stories|news|articles)|popular (?:posts|stories|articles))[\s:.\u2026]*$/i;
const COMMENTS = /^(?:\d{1,6} |no )?comments?(?: \(\d+\))?[\s:]*$|^\d{1,6} (?:responses?|repl(?:y|ies)|thoughts? on .*)$|^(?:leave|post|add) (?:a|your) (?:reply|comment|response)/i;

/** "3 May 2026 · 5 min read": a line with a year or a length and no other words. */
function isDateLine(s: string): boolean {
  if (s.length > 90 || !/\b(?:19|20)\d\d\b|\bmin(?:ute)?s?\b/i.test(s)) return false;
  return !/\p{L}/u.test(s.replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(?:last|first|updated|published|posted|modified|on|at|am|pm|min|mins|minutes?|read|reading|time|gmt|utc|[ecmp][sd]t|ist|st|nd|rd|th)\b|\d+(?:st|nd|rd|th|am|pm)\b/gi, ""));
}

const isLinks = (b: Block): boolean => (b.t === "li" || b.t === "p" || b.t === "h") && b.spans.every((s) => s.a || !s.text.trim());

function tidyArticle(blocks: Block[], title: string, byline: string): Block[] {
  const same = bare(title), who = bare(byline);
  let out: Block[] = [];
  let chars = 0;
  for (const b of blocks) {
    const text = b.t === "img" || b.t === "rule" ? "" : blockText(b);
    if (b.t === "p" || b.t === "li" || b.t === "h" || b.t === "quote") {
      const s = text.trim();
      if (s.length < 120 && (LABEL.test(s) || (BUTTON.test(s) && isLinks(b)))) continue;
      // Before the article gets going, a line that repeats what is shown above it is not needed twice.
      if (chars < 400 && s.length <= Math.max(120, title.length + 20)) {
        const t = bare(s);
        if (t && (t === same || (who && (t === who || t === `by${who}`)) || isDateLine(s) || (b.t !== "h" && /^by\s/i.test(s) && s.length < 80 && !/[.!?]$/.test(s)))) continue;
      }
      // Pages write the same line twice, once for a phone and once for a wide window.
      const last = out[out.length - 1];
      if (last?.t === b.t && s.length > 40 && blockText(last) === text) continue;
    }
    chars += text.length;
    out.push(b);
  }
  const total = chars || 1;
  let seen = 0;
  for (let i = 0; i < out.length; i++) {
    const b = out[i];
    if (!b) break;
    const text = blockText(b);
    if ((b.t === "h" || b.t === "p") && text.length <= 80 && seen / total > 0.3) {
      if (COMMENTS.test(text.trim()) && b.t === "h") { out = out.slice(0, i); break; }
      if (ELSEWHERE.test(text.trim())) {
        // Only when what follows is a list of links or cards. "Related work" in a paper is followed by paragraphs, and stays.
        let end = i + 1;
        while (end < out.length && out[end]?.t !== "h") end++;
        const after = out.slice(i + 1, end);
        if (after.every((x) => x.t === "img" || x.t === "rule" || isLinks(x) || blockText(x).length < 160)) { out.splice(i, end - i); i--; continue; }
      }
    }
    seen += text.length;
  }
  while (out.length && (out[out.length - 1]?.t === "h" || out[out.length - 1]?.t === "rule")) out.pop();
  while (out[0]?.t === "rule") out.shift();
  // Again, now that the page's title is gone: what stood under it is the first level.
  return stepHeadings(out);
}

/** The page's own words about its picture go first when the article has none near its start. */
function withLead(blocks: Block[], said: Said): Block[] {
  if (!said.picture || !blocks.length) return blocks;
  const path = (s: string) => s.split(/[?#]/, 1)[0] ?? "";
  const lead = path(said.picture);
  if (/(?:logo|favicon|default|avatar|icon)[^/]*$|\.svg$/i.test(lead)) return blocks;
  let paragraphs = 0;
  for (const b of blocks) {
    if (b.t === "img" && (paragraphs < 3 || path(b.src) === lead)) return blocks;
    if (b.t === "p") paragraphs++;
  }
  return [{ t: "img", src: said.picture, alt: oneLine(said.pictureAlt, 500) }, ...blocks].slice(0, LIMITS.blocks) as Block[];
}

// ------------------------------------------------------------------ all of it

/** Letters in the blocks that are sentences or facts, and how many of them are links. */
function measure(blocks: readonly Block[]): { words: number; linked: number } {
  let text = "", all = 0, linked = 0;
  for (const b of blocks) {
    if (b.t === "img" || b.t === "rule" || b.t === "h") continue;
    const s = blockText(b);
    text += `${s}\n`;
    all += s.length;
    if ("spans" in b) for (const x of b.spans) if (x.a) linked += x.text.length;
  }
  return { words: countWords(text), linked: all ? linked / all : 0 };
}

/** The article of a whole web page. `url` is where the page was read from. */
export const articleFromPage = (html: string, url: string): PageArticle =>
  articleFromDocument(parseHtml(html.length > HTML_MAX ? html.slice(0, HTML_MAX) : html), url, parseHtml);

/** The same of a page that was read already: the worker has no DOMParser and brings its own document (core/pageDom.ts). */
export function articleFromDocument(doc: Document, url: string, parse?: ReadOptions["parse"]): PageArticle {
  const marks = findMarks(doc);
  const base = baseOf(marks.base, url);
  const said = readMeta(marks, base);
  const host = hostOf(url);
  const body = doc.body as Element | null;
  const site = said.site.map((s) => oneLine(s, 100)).find(Boolean);

  const h1 = textOf(marks.h1, LIMITS.title);
  const tab = oneLine(marks.tab?.textContent, LIMITS.title);
  const names = [site, host, host.split(".").slice(0, -1).join(" ")].filter((s): s is string => !!s);
  const own = said.title.map((s) => oneLine(s, LIMITS.title)).find(Boolean);
  // The headline on the page is the title without the site's name when the tab's title starts with it.
  const title = own ? withoutSite(own, names) : h1 && (!tab || bare(tab).includes(bare(h1))) ? h1 : withoutSite(tab, names) || h1;

  let byline = said.author.map(cleanByline).find(Boolean) ?? "";
  for (const el of [marks.author, marks.named]) if (!byline && el && !isHidden(el)) byline = cleanByline(textOf(el, 200));

  const read = (byName: boolean): { blocks: Block[]; words: number; linked: number } => {
    if (!body) return { blocks: [], words: 0, linked: 0 };
    const recs = flatten(body);
    addUp(recs, false);
    const skip = setAside(recs, byName);
    addUp(recs, true);
    const at = byName ? findArticle(recs) : 0;
    const blocks = tidyArticle(readBlocks(recs[at]?.el ?? body, base, { skip, parse }), title, byline);
    return { blocks, ...measure(blocks) };
  };
  let found = read(true);
  if (found.words < MIN_WORDS) {
    // The names of the page's parts may have misled us: once more by structure alone, and keep whichever says more.
    const again = read(false);
    if (again.words > found.words * 1.5) found = again;
  }
  const first = found.blocks.find((b) => b.t === "h" || b.t === "p");
  return {
    title: title || (first ? clip(blockText(first), 120) : "") || host,
    ...(byline ? { byline } : {}),
    ...(site ? { site } : {}),
    blocks: withLead(found.blocks, said),
    readable: found.words >= MIN_WORDS && found.linked < 0.6,
  };
}

const hostOf = (url: string): string => { try { return cleanText(new URL(url).hostname.replace(/^www\./, "")); } catch { return ""; } };

/** The address links are read against. A page may name another with `<base>`; it is believed only for its own site. */
function baseOf(el: Element | undefined, url: string): string {
  const named = linkAddress(el?.getAttribute("href"), url);
  try { if (named && new URL(named).origin === new URL(url).origin) return named; } catch { /* the page's own address then */ }
  return url;
}
