// Reader mode: a small Readability-like extractor.
//
// Pipeline: the page is asked (webview.eval) for a stripped copy of its HTML (see READER_FETCH_SCRIPT);
// the Browser UI parses that string with DOMParser (scripts never run) and calls extractReadable().
// The result is rendered with text nodes only, so nothing from the page can inject markup into the app.

export type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "quote"; text: string }
  | { t: "code"; text: string }
  | { t: "li"; text: string; ordered: boolean };

export interface Article {
  title: string;
  byline: string;
  siteName: string;
  blocks: Block[];
  text: string;
  words: number;
  minutes: number;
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

function blocksOf(container: Element, title: string): Block[] {
  const out: Block[] = [];
  const seen = new Set<string>();
  const nodes = container.matches(BLOCK_SEL) ? [container] : Array.from(container.querySelectorAll(BLOCK_SEL));
  for (const el of nodes) {
    const tag = el.tagName.toLowerCase();
    // nested blocks: <li><p>..</p></li> and <blockquote><p>..</p></blockquote> are emitted once, from the inner block
    if ((tag === "li" || tag === "blockquote") && el.querySelector("p,li,blockquote")) continue;
    if (tag === "p" && el.closest("blockquote")) { /* emitted as quote below */ }
    const raw = tag === "pre" ? (el.textContent ?? "").replace(/\r/g, "").replace(/^\n+|\n+$/g, "") : norm(el.textContent);
    if (!raw) continue;
    const key = tag + raw;
    if (seen.has(key)) continue;
    seen.add(key);
    if (/^h[1-6]$/.test(tag)) {
      if (raw.length > 200) continue;
      if (out.length === 0 && raw.toLowerCase() === title.toLowerCase()) continue; // the page title is shown above
      out.push({ t: "h", level: Number(tag[1]), text: raw });
    } else if (tag === "pre") {
      out.push({ t: "code", text: raw });
    } else if (tag === "blockquote" || (tag === "p" && el.closest("blockquote"))) {
      out.push({ t: "quote", text: raw });
    } else if (tag === "li") {
      if (raw.length < 3 || linkDensity(el) > 0.6) continue;
      out.push({ t: "li", text: raw, ordered: el.parentElement?.tagName.toLowerCase() === "ol" });
    } else {
      // paragraph: skip captions, share lines and link lists
      if (raw.length < 20 && !/[.!?:]$/.test(raw)) continue;
      if (linkDensity(el) > 0.5 && raw.length < 120) continue;
      out.push({ t: "p", text: raw });
    }
  }
  return out;
}

export function extractReadable(doc: Document): Article {
  const title = cleanTitle(doc);
  const siteName = meta(doc, "og:site_name", "application-name");
  let byline = meta(doc, "author", "article:author", "twitter:creator");
  if (!byline) byline = norm(doc.querySelector('[rel="author"],[itemprop="author"],.byline,.author')?.textContent).slice(0, 80);
  prune(doc);
  const container = pickContainer(doc);
  const blocks = blocksOf(container, title);
  const text = blocks.map((b) => b.text).join("\n\n");
  const words = text ? text.split(/\s+/).length : 0;
  return { title, byline, siteName, blocks, text, words, minutes: Math.max(1, Math.round(words / 230)) };
}

export function extractFromHtml(html: string): Article {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return extractReadable(doc);
}

/** True when the extraction found enough text to be worth showing. */
export const isReadable = (a: Article) => a.words >= 80 && a.blocks.filter((b) => b.t === "p").length >= 2;
