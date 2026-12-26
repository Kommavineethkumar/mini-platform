// A stranger's HTML, read into the typed blocks the view draws with text nodes (core/types.ts).
//
// Why it is safe: DOMParser's document has no window, so nothing in it runs and nothing it names is fetched. The walk below never
// copies a node, an attribute or a piece of markup; it reads words, picture addresses and link addresses, and an address survives
// only when the URL parser itself says it is http or https. What is not understood is dropped or becomes plain words.
//
// Why it is one loop: pages can nest thousands deep, on purpose or by accident. The walk keeps its own stack, visits each node once
// (tables are looked at once more, within a budget) and never asks the DOM for something that costs more than the node in hand.
//
// Nothing here touches the DOM until a function is called, so the worker may import `countWords` and `blocksText`.
import { LIMITS, type Block, type Span } from "./types";

/** What one page may cost. Real pages stay far below these; a hostile one stops here. */
const CAPS = {
  /** Characters of HTML read. */
  html: 2_500_000,
  /** Elements inside elements. Browsers stop at 512 themselves; deeper ones are not entered. */
  depth: 20_000,
  /** Runs of differently styled text on one page. After that the words go on without bold, links and so on. */
  spans: 40_000,
  address: 4096,
  code: 200_000,
  heading: 300,
  caption: 1000,
  alt: 500,
  listDepth: 8,
  /** Nodes looked at to tell a table of facts from a table that lays the page out, for the whole page. */
  tableNodes: 200_000,
  rows: 200,
  cells: 20,
  cell: 600,
} as const;

/** The width a picture is looked for in: sharp in the reading column on a fine screen, without the size of an original. */
const PICTURE_WIDTH = 1200;

// ------------------------------------------------------------------ text

// Control characters, soft hyphens and byte order marks draw nothing. The direction overrides and isolates (202A to 202E, 2066 to
// 2069) can make a link's words show another address than the one it goes to, and the tag characters (E0000 to E007F) hide text.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
const INVISIBLE = /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f\u00ad\u202a-\u202e\u2066-\u2069\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
/** Half of a pair of UTF-16 units: a text cut in the middle of an emoji. The host's JSON reader refuses it. */
const HALF = /\p{Cs}/gu;

/** A site's text without the characters that draw nothing or lie about its direction. White space is left alone. */
export const cleanText = (s: string): string => s.replace(INVISIBLE, "").replace(HALF, "\ufffd");

/** A line break between two characters of Chinese or Japanese, which are written without spaces: the source was wrapped there. */
const WRAPPED = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3001-\u3015\u30fc\uff01-\uff5e])[ \t\r]*\n[ \t\r\n]*(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3001-\u3015\u30fc\uff01-\uff5e])/gu;

/** White space as a browser draws it: a run is one space. No-break spaces stay when single; a run of them is a spacer. */
const fold = (s: string): string => cleanText(s).replace(WRAPPED, "$1").replace(/[ \t\n\r\f]+/g, " ").replace(/[ \u00a0]{2,}/g, " ");

/** One line of clean text: folded, trimmed and at most `max` characters. */
export const oneLine = (s: string | null | undefined, max: number): string => (s ? clip(fold(s.length > max * 8 ? s.slice(0, max * 8) : s).trim(), max) : "");

/** At most `max` characters, never half of an emoji, with an ellipsis when something was cut. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, Math.max(0, max - 1));
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}\u2026`;
}

// ------------------------------------------------------------------ addresses

/** Query parts that only say where a reader came from. */
const TRACKING = /^(utm_[a-z0-9_]*|fbclid|gclid|gclsrc|dclid|msclkid|yclid|twclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|vero_id|oly_enc_id|oly_anon_id)$/i;

function parse(raw: string | null | undefined, base: string): URL | null {
  if (!raw || raw.length > CAPS.address) return null;
  let url: URL;
  try {
    url = new URL(raw, /^https?:\/\//i.test(base) ? base : undefined);
  } catch { return null; }
  // The parser has already dropped tabs, line breaks and control characters and lowered the case, so what it says is what would open.
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
  // "https://bank.example@evil.example" reads as the first and goes to the second.
  url.username = "";
  url.password = "";
  return url;
}

/** Where a link goes, as a full http(s) address without tracking; null for everything else, including a place on the same page. */
export function linkAddress(raw: string | null | undefined, base: string): string | null {
  const s = raw?.trim();
  if (!s || s.startsWith("#")) return null;
  const url = parse(s, base);
  if (!url) return null;
  if (url.hash && url.href.slice(0, url.href.indexOf("#")) === base.split("#", 1)[0]) return null;
  if (url.search) {
    // Taken out by hand: writing it back through searchParams would re-encode the rest and break signed addresses.
    const kept = url.search.slice(1).split("&").filter((p) => !TRACKING.test(p.split("=", 1)[0] ?? ""));
    if (kept.length !== url.search.slice(1).split("&").length) url.search = kept.join("&");
  }
  return url.href.length <= CAPS.address ? url.href : null;
}

/** Where a picture is, as a full http(s) address; its query is left alone, since it is often signed. */
export function pictureAddress(raw: string | null | undefined, base: string): string | null {
  const s = raw?.trim();
  return s ? parse(s, base)?.href ?? null : null;
}

// ------------------------------------------------------------------ pictures

interface Candidate { url: string; w?: number; x?: number }

/** The candidates of a srcset, read as the HTML standard does: an address may hold commas, so they cannot be split on. */
function candidatesOf(srcset: string | null, base: string): Candidate[] {
  const out: Candidate[] = [];
  if (!srcset || srcset.length > 40_000) return out;
  const words = srcset.split(/[ \t\n\r\f]+/);
  let url = "";
  const add = (d: string) => {
    const at = pictureAddress(url, base);
    url = "";
    if (!at || out.length >= 60) return;
    const m = /^(\d+(?:\.\d+)?)([wx])$/.exec(d);
    out.push(m ? { url: at, [m[2] as "w" | "x"]: Number(m[1]) } : { url: at });
  };
  for (const word of words) {
    if (!word) continue;
    if (!url) {
      const bare = word.replace(/^,+/, "");
      if (!bare) continue;
      if (bare.endsWith(",")) { url = bare.slice(0, bare.search(/,+$/)); add(""); } else url = bare;
    } else if (word.includes(",")) {
      const comma = word.indexOf(",");
      add(word.slice(0, comma));
      url = word.slice(comma + 1);
      if (url.endsWith(",")) { url = url.replace(/,+$/, ""); if (url) add(""); }
    } else { add(word); }
  }
  if (url) add("");
  return out;
}

function nearest(cands: readonly Candidate[], width: number | undefined): Candidate | undefined {
  let best: Candidate | undefined;
  let gap = Number.POSITIVE_INFINITY;
  for (const c of cands) {
    const w = c.w ?? (c.x ? c.x * (width || PICTURE_WIDTH / 2) : 0);
    if (!w) continue;
    const g = Math.abs(w - PICTURE_WIDTH);
    if (g < gap || (g === gap && w > PICTURE_WIDTH)) { best = c; gap = g; }
  }
  return best;
}

const LAZY_SET = ["data-srcset", "data-lazy-srcset", "srcset"];
const LAZY_SRC = ["data-src", "data-lazy-src", "data-original", "data-original-src", "data-full-src", "data-lazy", "data-url", "data-image"];
/** What stands in for a picture until a script swaps it. */
const STAND_IN = /(^|[/_.-])(blank|spacer|placeholder|transparent|loading|lazy|1x1|pixel|grey|gray)([_.-]|$)/i;
const READABLE_TYPE = /^image\/(png|jpe?g|gif|webp|avif)\b/i;

/** The best address of a picture: its own sizes first, then the sizes of the `picture` around it, then its lazy or plain address. */
function pictureSource(img: Element, base: string, width: number | undefined): string | null {
  const attrSet = (el: Element) => {
    for (const a of LAZY_SET) {
      const found = candidatesOf(el.getAttribute(a), base).filter((c) => !STAND_IN.test(lastPart(c.url)));
      if (found.length) return found;
    }
    return [];
  };
  const own = attrSet(img);
  const pick = nearest(own, width);
  // A lone tiny size is the blurred stand-in some sites show first.
  const good = (c: Candidate | undefined) => !!c && (c.w === undefined || c.w >= 200);
  if (pick && good(pick)) return pick.url;
  const parent = img.parentElement;
  if (parent && nameOf(parent) === "picture") {
    const sources: Candidate[] = [];
    const kids = parent.childNodes;
    for (let i = 0, n = Math.min(kids.length, 40); i < n; i++) {
      const el = kids[i] as Element;
      if (el.nodeType !== 1 || nameOf(el) !== "source") continue;
      const type = el.getAttribute("type");
      if (!type || READABLE_TYPE.test(type.trim())) sources.push(...attrSet(el));
    }
    const s = nearest(sources, width) ?? sources[0];
    if (s && good(s)) return s.url;
  }
  for (const a of LAZY_SRC) {
    const at = pictureAddress(img.getAttribute(a), base);
    if (at) return at;
  }
  const src = pictureAddress(img.getAttribute("src"), base);
  if (src && !STAND_IN.test(lastPart(src))) return src;
  return pick?.url ?? own[0]?.url ?? null;
}

/** The last part of an address's path: what the picture's file is called. */
const lastPart = (url: string): string => { const path = url.split(/[?#]/, 1)[0] ?? ""; return path.slice(path.lastIndexOf("/") + 1); };

/** Pictures that exist to count readers, by where they are. Most others say so by being one pixel wide. */
const COUNTER = /^https?:\/\/(pixel\.wp\.com|stats\.wordpress\.com|feeds\.feedburner\.com|[a-z0-9.-]*\.doubleclick\.net|www\.google-analytics\.com|sb\.scorecardresearch\.com|pixel\.[a-z0-9.-]+|b\.gif)\//i;

/** A whole number of pixels from an attribute; undefined for a percentage or nothing. */
function pixels(el: Element, name: string): number | undefined {
  const m = /^\s*(\d{1,5})(?:\.\d+)?(?:px)?\s*$/i.exec(el.getAttribute(name)?.slice(0, 20) ?? "");
  return m ? Number(m[1]) : undefined;
}

// ------------------------------------------------------------------ embeds

/** A video or a post another site would show in a frame: the page a person can open instead, and what to call it. */
function embedOf(raw: string | null, base: string): { url: string; name: string } | null {
  const url = parse(raw?.trim(), base);
  if (!url) return null;
  const host = url.hostname.replace(/^www\./, "");
  const id = (re: RegExp) => re.exec(url.pathname)?.[1];
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "m.youtube.com") {
    const v = id(/^\/(?:embed|v|shorts|live)\/([\w-]{6,20})/) ?? url.searchParams.get("v");
    if (v && v !== "videoseries" && /^[\w-]{6,20}$/.test(v)) return { url: `https://www.youtube.com/watch?v=${v}`, name: "Video on YouTube" };
    const list = url.searchParams.get("list");
    return list && /^[\w-]{6,60}$/.test(list) ? { url: `https://www.youtube.com/playlist?list=${list}`, name: "Videos on YouTube" } : null;
  }
  if (host === "youtu.be") { const v = id(/^\/([\w-]{6,20})/); return v ? { url: `https://www.youtube.com/watch?v=${v}`, name: "Video on YouTube" } : null; }
  if (host === "player.vimeo.com") { const v = id(/^\/video\/(\d+)/); return v ? { url: `https://vimeo.com/${v}`, name: "Video on Vimeo" } : null; }
  if (host === "dailymotion.com" || host === "geo.dailymotion.com") {
    const v = id(/^\/embed\/video\/(\w+)/) ?? url.searchParams.get("video");
    return v && /^\w+$/.test(v) ? { url: `https://www.dailymotion.com/video/${v}`, name: "Video on Dailymotion" } : null;
  }
  if (host === "platform.twitter.com" || host === "platform.x.com") {
    const v = url.searchParams.get("id");
    return v && /^\d+$/.test(v) ? { url: `https://twitter.com/i/status/${v}`, name: "Post on X" } : null;
  }
  if (host === "tiktok.com") { const v = id(/^\/embed\/(?:v2\/)?(\d+)/); return v ? { url: `https://www.tiktok.com/embed/v2/${v}`, name: "Video on TikTok" } : null; }
  if (host === "open.spotify.com") { const v = id(/^\/embed\/((?:track|album|playlist|episode|show)\/\w+)/); return v ? { url: `https://open.spotify.com/${v}`, name: "Audio on Spotify" } : null; }
  return null;
}

// ------------------------------------------------------------------ elements

export const nameOf = (el: Element): string => el.localName.toLowerCase();
const setOf = (names: string) => new Set(names.split(" "));

/** Never read: what runs, what is filled in, what is drawn by code, and what a browser would not show. */
const SKIP = setOf("script style template svg canvas button input select textarea option optgroup datalist object applet param map area dialog head title meta link base source track rp noframes noembed frameset frame progress meter");
/** What starts on its own line. */
const BLOCK = setOf("html body p div section article main header footer aside nav address center details fieldset legend hgroup search dl tbody thead tfoot tr td th caption form figure figcaption blockquote ul ol menu dir li dt dd summary h1 h2 h3 h4 h5 h6 amp-accordion amp-carousel");
const BOLD = setOf("b strong");
const ITALIC = setOf("i em cite var dfn");
const CODE = setOf("code kbd samp tt");

const HIDDEN_STYLE = /(?:^|[;\s])(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;
/** Words written for a screen reader beside a button or an icon that is not kept here. */
const HIDDEN_CLASS = /(?:^|\s)(?:sr-only|screen-reader-text|visually-?hidden)(?:\s|$)/i;

/** True for what the page itself does not show. */
export function isHidden(el: Element): boolean {
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden")?.trim().toLowerCase() === "true") return true;
  const style = el.getAttribute("style");
  if (style && HIDDEN_STYLE.test(style.slice(0, 2000))) return true;
  const cls = el.getAttribute("class");
  return !!cls && HIDDEN_CLASS.test(cls.slice(0, 500));
}

const SUPER: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "−": "⁻", n: "ⁿ", i: "ⁱ" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋", "−": "₋" };
/** "m2" for m² and "claim1" for a footnote read wrong, so small raised figures keep their place when Unicode has them. */
function shifted(s: string, map: Record<string, string>): string {
  if (s.length > 12) return s;
  const out = Array.from(s, (c) => map[c]);
  return out.every((c) => c !== undefined) ? out.join("") : s;
}

// ------------------------------------------------------------------ the walk

type Kind = "p" | "quote" | "li" | "h" | "term" | "caption";
type ImgBlock = Extract<Block, { t: "img" }>;
type LiBlock = Extract<Block, { t: "li" }>;
interface Figure { last?: ImgBlock; caption: string }
interface List { ordered: boolean; next: number; depth: number }
interface Item { ordered: boolean; n?: number; depth: number; block?: LiBlock; chars: number }

/** What the elements around a piece of text say about it. Shared by everything under one element, replaced when one changes it. */
interface Ctx {
  kind: Kind;
  level: number;
  b?: boolean; i?: boolean; code?: boolean; a?: string;
  shift?: Record<string, string>;
  list?: List; item?: Item; figure?: Figure;
  /** Inside a table that lays the page out. */
  cell?: boolean;
  /** Inside a `noscript`: only its picture is wanted. */
  onlyPictures?: boolean;
}

interface Frame { kids: ArrayLike<Node>; n: number; i: number; ctx: Ctx; leave?: () => void }

export interface ReadOptions {
  /** Elements the walk passes by, with everything in them. */
  skip?: ReadonlySet<Element>;
  /** Reads the text a `noscript` holds, where the page keeps it as text. A worker has none, and leaves such a page part out before (core/pageTree.ts). */
  parse?: (html: string) => Document;
}

/** The blocks of an element. `blocksFromElement` with a set of elements to leave out, which core/extract.ts uses. */
export function readBlocks(root: Element, base: string, opts: ReadOptions = {}): Block[] {
  const out: Block[] = [];
  const stack: Frame[] = [];
  let spans: Span[] = [];
  let spanCount = 0;
  /** What the text being gathered belongs to; null when there is none yet. */
  let of: Ctx | null = null;
  /** White space seen but not written yet: it counts only when more text follows. */
  let gap = false;
  let breaks = 0;
  /** The text ends with a line break. Remembered, because looking at a text this long after every word would take longer each time. */
  let atBreak = false;
  /** Pictures met in the middle of a heading or a list item: they follow it, so its words stay together. */
  let held: ImgBlock[] = [];
  /** The last picture since any text: read, or a stand-in whose real address is in the `noscript` beside it. */
  let picture: "read" | "missing" | undefined;
  let tableBudget: number = CAPS.tableNodes;
  let forms = 0;

  const full = () => out.length >= LIMITS.blocks;

  function add(text: string, c: Ctx) {
    const plain = spanCount >= CAPS.spans;
    const b = !plain && !!c.b && c.kind !== "h", i = !plain && !!c.i, code = !plain && !!c.code, a = plain ? undefined : c.a;
    const last = spans[spans.length - 1];
    if (last && !!last.b === b && !!last.i === i && !!last.code === code && last.a === a) { last.text += text; return; }
    spanCount++;
    spans.push({ text, ...(b ? { b: true as const } : {}), ...(i ? { i: true as const } : {}), ...(code ? { code: true as const } : {}), ...(a ? { a } : {}) });
  }

  function words(raw: string, c: Ctx) {
    if (c.onlyPictures) return;
    let s = fold(raw);
    if (!s) return;
    const before = s.startsWith(" "), after = s.endsWith(" ");
    // Not `trim`: that would take a no-break space too, and glue two words together.
    s = s.slice(before ? 1 : 0, after ? -1 : undefined);
    if (!s) { gap = true; return; }
    if (c.shift) s = shifted(s, c.shift);
    if (breaks && spans.length) {
      const n = breaks;
      if (n > 1 && (c.kind === "p" || c.kind === "quote")) flush();
      else if (c.kind === "h" || c.kind === "term" || c.kind === "caption") gap = true;
      else { const last = spans[spans.length - 1]; if (last) { last.text += "\n"; atBreak = true; } gap = false; breaks = 0; put(s, c); gap = after; return; }
    }
    breaks = 0;
    if (before) gap = true;
    put(s, c);
    gap = after;
  }

  function put(s: string, c: Ctx) {
    const last = spans[spans.length - 1];
    if (gap && last && !atBreak) {
      // The space goes outside a link or a piece of code, so neither is drawn with an empty edge.
      const edge = (x: { a?: string; code?: boolean }) => !!x.a || !!x.code;
      if (!edge(last)) { last.text += " "; add(s, c); }
      else if (last.a === c.a && !!last.code === !!c.code) add(` ${s}`, c);
      else if (!edge(c)) add(` ${s}`, c);
      else { add(" ", { kind: c.kind, level: 0 }); add(s, c); }
    } else add(s, c);
    atBreak = false;
    of ??= c;
    picture = undefined;
  }

  /** Ends the piece of text being gathered and writes it as the block it belongs to. */
  function flush() {
    const c = of, text = spans, pictures = held;
    spans = []; of = null; gap = false; breaks = 0; atBreak = false; held = [];
    // A no-break space at either end was there to push the text about.
    for (let first = text[0]; first; first = text[0]) { first.text = first.text.trimStart(); if (first.text) break; text.shift(); }
    for (let last = text[text.length - 1]; last; last = text[text.length - 1]) { last.text = last.text.trimEnd(); if (last.text) break; text.pop(); }
    if (c && text.length) write(text, c);
    for (const p of pictures) out.push(p);
  }

  function write(text: Span[], c: Ctx) {
    if (c.kind === "caption" && c.figure) {
      const s = plainOf(text);
      c.figure.caption = clip(c.figure.caption ? `${c.figure.caption} ${s}` : s, CAPS.caption);
      return;
    }
    if (c.kind === "h" && plainOf(text).length <= CAPS.heading) { out.push({ t: "h", level: c.level as 2, spans: text }); return; }
    if (c.kind === "quote") { out.push({ t: "quote", spans: text }); return; }
    if (c.kind === "li" && c.item) {
      const item = c.item, chars = plainOf(text).length;
      if (!item.block) {
        item.block = { t: "li", spans: text, ordered: item.ordered, ...(item.n ? { n: item.n } : {}), depth: item.depth };
        item.chars = chars;
        out.push(item.block);
        return;
      }
      // A second paragraph of a short item stays in it. After code or a picture, or in an item as long as a page, it stands alone.
      if (out[out.length - 1] === item.block && item.chars < 1500) {
        const last = item.block.spans[item.block.spans.length - 1];
        if (last) last.text += "\n";
        item.block.spans.push(...text);
        item.chars += chars;
        return;
      }
    }
    out.push({ t: "p", spans: c.kind === "term" ? text.map((s) => ({ ...s, b: true as const })) : text });
  }

  /** A block of its own that is not text. */
  function push(b: Block) { flush(); out.push(b); }

  function enter(el: Element, c: Ctx, leave?: () => void) {
    if (stack.length >= CAPS.depth) { leave?.(); return; }
    const kids = el.childNodes;
    stack.push({ kids, n: kids.length, i: 0, ctx: c, leave });
  }
  /** Goes into an element that starts and ends on its own line. */
  function enterBlock(el: Element, c: Ctx, leave?: () => void) {
    flush();
    enter(el, c, () => { flush(); leave?.(); });
  }

  function img(el: Element, c: Ctx) {
    const w = pixels(el, "width"), h = pixels(el, "height");
    const alt = oneLine(el.getAttribute("alt"), CAPS.alt);
    if ((w !== undefined && w <= 2) || (h !== undefined && h <= 2) || /(?:^|[;\s])(?:width|height)\s*:\s*[012]px/i.test((el.getAttribute("style") ?? "").slice(0, 500))) return;
    const cls = (el.getAttribute("class") ?? "").slice(0, 300);
    const small = w !== undefined && h !== undefined && w <= 32 && h <= 32;
    if (/\b(?:emoji|smiley|emoticon)\b/i.test(cls) || (small && alt.length <= 8)) {
      // A drawn emoji is a character of the sentence; any other icon this small says nothing on its own.
      if (alt && alt.length <= 16) words(alt, c);
      return;
    }
    if (alt && /\b(?:latex|tex|math|mwe-math[\w-]*)\b/i.test(cls)) { words(alt, { ...c, code: true }); return; }
    if (small) return;
    const src = pictureSource(el, base, w);
    if (!src || COUNTER.test(src)) { picture ??= "missing"; return; }
    // The browser cannot redraw a drawing made of code (an SVG) here, so it is kept only for the words that describe it.
    if (/\.svgz?$/i.test(lastPart(src)) && !alt && !c.figure) return;
    const last = held[held.length - 1] ?? (spans.length ? undefined : out[out.length - 1]);
    if (last?.t === "img" && last.src.split("?", 1)[0] === src.split("?", 1)[0]) { last.alt ||= alt; picture = "read"; return; }
    const block: ImgBlock = { t: "img", src, alt: /^[\w-]+\.(?:jpe?g|png|gif|webp)$/i.test(alt) ? "" : alt, ...(w && h ? { w, h } : {}) };
    if (spans.length && (c.kind === "h" || c.kind === "li" || c.kind === "term" || c.kind === "caption")) held.push(block);
    else push(block);
    if (c.figure) c.figure.last = block;
    picture = "read";
  }

  function embed(found: { url: string; name: string } | null, title: string | null, c: Ctx) {
    if (!found || c.onlyPictures) return;
    const name = oneLine(title, 200);
    push({ t: "p", spans: [{ text: name && !/^(youtube|vimeo|video|embed|spotify)( video)?( player| embed)?$/i.test(name) ? `${found.name}: ${name}` : found.name, a: found.url }] });
  }

  /** The recording of a `video` or `audio`, as a link to it. */
  function recording(el: Element, name: string, c: Ctx) {
    let at = linkAddress(el.getAttribute("src"), base);
    const kids = el.childNodes;
    for (let i = 0, n = Math.min(kids.length, 40); i < n && !at; i++) {
      const k = kids[i] as Element;
      if (k.nodeType === 1 && nameOf(k) === "source") at = linkAddress(k.getAttribute("src"), base);
    }
    embed(at ? { url: at, name } : null, el.getAttribute("title") ?? el.getAttribute("aria-label"), c);
  }

  function noscript(el: Element, c: Ctx) {
    if (picture === "read") return;
    const pictures: Ctx = { ...c, onlyPictures: true };
    const only = el.childNodes.length === 1 ? el.childNodes[0] : undefined;
    // Where scripting is on, a parser keeps what is inside as text. DOMParser does not, but the text costs nothing to understand.
    if (opts.parse && only?.nodeType === 3 && only.nodeValue && only.nodeValue.length < 20_000 && /<img\b/i.test(only.nodeValue)) {
      const body = opts.parse(only.nodeValue).body;
      if (body) enter(body, pictures);
    } else enter(el, pictures);
  }

  function figure(el: Element, c: Ctx) {
    const f: Figure = { caption: "" };
    enterBlock(el, { ...c, figure: f }, () => {
      if (!f.caption) return;
      if (f.last) f.last.caption = f.caption;
      else out.push({ t: "p", spans: [{ text: f.caption }] });
    });
  }

  function code(el: Element, c: Ctx) {
    if (c.onlyPictures) return;
    const text = codeOf(el);
    // The line numbers some sites put in a column of their own, beside the code.
    if (!text || (c.cell && /^[\d\s]+$/.test(text) && text.includes("\n"))) return;
    push({ t: "code", text });
  }

  function table(el: Element, c: Ctx) {
    flush();
    const cls = (el.getAttribute("class") ?? "").slice(0, 300);
    // Blogger puts a picture and its caption in a table.
    if (/\btr-caption-container\b/.test(cls)) { figure(el, c); return; }
    const facts = c.onlyPictures ? null : tableOf(el, tableBudget);
    if (facts) tableBudget -= facts.cost;
    if (facts?.table) {
      if (facts.caption) out.push({ t: "p", spans: [{ text: facts.caption, b: true }] });
      out.push(facts.table);
      return;
    }
    enterBlock(el, { ...c, cell: true });
  }

  function element(el: Element, c: Ctx) {
    if (opts.skip?.has(el)) return;
    const tag = nameOf(el);
    // Some pages hide themselves until their script has run, so the outermost element is always read.
    if (SKIP.has(tag) || (el !== root && isHidden(el))) return;
    switch (tag) {
      case "br": if (spans.length) breaks++; return;
      case "hr": if (!c.onlyPictures) push({ t: "rule" }); return;
      case "img": case "amp-img": img(el, c); return;
      case "noscript": noscript(el, c); return;
      case "iframe": case "embed": case "amp-iframe":
        embed(embedOf(el.getAttribute("src"), base) ?? embedOf(el.getAttribute("data-src"), base) ?? embedOf(el.getAttribute("data-lazy-src"), base), el.getAttribute("title"), c);
        return;
      case "lite-youtube": case "amp-youtube": {
        const v = el.getAttribute("videoid") ?? el.getAttribute("data-videoid");
        embed(v ? embedOf(`https://www.youtube.com/embed/${v}`, base) : null, el.getAttribute("playlabel"), c);
        return;
      }
      case "video": recording(el, "Video", c); return;
      case "audio": recording(el, "Audio", c); return;
      case "pre": case "xmp": case "listing": case "plaintext": code(el, c); return;
      case "table": table(el, c); return;
      case "math": {
        const said = formulaOf(el);
        if (said) words(said, { ...c, code: true });
        return;
      }
      case "form":
        // A form asks for something; it is not the article. Some old sites wrap the whole page in one, so one full of text is read.
        if (++forms > 3 || !hasProse(el, 500)) return;
        enterBlock(el, c);
        return;
      case "figure": figure(el, c); return;
      case "figcaption": enterBlock(el, c.figure ? { ...c, kind: "caption" } : c); return;
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
        // Quoted or inside a caption it is part of that, not a part of this article.
        enterBlock(el, c.kind === "quote" || c.kind === "caption" ? { ...c, b: true } : { ...c, kind: "h", level: Number(tag[1]) });
        return;
      case "blockquote": enterBlock(el, { ...c, kind: "quote", item: undefined }); return;
      case "ul": case "ol": case "menu": case "dir": {
        const start = Number.parseInt(el.getAttribute("start") ?? "", 10);
        enterBlock(el, { ...c, list: { ordered: tag === "ol", next: start >= 1 && start < 1e6 ? start : 1, depth: c.list ? c.list.depth + 1 : 0 } });
        return;
      }
      case "li": {
        const list = c.list ?? { ordered: false, next: 1, depth: 0 };
        const value = Number.parseInt(el.getAttribute("value") ?? "", 10);
        if (value >= 1 && value < 1e6) list.next = value;
        const n = list.next++;
        enterBlock(el, { ...c, kind: "li", item: { ordered: list.ordered, ...(list.ordered ? { n } : {}), depth: Math.min(list.depth, CAPS.listDepth), chars: 0 } });
        return;
      }
      case "dt": case "summary": enterBlock(el, { ...c, kind: "term" }); return;
      case "dd": enterBlock(el, { ...c, kind: "p", item: undefined }); return;
      case "a": {
        const href = el.getAttribute("href");
        // The small "#" or "¶" beside a heading is a handle for its address, not a word of it.
        if (c.kind === "h" && href?.includes("#") && /^[#¶§\s🔗]*$/u.test(shortText(el))) return;
        const a = linkAddress(href, base) ?? undefined;
        enter(el, a === c.a ? c : { ...c, a });
        return;
      }
      case "sup": enter(el, { ...c, shift: SUPER }); return;
      case "sub": enter(el, { ...c, shift: SUB }); return;
      case "q": words("\u201c", c); gap = false; enter(el, c, () => { gap = false; words("\u201d", c); }); return;
      case "rt": words("(", c); gap = false; enter(el, c, () => { gap = false; words(")", c); }); return;
      default:
    }
    const cls = el.getAttribute("class");
    if (cls && BLOCK.has(tag)) {
      // WordPress and Blogger write figures without the elements for them.
      const s = cls.slice(0, 300);
      if (/(?:^|\s)wp-caption(?:\s|$)/.test(s)) { figure(el, c); return; }
      if (c.figure && /(?:^|\s)(?:wp-caption-text|tr-caption)(?:\s|$)/.test(s)) { enterBlock(el, { ...c, kind: "caption" }); return; }
    }
    if (BLOCK.has(tag)) { enterBlock(el, c); return; }
    const style = el.getAttribute("style")?.slice(0, 500);
    const b = c.b || BOLD.has(tag) || (!!style && /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(style));
    const i = c.i || ITALIC.has(tag) || (!!style && /font-style\s*:\s*italic/i.test(style));
    const mono = c.code || CODE.has(tag);
    enter(el, b === !!c.b && i === !!c.i && mono === !!c.code ? c : { ...c, b, i, code: mono });
  }

  element(root, { kind: "p", level: 2 });
  for (let f = stack[stack.length - 1]; f && !full(); f = stack[stack.length - 1]) {
    if (f.i >= f.n) { stack.pop(); f.leave?.(); continue; }
    const node = f.kids[f.i++];
    if (!node) continue;
    if (node.nodeType === 3) words(node.nodeValue ?? "", f.ctx);
    else if (node.nodeType === 1) element(node as Element, f.ctx);
  }
  if (!full()) flush();
  return tidy(out);
}

const plainOf = (spans: readonly Span[]): string => { let s = ""; for (const x of spans) s += x.text; return s; };

/** The text of an element as one line, reading no more of it than `max` needs. */
export function textOf(el: Element | undefined, max: number): string {
  if (!el) return "";
  let s = "";
  walk(el, 5000, (node) => {
    if (s.length > max * 8) return false;
    if (node.nodeType === 3) s += node.nodeValue ?? "";
    else if (node.nodeType === 1 && (nameOf(node as Element) === "br" || BLOCK.has(nameOf(node as Element)))) s += " ";
    return node.nodeType === 1 && !SKIP.has(nameOf(node as Element)) && !isHidden(node as Element);
  });
  return oneLine(s, max);
}

/** The first few characters of an element, without reading the rest of it. */
function shortText(el: Element): string {
  let node: Node | null = el;
  for (let i = 0; node && i < 6; i++) {
    if (node.nodeType === 3) return node.nodeValue?.slice(0, 20) ?? "";
    if (node.childNodes.length > 1) return "more";
    node = node.childNodes[0] ?? null;
  }
  return "";
}

/** A formula in the writing its author used, when the page carries it; its characters in a row otherwise. */
function formulaOf(el: Element): string {
  const alt = el.getAttribute("alttext");
  if (alt) return oneLine(alt, 2000);
  let tex = "", text = "";
  walk(el, 5000, (node, parent) => {
    // The same formula once more as markup (`annotation-xml`), or something that has no place in one.
    if (node.nodeType === 1) { const tag = nameOf(node as Element); return tag !== "annotation-xml" && !SKIP.has(tag); }
    if (node.nodeType !== 3) return false;
    if (nameOf(parent) !== "annotation") text += node.nodeValue ?? "";
    else if (/tex/i.test(parent.getAttribute("encoding") ?? "")) tex += node.nodeValue ?? "";
    return true;
  });
  return oneLine(tex || text, 2000);
}

/** Visits up to `budget` nodes under `root` in order. `see` answers false to pass by what is inside. Answers what it cost. */
export function walk(root: Element, budget: number, see: (node: Node, parent: Element) => boolean | undefined, after?: (el: Element) => void): number {
  const stack: { el: Element; kids: ArrayLike<Node>; n: number; i: number }[] = [{ el: root, kids: root.childNodes, n: root.childNodes.length, i: 0 }];
  let cost = 0;
  for (let f = stack[stack.length - 1]; f; f = stack[stack.length - 1]) {
    if (f.i >= f.n) { stack.pop(); if (stack.length) after?.(f.el); continue; }
    if (++cost > budget) return cost;
    const node = f.kids[f.i++];
    if (!node || see(node, f.el) === false || node.nodeType !== 1) continue;
    stack.push({ el: node as Element, kids: node.childNodes, n: node.childNodes.length, i: 0 });
  }
  return cost;
}

/** True when an element holds at least `chars` of text in paragraphs. */
function hasProse(el: Element, chars: number): boolean {
  let n = 0;
  walk(el, 20_000, (node, parent) => {
    if (n >= chars) return false;
    if (node.nodeType === 3 && /^(?:p|blockquote|pre|td|div|span|em|strong|a)$/.test(nameOf(parent))) n += (node.nodeValue ?? "").trim().length;
    return node.nodeType !== 1 || !SKIP.has(nameOf(node as Element));
  });
  return n >= chars;
}

const LINE = setOf("div p li tr section");
const GUTTER = /(?:^|\s)(?:lineno|linenos|line-numbers?|line-numbers-rows|gutter|gl|hljs-ln-numbers)(?:\s|$)/i;

/** The text of a `pre` with its line breaks, including those a site draws with elements instead of writing. */
function codeOf(el: Element): string {
  const parts: string[] = [];
  let chars = 0, ended = true;
  const add = (t: string) => { if (t) { parts.push(t); chars += t.length; ended = t.endsWith("\n"); } };
  walk(el, 400_000, (node) => {
    if (chars > CAPS.code) return false;
    if (node.nodeType === 3) { add(node.nodeValue ?? ""); return true; }
    if (node.nodeType !== 1) return false;
    const tag = nameOf(node as Element);
    if (tag === "br") { add("\n"); return false; }
    return !SKIP.has(tag) && !isHidden(node as Element) && !GUTTER.test(((node as Element).getAttribute("class") ?? "").slice(0, 300));
  }, (child) => { if (!ended && LINE.has(nameOf(child))) add("\n"); });
  return clip(cleanText(parts.join("").replace(/\r\n?/g, "\n")).replace(/^(?:[ \t]*\n)+/, "").trimEnd(), CAPS.code);
}

/** What only a table that lays the page out would hold. */
const LAYOUT = setOf("table h1 h2 h3 h4 h5 h6 pre blockquote figure ul ol iframe video form hr");

/** A table of facts as rows of text; `table` is absent for one that lays the page out, which is then read as ordinary content. */
function tableOf(el: Element, budget: number): { table?: Block; caption?: string; cost: number } {
  if (budget <= 0 || /^\s*(?:presentation|none)\s*$/i.test(el.getAttribute("role") ?? "")) return { cost: 0 };
  const rows: string[][] = [];
  /** For each column, how many more rows a tall cell above still covers. */
  const covered: number[] = [];
  let row: string[] | null = null, col = 0, cell: string | null = null, wide = 1, tall = 1, caption: string | null = null;
  let layout = false, heads = 0, cells = 0, firstHeads = 0, firstCells = 0, pictures = 0, more = false, inHead = false, firstInHead = false;

  const skipCovered = () => { while (row && (covered[col] ?? 0) > 0) { covered[col] = (covered[col] ?? 1) - 1; row[col] = ""; col++; } };
  const span = (c: Element, name: string, max: number) => Math.min(max, Math.max(1, Number.parseInt(c.getAttribute(name) ?? "", 10) || 1));

  const cost = walk(el, budget, (node, parent) => {
    if (layout || more) return false;
    if (node.nodeType === 3) {
      const at = nameOf(parent);
      if (caption !== null && at !== "table" && cell === null) caption += node.nodeValue ?? "";
      else if (cell !== null) cell += node.nodeValue ?? "";
      return true;
    }
    if (node.nodeType !== 1) return false;
    const child = node as Element, tag = nameOf(child);
    if (LAYOUT.has(tag)) { layout = true; return false; }
    if (SKIP.has(tag) || tag === "noscript" || isHidden(child)) return false;
    if (tag === "caption") { caption = ""; return true; }
    if (tag === "thead") inHead = true;
    else if (tag === "tr") {
      if (rows.length >= CAPS.rows) { more = true; return false; }
      row = []; col = 0;
    } else if ((tag === "td" || tag === "th") && row) {
      skipCovered();
      cell = ""; wide = span(child, "colspan", CAPS.cells); tall = span(child, "rowspan", CAPS.rows);
      cells++;
      if (tag === "th") heads++;
      if (!rows.length) { firstCells++; if (tag === "th") firstHeads++; firstInHead = inHead; }
    } else if (tag === "img") {
      pictures++;
      if (cell !== null) cell += ` ${child.getAttribute("alt")?.slice(0, 200) ?? ""} `;
    } else if (cell !== null && (tag === "br" || BLOCK.has(tag))) cell += " ";
    return true;
  }, (child) => {
    const tag = nameOf(child);
    if (tag === "thead") inHead = false;
    else if ((tag === "td" || tag === "th") && row && cell !== null) {
      const text = fold(cell).trim();
      if (text.length > CAPS.cell && !heads) layout = true;
      row[col] = clip(text, CAPS.cell);
      for (let k = 0; k < wide && col + k < 200; k++) { if (k) row[col + k] = ""; covered[col + k] = tall - 1; }
      col += wide;
      cell = null;
    } else if (tag === "tr" && row) {
      skipCovered();
      if (row.some(Boolean)) rows.push(row);
      row = null;
    } else if (cell !== null && BLOCK.has(tag)) cell += " ";
  });

  if (layout || cost > budget || rows.length < 2 || cells < 3 || (pictures && !heads)) return { cost };
  // Columns with nothing in them are space the page drew; what is left has to be a table still.
  const width = Math.min(200, Math.max(...rows.map((r) => r.length)));
  const used: number[] = [];
  for (let k = 0; k < width; k++) if (rows.some((r) => r[k])) used.push(k);
  if (used.length < 2) return { cost };
  const columns = used.slice(0, CAPS.cells);
  const kept = rows.map((r) => columns.map((k) => r[k] ?? ""));
  // A table cut short says so; facts that go missing without a sign would be worse than none.
  if (more) kept.push(columns.map((_, k) => (k ? "" : "\u2026")));
  if (used.length > columns.length) for (const r of kept) r[r.length - 1] = "\u2026";
  const said = caption === null ? "" : oneLine(caption, CAPS.caption);
  return { cost, ...(said ? { caption: said } : {}), table: { t: "table", head: firstInHead || (firstCells > 0 && firstHeads === firstCells), rows: kept } };
}

/** The line WordPress adds to every post in a feed. */
const FEED_TAIL = /^The post .{1,400} (?:first appeared|appeared first) on .{1,200}$/;

/** Headings in steps from 2 to 4, whatever levels the page gave them: the first is a 2, and none is more than one below the last. */
export function stepHeadings(blocks: readonly Block[]): Block[] {
  /** The page's own levels of the headings this one is inside of. */
  const above: number[] = [];
  return blocks.map((b) => {
    if (b.t !== "h") return b;
    while (above.length && (above[above.length - 1] ?? 0) >= b.level) above.pop();
    above.push(b.level);
    return { ...b, level: Math.min(4, above.length + 1) as 2 | 3 | 4 };
  });
}

/** The last pass: headings in steps, and no lines drawn between nothing. */
function tidy(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of stepHeadings(blocks)) {
    if (out.length >= LIMITS.blocks) break;
    if (b.t !== "rule" || (out.length && out[out.length - 1]?.t !== "rule")) out.push(b);
  }
  const last = out[out.length - 1];
  if (last?.t === "p" && FEED_TAIL.test(plainOf(last.spans).slice(0, 800))) out.pop();
  while (out[out.length - 1]?.t === "rule") out.pop();
  return out;
}

// ------------------------------------------------------------------ what the rest of the app calls

/** The blocks of an element of a page that was read already. Addresses are read against `base`, never against a `<base>` of the page. */
export const blocksFromElement = (root: Element, base: string): Block[] => readBlocks(root, base);

/** Only for a view: a worker has no DOMParser. */
export const parseHtml = (html: string): Document => new DOMParser().parseFromString(html, "text/html");

/** The blocks of a post's HTML. Text without any markup is split where it has empty lines. */
export function blocksFromHtml(html: string, base: string): Block[] {
  let s = html.length > CAPS.html ? html.slice(0, CAPS.html) : html;
  if (!/<[a-z!/]/i.test(s)) s = s.split("\n").map((l) => (l.trim() ? l : "<p>")).join("\n");
  const doc = parseHtml(s);
  return doc.body ? readBlocks(doc.body, base, { parse: parseHtml }) : [];
}

/** The words of one block as a person reads them. */
export function blockText(b: Block): string {
  switch (b.t) {
    case "code": return b.text;
    case "table": return b.rows.map((r) => r.join("\t")).join("\n");
    case "img": return b.caption ?? "";
    case "rule": return "";
    default: return plainOf(b.spans);
  }
}

/** The words of an article: paragraphs apart, list items under each other. For searching, counting and the first lines in a list. */
export function blocksText(blocks: readonly Block[]): string {
  const parts: string[] = [];
  let before: Block | undefined;
  for (const b of blocks) {
    const text = blockText(b);
    if (!text) continue;
    if (before) parts.push(before.t === "li" && b.t === "li" ? "\n" : "\n\n");
    parts.push(text);
    before = b;
  }
  return parts.join("");
}

/** Written without spaces between words. The long mark and the repeat marks belong to these but to no script of their own. */
const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc\u3005\u3006]/gu;
const SOUTH_EAST = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

/**
 * How many words a text has, to say how long it takes to read. Chinese and Japanese put about two characters in a word and Thai,
 * Lao, Khmer and Burmese about five; an estimate from those is the same in the worker and the view, which a dictionary is not.
 */
export function countWords(text: string): number {
  let east = 0, southEast = 0;
  const rest = text.replace(EAST, () => { east++; return " "; }).replace(SOUTH_EAST, () => { southEast++; return " "; });
  let n = 0;
  for (const _ of rest.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'\u2019._-]*/gu)) n++;
  return n + Math.ceil(east / 2) + Math.ceil(southEast / 5);
}
