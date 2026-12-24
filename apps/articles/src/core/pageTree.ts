// A web page as a flat list of its elements, for core/pagePosts.ts to look through in the worker, which has no DOM. Pure.
//
// The page is a stranger's text and may be made to be slow. So it is read once, up to a size, and every question about what is inside
// an element is a range of the list, never another walk.
import { fold, tagEnd } from "./text";
import { parseXml, type XmlNode } from "./xml";

/** Characters and pieces read of one page. A long front page has a third of the pieces; more would not fit the worker's memory. */
const PAGE_MAX = 1_500_000, PIECES_MAX = 40_000;

/** Elements whose inside is not for reading, or would not be read as elements. */
const SILENT = /<(?:!--|(script|style|noscript|template|svg|iframe|object|textarea|select|canvas|video|audio)(?=[\s/>]))/gi;
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr"]);
export const isInline = (tag: string): boolean => INLINE.has(tag);

/** The page without its scripts, styles, drawings and comments: a "<" in a script is not a tag. */
export function withoutSilent(html: string): string {
  const src = html.slice(0, PAGE_MAX), ends = new Map<string, RegExp>(), parts: string[] = [];
  let at = 0;
  SILENT.lastIndex = 0;
  for (let m = SILENT.exec(src); m; m = SILENT.exec(src)) {
    parts.push(src.slice(at, m.index), " ");
    const name = m[1]?.toLowerCase();
    if (!name) {
      const end = src.indexOf("-->", m.index + 4);
      at = end < 0 ? src.length : end + 3;
    } else {
      const open = tagEnd(src, m.index + 1);
      if (open < 0) at = src.length;
      else if (name === "svg" && src.charCodeAt(open - 1) === 47) at = open + 1;
      else {
        const close = ends.get(name) ?? new RegExp(`</${name}(?=[\\s/>])`, "gi");
        ends.set(name, close);
        close.lastIndex = open + 1;
        const c = close.exec(src), end = c ? src.indexOf(">", c.index) : -1;
        at = end < 0 ? src.length : end + 1;
      }
    }
    if (at >= src.length) break;
    SILENT.lastIndex = at;
  }
  parts.push(src.slice(at));
  return parts.join("");
}

export interface El {
  tag: string;
  attrs: Record<string, string>;
  up: El | null;
  /** Its place in the list, and the place of the last element inside it. */
  i: number;
  last: number;
  /** Its text is `texts` from `from` up to `to`. */
  from: number;
  to: number;
  /** Class names and the id, in lower case. */
  names: string[];
}

export interface PageTree { els: El[]; texts: string[] }

/** Leaves room between the texts of two blocks, so "<div>One</div><div>Two</div>" is not "OneTwo". */
const GAP = " ";
const NO_NAMES: string[] = [];

export function pageTree(html: string): PageTree {
  const els: El[] = [], texts: string[] = [];
  const walk = (node: XmlNode, up: El | null) => {
    for (const kid of node.kids) {
      if (typeof kid === "string") { texts.push(kid); continue; }
      const inline = INLINE.has(kid.name);
      if (!inline) texts.push(GAP);
      const names = kid.attrs.class || kid.attrs.id ? `${(kid.attrs.class ?? "").slice(0, 2000)} ${(kid.attrs.id ?? "").slice(0, 200)}`.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 30) : NO_NAMES;
      const el: El = { tag: kid.name, attrs: kid.attrs, up, i: els.length, last: els.length, from: texts.length, to: texts.length, names };
      els.push(el);
      walk(kid, el); // as deep as parseXml goes, which has a cap
      el.last = els.length - 1;
      el.to = texts.length;
      if (!inline) texts.push(GAP);
    }
    node.kids.length = 0; // read, and no longer needed: a large page fits in memory once, not twice
  };
  walk(parseXml(withoutSilent(html), { html: true, nodes: PIECES_MAX }), null);
  return { els, texts };
}

/** The first `max` characters of a stretch of texts, as one line. */
export function textBetween(texts: readonly string[], from: number, to: number, max: number): string {
  let out = "";
  for (let i = from; i < to && out.length < max * 2 && i - from < 2000; i++) out += (texts[i] ?? "").slice(0, max * 2);
  return fold(out).slice(0, max);
}

export const inside = (el: El, outer: El): boolean => el.i >= outer.i && el.i <= outer.last;
