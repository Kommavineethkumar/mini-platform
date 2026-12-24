// Reader mode: a small Readability-like extractor.
//
// Pipeline: the page is asked (webview.eval) for a stripped copy of its HTML (see READER_FETCH_SCRIPT);
// the Browser UI parses that string with DOMParser (scripts never run) and calls extractReadable().
// The result is rendered with text nodes only, so nothing from the page can inject markup into the app.

import { linksIn, type TextLink } from "./readerLinks";

/** Typeset Reader (Labs): where a footnote or sidenote was referenced in a block's text, as an offset, and which note. */
export interface NoteRef { at: number; note: string }
/** `links` (with `ExtractOptions.links`): the links in a block's text, in order. */
type Refs = { refs?: NoteRef[]; links?: TextLink[] };

export type Block =
  | ({ t: "h"; level: number; text: string } & Refs)
  | ({ t: "p"; text: string } & Refs)
  | ({ t: "quote"; text: string } & Refs)
  | { t: "code"; text: string }
  | ({ t: "li"; text: string; ordered: boolean; listStart?: true } & Refs)
  /** Reader (`tables`): a small table of facts. `text` is the same rows as tab-separated lines, so what is shared keeps them. */
  | ({ t: "table"; text: string; rows: string[][]; head: boolean; /** The links of each cell, by row and column. */ cellLinks?: TextLink[][][] } & Refs)
  /**
   * Typeset Reader only: a picture the article keeps. `text` is its caption (may be empty), `img` the picture's place among the
   * page's images, `from` the src attribute it had there (only to check it is still the same picture; never loaded), `w`/`h`
   * its natural size, and `src` a data: URL drawn on this device from the picture the page already shows
   * (absent when the page would not give it up; the figure then keeps its caption and description).
   */
  | ({ t: "figure"; text: string; alt: string; img?: number; from?: string; w?: number; h?: number; src?: string } & Refs);

/** Typeset Reader: a footnote or sidenote of the article, moved out of the text into the margin. */
export interface ArticleNote { id: string; label: string; text: string; kind: "footnote" | "sidenote" | "margin" }

export interface Article {
  title: string;
  byline: string;
  siteName: string;
  blocks: Block[];
  text: string;
  words: number;
  minutes: number;
  /** Typeset Reader only: the article was read for typesetting (notes moved out, figures kept). */
  typeset?: true;
  /** Typeset Reader only: the page's language, for hyphenation and justification. */
  lang?: string;
  /** Typeset Reader only: footnotes and sidenotes, in the order they are first referenced. */
  notes?: ArticleNote[];
}

/** Evaluated in the page. Returns a JSON string-safe HTML snapshot without scripts/styles, capped in size. */
export const READER_FETCH_SCRIPT = `(function(){try{
var root=document.documentElement.cloneNode(true);
var kill=root.querySelectorAll('script,style,noscript,template,svg,iframe,canvas,video,audio,object,embed,link[rel=stylesheet]');
for(var i=0;i<kill.length;i++){kill[i].remove();}
var html='<!doctype html>'+root.outerHTML;
if(html.length>1500000){html=html.slice(0,1500000);}
return {url:location.href,html:html};
}catch(e){return {url:location.href,html:'',error:String(e)};}})()`;

/**
 * Typeset Reader (Labs): the same snapshot as READER_FETCH_SCRIPT, with every picture tagged with its place among the page's
 * images and, when it has loaded, its natural size, so the article's figures can be drawn later (figuresScript).
 */
export const TYPESET_FETCH_SCRIPT = `(function(){try{
var root=document.documentElement.cloneNode(true);
var cl=root.querySelectorAll('img'),lv=document.documentElement.querySelectorAll('img');
for(var j=0;j<cl.length&&j<lv.length;j++){var im=lv[j];cl[j].setAttribute('data-mini-img',String(j));
if(im.complete&&im.naturalWidth>0){cl[j].setAttribute('data-mini-w',String(im.naturalWidth));cl[j].setAttribute('data-mini-h',String(im.naturalHeight));}}
var kill=root.querySelectorAll('script,style,noscript,template,svg,iframe,canvas,video,audio,object,embed,link[rel=stylesheet]');
for(var i=0;i<kill.length;i++){kill[i].remove();}
var html='<!doctype html>'+root.outerHTML;
if(html.length>1500000){html=html.slice(0,1500000);}
return {url:location.href,html:html};
}catch(e){return {url:location.href,html:'',error:String(e)};}})()`;

/** Most figures drawn for one article, and the most characters of data: URLs handed back for all of them. */
export const FIGURE_LIMITS = { count: 24, side: 1400, chars: 6_000_000 };

/**
 * Typeset Reader: evaluated in the page. Draws the pictures the page has already loaded (nothing is fetched) into a canvas and
 * answers each as a JPEG data: URL, or null when it is not loaded, is not the same picture any more, or comes from another site
 * that does not allow it (a tainted canvas). `want` is the place and src attribute each picture had when the page was read.
 */
export function figuresScript(want: readonly { i: number; src: string }[]): string {
  const list = JSON.stringify(want.slice(0, FIGURE_LIMITS.count).map((w) => ({ i: w.i, src: w.src })));
  return `(function(want){var out=[],imgs=document.documentElement.querySelectorAll('img'),budget=${FIGURE_LIMITS.chars};
for(var k=0;k<want.length;k++){var w=want[k],im=imgs[w.i],d=null;
try{if(im&&(im.getAttribute('src')||'')===w.src&&im.complete&&im.naturalWidth>0){
var s=Math.min(1,${FIGURE_LIMITS.side}/Math.max(im.naturalWidth,im.naturalHeight));var c=document.createElement('canvas');
c.width=Math.max(1,Math.round(im.naturalWidth*s));c.height=Math.max(1,Math.round(im.naturalHeight*s));
var g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.drawImage(im,0,0,c.width,c.height);
d=c.toDataURL('image/jpeg',0.82);if(d.length>budget){d=null;}else{budget-=d.length;}}}catch(e){d=null;}
out.push({i:w.i,data:d});}return out;})(${list})`;
}

/** The figures answered by figuresScript, checked: only JPEG or PNG data: URLs for pictures that were asked for. */
export function readFigures(raw: unknown, asked: ReadonlySet<number>): Map<number, string> {
  const out = new Map<number, string>();
  if (!Array.isArray(raw)) return out;
  // The page runs the drawing script, so its answer is checked here too, budget included.
  let budget = FIGURE_LIMITS.chars;
  for (const v of raw.slice(0, FIGURE_LIMITS.count)) {
    if (!v || typeof v !== "object") continue;
    const { i, data } = v as Record<string, unknown>;
    if (!Number.isInteger(i) || !asked.has(i as number) || out.has(i as number) || typeof data !== "string" || data.length > budget) continue;
    if (!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(data)) continue;
    budget -= data.length;
    out.set(i as number, data);
  }
  return out;
}

/** Put the drawn pictures into the article's figures. Figures without one keep their caption and description. */
export function withFigures<A extends Pick<Article, "blocks">>(article: A, figures: ReadonlyMap<number, string>): A {
  if (!figures.size) return article;
  return { ...article, blocks: article.blocks.map((b) => (b.t === "figure" && b.img !== undefined && figures.has(b.img) ? { ...b, src: figures.get(b.img)! } : b)) };
}

/** The pictures of a typeset article worth drawing: their place on the page and the src attribute they had. */
export const figuresWanted = (a: Pick<Article, "blocks">): { i: number; src: string }[] =>
  a.blocks.flatMap((b) => (b.t === "figure" && b.img !== undefined ? [{ i: b.img, src: b.from ?? "" }] : [])).slice(0, FIGURE_LIMITS.count);

const STRIP = "script,style,noscript,template,svg,iframe,canvas,video,audio,object,embed,form,button,select,input,textarea,nav,footer,aside,dialog";
const ROLE_STRIP = "[role=navigation],[role=banner],[role=contentinfo],[role=complementary],[role=search],[role=dialog],[aria-hidden=true],[hidden]";
const UNLIKELY = /(^|[\s_-])(comment|comments|sidebar|share|sharing|social|promo|advert|ad|ads|sponsor|cookie|consent|newsletter|subscribe|related|recommend|menu|nav|popup|modal|breadcrumb|toolbar|footer|masthead|skip|pagination|widget)([\s_-]|$)/i;
const LIKELY = /(article|body|content|entry|main|page|post|story|text|blog)/i;
const BLOCK_SEL = "h1,h2,h3,h4,h5,h6,p,blockquote,pre,li";

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

function linkDensity(el: Element): number {
  const total = norm(el.textContent).length;
  if (!total) return 0;
  let links = 0;
  el.querySelectorAll("a").forEach((a) => { links += norm(a.textContent).length; });
  return links / total;
}

function meta(doc: Document, ...names: string[]): string {
  for (const n of names) {
    const el = doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`);
    const v = norm(el?.getAttribute("content"));
    if (v) return v;
  }
  return "";
}

function cleanTitle(doc: Document): string {
  const og = meta(doc, "og:title", "twitter:title");
  if (og) return og;
  const t = norm(doc.querySelector("title")?.textContent);
  const h1 = norm(doc.querySelector("h1")?.textContent);
  if (h1 && t && t.toLowerCase().includes(h1.toLowerCase())) return h1;
  return t.replace(/\s+[|–—·-]\s+[^|–—·-]{2,40}$/, "") || h1;
}

function prune(doc: Document) {
  doc.querySelectorAll(STRIP).forEach((e) => e.remove());
  doc.querySelectorAll(ROLE_STRIP).forEach((e) => e.remove());
  doc.querySelectorAll("[style]").forEach((e) => {
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(e.getAttribute("style") ?? "")) e.remove();
  });
  // "header" inside <body> directly is site chrome; headers inside article keep their h1/byline
  doc.querySelectorAll("body > header, body > div > header").forEach((e) => { if (!e.closest("article,main")) e.remove(); });
  doc.querySelectorAll("div,section,ul,ol,span,p,li").forEach((e) => {
    if (!e.isConnected) return;
    const id = `${e.getAttribute("class") ?? ""} ${e.getAttribute("id") ?? ""}`;
    if (id.trim() && UNLIKELY.test(id) && !LIKELY.test(id) && !e.matches("article,main,body")) {
      if (!e.querySelector("article,main")) e.remove();
    }
  });
}

function pickContainer(doc: Document): Element {
  const body = doc.body ?? doc.documentElement;
  const scores = new Map<Element, number>();
  const add = (el: Element | null, v: number) => { if (el && el !== doc.documentElement) scores.set(el, (scores.get(el) ?? 0) + v); };
  doc.querySelectorAll("p,pre,blockquote,td").forEach((p) => {
    const text = norm(p.textContent);
    if (text.length < 25) return;
    const v = 1 + (text.split(",").length - 1) + Math.min(Math.floor(text.length / 100), 3);
    const parent = p.parentElement;
    add(parent, v);
    add(parent?.parentElement ?? null, v / 2);
  });
  let best: Element = body;
  let bestScore = 0;
  for (const [el, s] of scores) {
    const cls = `${el.getAttribute("class") ?? ""} ${el.getAttribute("id") ?? ""}`;
    let adj = s * (1 - Math.min(0.9, linkDensity(el)));
    if (LIKELY.test(cls)) adj *= 1.25;
    if (el.matches("article,main,[role=main]")) adj *= 1.4;
    if (adj > bestScore) { best = el; bestScore = adj; }
  }
  // An <article> that holds most of the winner's text is the better, tighter container.
  const art = best.matches("article") ? best : best.querySelector("article");
  if (art && norm(art.textContent).length >= 0.6 * norm(best.textContent).length) best = art;
  return best;
}

/** Typeset Reader: a picture big enough to be part of the article, not an icon, avatar or tracking pixel. */
const MIN_FIGURE = { w: 240, h: 120 };
const num = (el: Element, attr: string): number | undefined => {
  const v = Number(el.getAttribute(attr));
  return Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
};

function figureOf(img: Element, caption: string): Block {
  const i = num(img, "data-mini-img") ?? (img.getAttribute("data-mini-img") === "0" ? 0 : undefined);
  const w = num(img, "data-mini-w"), h = num(img, "data-mini-h");
  return {
    t: "figure", text: caption.slice(0, 400), alt: norm(img.getAttribute("alt")).slice(0, 300),
    ...(i !== undefined ? { img: i, from: img.getAttribute("src") ?? "" } : {}), ...(w && h ? { w, h } : {}),
  };
}

/** The most of a table Reader draws, and the longest cell: past these it is a page layout or a data dump, not a table to read. */
const TABLE_LIMITS = { rows: 200, cells: 12, cell: 400 };

/** A table of facts as a block; null for a table that only lays the page out, or one too big to read here. */
function tableOf(el: Element, base?: string): Block | null {
  if (/^(presentation|none)$/i.test(el.getAttribute("role") ?? "") || el.querySelector("table,h1,h2,h3,h4,h5,h6,pre,blockquote,figure")) return null;
  const trs = Array.from(el.querySelectorAll("tr"));
  if (trs.length < 2 || trs.length > TABLE_LIMITS.rows) return null;
  const rows = trs.map((tr) => Array.from(tr.querySelectorAll("th,td")).map((c) => norm(c.textContent)));
  const wide = Math.max(...rows.map((r) => r.length));
  if (wide < 2 || wide > TABLE_LIMITS.cells || rows.some((r) => r.some((c) => c.length > TABLE_LIMITS.cell)) || rows.flat().filter(Boolean).length < 4) return null;
  const first = trs[0];
  const head = !!first && (!!first.closest("thead") || (!first.querySelector("td") && !!first.querySelector("th")));
  const cellLinks = base ? trs.map((tr) => Array.from(tr.querySelectorAll("th,td")).map((c) => linksIn(c, base))) : [];
  return { t: "table", text: rows.map((r) => r.join("\t")).join("\n"), rows, head, ...(cellLinks.flat(2).length ? { cellLinks } : {}) };
}

function blocksOf(container: Element, title: string, typeset = false, tables = false, base?: string): Block[] {
  const out: Block[] = [];
  const seen = new Set<string>();
  const pictures = new Set<string>();
  const sel = `${BLOCK_SEL}${typeset ? ",figure,img" : ""}${tables ? ",table" : ""}`;
  const taken = new Set<Element>();
  const nodes = container.matches(sel) ? [container] : Array.from(container.querySelectorAll(sel));
  let figureCount = 0;
  let lastList: Element | null = null;
  for (const el of nodes) {
    const tag = el.tagName.toLowerCase();
    if (tag === "table") {
      const table = tableOf(el, base);
      if (table) { out.push(table); taken.add(el); }
      continue;
    }
    if (taken.size) { const t = el.closest("table"); if (t && taken.has(t)) continue; } // its cells are already in the table
    if (typeset) {
      // A figure with a picture is one block (picture and caption); what is inside it is not read again.
      const fig = el.closest("figure");
      const figImg = fig?.querySelector("img");
      if (tag === "figure") {
        if (!figImg || figureCount >= FIGURE_LIMITS.count) continue;
        const key = figImg.getAttribute("data-mini-img") ?? figImg.getAttribute("src") ?? "";
        if (key && pictures.has(key)) continue;
        if (key) pictures.add(key);
        out.push(figureOf(figImg, norm(el.querySelector("figcaption")?.textContent)));
        figureCount++;
        continue;
      }
      if (fig && figImg) continue;
      if (tag === "img") {
        const w = num(el, "data-mini-w"), h = num(el, "data-mini-h");
        if (!w || !h || w < MIN_FIGURE.w || h < MIN_FIGURE.h || figureCount >= FIGURE_LIMITS.count) continue;
        const key = el.getAttribute("data-mini-img") ?? "";
        if (pictures.has(key)) continue;
        pictures.add(key);
        out.push(figureOf(el, ""));
        figureCount++;
        continue;
      }
    }
    // nested blocks: <li><p>..</p></li> and <blockquote><p>..</p></blockquote> are emitted once, from the inner block
    if ((tag === "li" || tag === "blockquote") && el.querySelector("p,li,blockquote")) continue;
    if (tag === "p" && el.closest("blockquote")) { /* emitted as quote below */ }
    const raw = tag === "pre" ? (el.textContent ?? "").replace(/\r/g, "").replace(/^\n+|\n+$/g, "") : norm(el.textContent);
    if (!raw) continue;
    const key = tag + raw;
    if (seen.has(key)) continue;
    seen.add(key);
    const found = base && tag !== "pre" ? linksIn(el, base) : [];
    const links = found.length ? { links: found } : {};
    if (/^h[1-6]$/.test(tag)) {
      if (raw.length > 200) continue;
      if (out.length === 0 && raw.toLowerCase() === title.toLowerCase()) continue; // the page title is shown above
      out.push({ t: "h", level: Number(tag[1]), text: raw, ...links });
    } else if (tag === "pre") {
      out.push({ t: "code", text: raw });
    } else if (tag === "blockquote" || (tag === "p" && el.closest("blockquote"))) {
      out.push({ t: "quote", text: raw, ...links });
    } else if (tag === "li") {
      if (raw.length < 3 || linkDensity(el) > 0.6) continue;
      const parent = el.parentElement;
      out.push({ t: "li", text: raw, ordered: parent?.tagName.toLowerCase() === "ol", ...links,
        ...(parent !== lastList ? { listStart: true } : {}) });
      lastList = parent;
    } else {
      // paragraph: skip captions, share lines and link lists
      if (raw.length < 20 && !/[.!?:]$/.test(raw)) continue;
      if (linkDensity(el) > 0.5 && raw.length < 120) continue;
      out.push({ t: "p", text: raw, ...links });
    }
  }
  return out;
}

export interface ExtractOptions {
  /** Typeset Reader (Labs): move footnotes and sidenotes out of the text into notes, keep figures, read the page's language. */
  typeset?: boolean;
  /** Reader: keep small tables as tables. Off for the readers that compare a page with an earlier copy (Look again). */
  tables?: boolean;
  /** Reader: keep the article's links, read against this address (the page's own). Off for the readers that only want its words. */
  links?: string;
}

export function extractReadable(doc: Document, opts: ExtractOptions = {}): Article {
  const title = cleanTitle(doc);
  const siteName = meta(doc, "og:site_name", "application-name");
  let byline = meta(doc, "author", "article:author", "twitter:creator");
  if (!byline) byline = norm(doc.querySelector('[rel="author"],[itemprop="author"],.byline,.author')?.textContent).slice(0, 80);
  const found = opts.typeset ? takeNotes(doc) : null;
  prune(doc);
  const container = pickContainer(doc);
  let blocks = blocksOf(container, title, !!opts.typeset, !!opts.tables, opts.links);
  let notes: ArticleNote[] | undefined;
  if (found) ({ blocks, notes } = placeNotes(blocks, found));
  // The article's text keeps its notes (after the body, numbered as on the page), so what is shared or handed over is complete.
  const noteLines = (notes ?? []).map((n) => (n.label ? `${n.label}. ${n.text}` : n.text));
  const text = [...blocks.map((b) => b.text).filter(Boolean), ...(noteLines.length ? ["Notes", ...noteLines] : [])].join("\n\n");
  const words = text ? text.split(/\s+/).length : 0;
  const base: Article = { title, byline, siteName, blocks, text, words, minutes: Math.max(1, Math.round(words / 230)) };
  if (!opts.typeset) return base;
  const lang = langOf(doc);
  return { ...base, typeset: true, notes: notes ?? [], ...(lang ? { lang } : {}) };
}

export function extractFromHtml(html: string, opts: ExtractOptions = {}): Article {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return extractReadable(doc, opts);
}

// ---------------------------------------------------------------- Typeset Reader: notes

/** A language tag as the page states it (`en`, `pt-BR`), or "" when it states none or something that is not one. */
function langOf(doc: Document): string {
  const raw = (doc.documentElement.getAttribute("lang") || meta(doc, "og:locale", "language") || "").trim().replace(/_/g, "-");
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(raw) ? raw : "";
}

const MARK = (i: number) => `\uE000${i}\uE001`;
const MARKS = /\uE000(\d+)\uE001/g;
const NOTE_MAX = 1500;
const NOTES_MAX = 300;
/** Containers that hold a page's footnotes or references. */
const NOTES_BOX = /(^|[\s_-])(foot-?notes?|endnotes?|fn|fns|notes|references|reflist|citations?)([\s_-]|$)/i;
const NOTE_ID = /^(fn|footnote|note|endnote|cite[_-]note|ftn|sdfootnote|easy-footnote)/i;
const REF_CLASS = /(^|[\s_-])(footnote-ref|fnref|noteref|footnote-link|reference|easy-footnote)([\s_-]|$)/i;
const BACKLINK = /(^|[\s_-])(backref|footnote-back(ref|link)?|reversefootnote|mw-cite-backlink|fn-back)([\s_-]|$)/i;

const clsOf = (el: Element | null) => (el ? `${el.getAttribute("class") ?? ""} ${el.getAttribute("id") ?? ""}` : "");

interface FoundNote { label: string; text: string; kind: ArticleNote["kind"] }

/** The note's own words: the element's text without links back to where it was referenced, or its own number at the start. */
function noteText(el: Element, label: string): string {
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll(".mw-cite-backlink,[role=doc-backlink],label.margin-toggle,input").forEach((a) => { a.remove(); });
  c.querySelectorAll("a[href^='#']").forEach((a) => {
    const t = norm(a.textContent).replace(/[\uFE0E\uFE0F]/g, "");
    if (BACKLINK.test(clsOf(a)) || /^(\^|↩|↑|⤴|back( to (the )?(text|top|content|article))?|return( to (the )?(text|article))?)$/i.test(t)) a.remove();
  });
  let t = norm(c.textContent).replace(MARKS, "").replace(/[\uE000\uE001]/g, "");
  if (label) t = t.replace(new RegExp(`^\\[?${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]?[.):]?\\s+`), "");
  return t.slice(0, NOTE_MAX);
}

const inBlock = (el: Element) => !!el.parentElement?.closest("p,li,blockquote,h1,h2,h3,h4,h5,h6,figcaption");

/**
 * Typeset Reader: find the page's footnotes and sidenotes before anything is pruned. Each reference in the text is replaced by a
 * private marker (read back by placeNotes), and each note's own element is taken out so it is not read as part of the article.
 */
export function takeNotes(doc: Document): FoundNote[] {
  const notes: FoundNote[] = [];
  const add = (n: FoundNote) => { notes.push(n); return notes.length - 1; };
  // Stray marker characters in the page would be misread; they carry nothing.
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/[\uE000\uE001]/.test(n.nodeValue ?? "")) n.nodeValue = (n.nodeValue ?? "").replace(/[\uE000\uE001]/g, "");

  // Sidenotes and margin notes written into the text (Tufte CSS and the like).
  doc.querySelectorAll("label.margin-toggle, input.margin-toggle").forEach((e) => { e.remove(); });
  doc.querySelectorAll(".sidenote, .marginnote, .side-note, .margin-note").forEach((el) => {
    if (notes.length >= NOTES_MAX || el.closest(".sidenote, .marginnote, .side-note, .margin-note") !== el) return;
    const margin = /marginnote|margin-note/i.test(clsOf(el));
    const text = noteText(el, "");
    if (!text) { el.remove(); return; }
    const i = add({ label: "", text, kind: margin ? "margin" : "sidenote" });
    if (inBlock(el)) { el.replaceWith(doc.createTextNode(MARK(i))); return; }
    // A note between paragraphs belongs to the one before it.
    const prev = el.previousElementSibling;
    if (prev?.matches("p,li,blockquote,h1,h2,h3,h4,h5,h6")) prev.append(doc.createTextNode(MARK(i)));
    el.remove();
  });

  // Footnotes: a short link to an anchor on the same page that holds a note.
  const byTarget = new Map<Element, number>();
  const bodies = new Set<Element>();
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>("a[href^='#']"))) {
    if (notes.length >= NOTES_MAX) break;
    if (!a.isConnected) continue;
    const label = norm(a.textContent).replace(/^\[|\]$/g, "");
    if (!label || label.length > 4) continue;
    const sup = a.closest("sup");
    const looks = !!sup || a.getAttribute("role") === "doc-noteref" || REF_CLASS.test(clsOf(a)) || REF_CLASS.test(clsOf(a.parentElement)) || /^(fnref|footnote-ref|cite_ref|ref-)/i.test(a.id);
    if (!looks) continue;
    let id = "";
    try { id = decodeURIComponent(a.getAttribute("href")!.slice(1)); } catch { continue; }
    if (!id) continue;
    let target: Element | null = doc.getElementById(id);
    if (!target || target.contains(a) || a.contains(target)) continue;
    const box = target.closest("ol,ul,section,div,aside,footer,dl,[role=doc-endnotes]");
    const noteLike = NOTE_ID.test(id) || target.matches("[role=doc-footnote],[role=doc-endnote]") || (box && (box.matches("[role=doc-endnotes]") || NOTES_BOX.test(clsOf(box))));
    if (!noteLike) continue;
    if (target.matches("a,span,sup") || norm(target.textContent).length < 2) target = target.closest("li,p,dd,aside,div") ?? target;
    let i = byTarget.get(target);
    if (i === undefined) {
      const text = noteText(target, label);
      if (!text) continue;
      i = add({ label, text, kind: "footnote" });
      byTarget.set(target, i);
      bodies.add(target);
    }
    const ref = sup && norm(sup.textContent) === norm(a.textContent) ? sup : a;
    ref.replaceWith(doc.createTextNode(MARK(i)));
  }
  // Take the notes out of the text, and the list that held them once nothing else is left in it.
  const boxes = new Set<Element>();
  for (const b of bodies) {
    const box = b.parentElement?.closest("ol,ul,section,div,aside,footer,dl");
    if (box) boxes.add(box);
    b.remove();
  }
  for (const box of boxes) if (box.isConnected && norm(box.textContent).length < 20 && !box.matches("article,main,body")) box.remove();
  return notes;
}

/** Remove the markers from one block's text, answering the text and where each marker was. */
export function stripMarks(text: string): { text: string; marks: { at: number; i: number }[] } {
  const marks: { at: number; i: number }[] = [];
  let out = "";
  let pos = 0;
  for (const m of text.matchAll(MARKS)) {
    let piece = text.slice(pos, m.index);
    // "word <mark> next" would leave two spaces: keep one.
    if (out.endsWith(" ") && piece.startsWith(" ")) piece = piece.slice(1);
    out += piece;
    marks.push({ at: out.length, i: Number(m[1]) });
    pos = (m.index ?? 0) + m[0].length;
  }
  let rest = text.slice(pos);
  if (out.endsWith(" ") && rest.startsWith(" ")) rest = rest.slice(1);
  out += rest;
  // A marker at the very start or end leaves a space there.
  const lead = out.length - out.trimStart().length;
  const trimmed = out.trim();
  return { text: trimmed, marks: marks.map((k) => ({ at: Math.max(0, Math.min(trimmed.length, k.at - lead)), i: k.i })) };
}

/**
 * Typeset Reader: read the markers back out of the blocks. Each block keeps the places its notes were referenced; the notes are
 * the ones referenced by a block that survived, in the order first referenced, sidenotes numbered in that order. A block that
 * was nothing but a reference gives its references to the block before it.
 */
export function placeNotes(blocks: Block[], found: readonly FoundNote[]): { blocks: Block[]; notes: ArticleNote[] } {
  const order: number[] = [];
  const ids = new Map<number, string>();
  const idOf = (i: number) => {
    let id = ids.get(i);
    if (!id) { id = `n${ids.size + 1}`; ids.set(i, id); order.push(i); }
    return id;
  };
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.t === "code") { out.push({ ...b, text: b.text.replace(MARKS, "") }); continue; }
    if (!b.text.includes("\uE000")) { out.push(b); continue; }
    const { text, marks } = stripMarks(b.text);
    const refs = marks.filter((m) => found[m.i]).map((m) => ({ at: m.at, note: idOf(m.i) }));
    if (!text && b.t !== "figure") {
      const prev = out[out.length - 1];
      if (prev && prev.t !== "code" && refs.length) out[out.length - 1] = { ...prev, refs: [...(prev.refs ?? []), ...refs.map((r) => ({ ...r, at: prev.text.length }))] };
      continue;
    }
    // The markers are gone from the text, so each link moves back by what stood before it.
    const at = (p: number) => stripMarks(`${b.text.slice(0, p)}.`).text.length - 1;
    const links = b.links?.map((l) => ({ ...l, start: at(l.start), end: Math.min(text.length, at(l.end)) })).filter((l) => l.end > l.start);
    out.push({ ...b, text, ...(refs.length ? { refs } : {}), ...(links ? { links } : {}) });
  }
  let side = 0;
  const notes = order.map((i) => {
    const n = found[i]!;
    const label = n.kind === "sidenote" ? String(++side) : n.kind === "margin" ? "" : n.label;
    return { id: ids.get(i)!, label, text: n.text, kind: n.kind };
  });
  return { blocks: out, notes };
}

/** True when the extraction found enough text to be worth showing. */
export const isReadable = (a: Article) => a.words >= 80 && a.blocks.filter((b) => b.t === "p").length >= 2;
