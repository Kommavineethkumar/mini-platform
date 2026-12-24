// A small, forgiving XML reader for feeds. The worker's QuickJS has no DOMParser, and many feeds are not quite XML.
//
// What it is given is a stranger's text, so its work is bounded: one pass, a cap on depth and on nodes, and nothing a document declares
// for itself (a DOCTYPE, its entities, anything it points to) is ever read.
import { decodeEntities, escapeHtml, tagEnd } from "./text";

export interface XmlNode {
  /** The name without its prefix, in lower case. */
  name: string;
  /** Which vocabulary it is from: "" for none or RSS, else a short name (`NAMESPACES`), or the prefix as written when we do not know it. */
  ns: string;
  attrs: Record<string, string>;
  kids: (XmlNode | string)[];
}

/** Namespaces by address, lower case, without a last "/" or "#". */
const NAMESPACES: Record<string, string> = {
  "http://www.w3.org/2005/atom": "atom",
  "http://purl.org/atom/ns": "atom",
  "http://purl.org/rss/1.0": "",
  "http://my.netscape.com/rdf/simple/0.9": "",
  "http://channel.netscape.com/rdf/simple/0.9": "",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns": "rdf",
  "http://purl.org/rss/1.0/modules/content": "content",
  "http://www.youtube.com/xml/schemas/2015": "yt",
  "http://purl.org/dc/elements/1.1": "dc",
  "http://purl.org/dc/terms": "dc",
  "http://search.yahoo.com/mrss": "media",
  "http://www.itunes.com/dtds/podcast-1.0.dtd": "itunes",
  "http://www.w3.org/1999/xhtml": "xhtml",
  "http://rssnamespace.org/feedburner/ext/1.0": "feedburner",
};

export interface XmlLimits {
  nodes?: number;
  depth?: number;
  /** The text is a web page: more elements hold nothing, a new list item ends the last one, and "/>" ends no element, and blank text is one space. */
  html?: true;
}

const ATTR = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

function attributes(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!src.trim()) return out;
  let n = 0;
  for (const m of src.matchAll(ATTR)) {
    if (++n > 100) break;
    const key = (m[1] ?? "").toLowerCase();
    if (!Object.hasOwn(out, key)) out[key] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Elements that are never inside one of their own kind: a new one ends one that was left open. */
const SIBLINGS = new Set(["item", "entry"]);

/** HTML elements that hold nothing: a site that writes its HTML straight into the feed does not close them. */
const EMPTY = new Set(["br", "hr", "img", "wbr"]);
const EMPTY_HTML = new Set([...EMPTY, "area", "base", "col", "embed", "input", "link", "meta", "param", "source", "track"]);

/** In a web page: elements that a new one of this name ends, and those that it does not look past. */
const ENDS: Record<string, { these: Set<string>; within: Set<string> }> = {
  li: { these: new Set(["li"]), within: new Set(["ul", "ol", "menu"]) },
  tr: { these: new Set(["tr"]), within: new Set(["table"]) },
  td: { these: new Set(["td", "th"]), within: new Set(["tr", "table"]) },
  dt: { these: new Set(["dt", "dd"]), within: new Set(["dl"]) },
  p: { these: new Set(["p"]), within: new Set(["a", "table", "td", "th", "button", "div", "li", "article", "section"]) },
};
for (const name of ["th", "dd"]) ENDS[name] = ENDS[name === "th" ? "td" : "dt"] as (typeof ENDS)[string];
for (const name of ["address", "article", "aside", "blockquote", "div", "dl", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "main", "nav", "ol", "pre", "section", "table", "ul"]) ENDS[name] = ENDS.p as (typeof ENDS)[string];

/** The document as a tree under a node named "#doc". Never throws; what cannot be read is left out. */
export function parseXml(src: string, limits: XmlLimits = {}): XmlNode {
  const maxNodes = limits.nodes ?? 200_000, maxDepth = limits.depth ?? 100, page = limits.html === true;
  const doc: XmlNode = { name: "#doc", ns: "", attrs: {}, kids: [] };
  const open: { node: XmlNode; raw: string; scope: Record<string, string> }[] = [{ node: doc, raw: "", scope: {} }];
  const top = () => open[open.length - 1] as (typeof open)[number];
  let nodes = 0, textFrom = 0, at = 0, endTags = 0;
  const flush = (to: number) => {
    if (page && to > textFrom && !/\S/.test(src.slice(textFrom, to))) { top().node.kids.push(" "); nodes++; return; }
    if (to > textFrom) { top().node.kids.push(decodeEntities(src.slice(textFrom, to))); nodes++; }
  };
  while (nodes < maxNodes && !(page && endTags > maxNodes * 3)) {
    const lt = src.indexOf("<", at);
    if (lt < 0) break;
    const c = src.charCodeAt(lt + 1);
    if (c === 33) { // <!
      if (src.startsWith("<!--", lt)) {
        const end = src.indexOf("-->", lt + 4);
        flush(lt);
        at = textFrom = end < 0 ? src.length : end + 3;
      } else if (src.startsWith("<![CDATA[", lt)) {
        const end = src.indexOf("]]>", lt + 9);
        flush(lt);
        top().node.kids.push(src.slice(lt + 9, end < 0 ? src.length : end));
        nodes++;
        at = textFrom = end < 0 ? src.length : end + 3;
      } else {
        // A DOCTYPE, with the declarations in its [ ] when it has them. All of it is passed over.
        flush(lt);
        let end = src.indexOf(">", lt);
        // Looked for in the declaration alone: a file of a million of them must not be read a million times.
        const bracket = src.slice(lt, end < 0 ? lt : end).indexOf("[");
        if (bracket >= 0) {
          const inner = src.indexOf("]", lt + bracket);
          end = inner < 0 ? -1 : src.indexOf(">", inner);
        }
        at = textFrom = end < 0 ? src.length : end + 1;
      }
      continue;
    }
    if (c === 63) { // <?
      flush(lt);
      const end = src.indexOf("?>", lt);
      at = textFrom = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === 47) { // </
      const gt = src.indexOf(">", lt);
      if (gt < 0) break;
      flush(lt);
      endTags++;
      const raw = src.slice(lt + 2, gt).trim().toLowerCase();
      // Closes the nearest one with its name, and with it whatever was left open inside. An end with no start is nothing.
      for (let i = open.length - 1; i > 0; i--) if (open[i]?.raw === raw) { open.length = i; break; }
      at = textFrom = gt + 1;
      continue;
    }
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c > 127)) { at = lt + 1; continue; } // "5 < 6"
    const gt = tagEnd(src, lt + 1);
    if (gt < 0) break;
    flush(lt);
    const closed = !page && src.charCodeAt(gt - 1) === 47;
    const inside = src.slice(lt + 1, closed ? gt - 1 : gt);
    const raw = (/^[^\s/]+/.exec(inside)?.[0] ?? "").toLowerCase();
    const attrs = attributes(inside.slice(raw.length));
    if (SIBLINGS.has(raw)) for (let i = open.length - 1; i > 0; i--) if (open[i]?.raw === raw) { open.length = i; break; }
    const ends = page && Object.hasOwn(ENDS, raw) ? ENDS[raw] : undefined;
    if (ends) for (let i = open.length - 1; i > 0; i--) {
      const name = open[i]?.raw ?? "";
      if (ends.these.has(name)) { open.length = i; break; }
      if (ends.within.has(name)) break;
    }
    const parent = top();
    let scope = parent.scope;
    for (const key of Object.keys(attrs)) {
      if (key !== "xmlns" && !key.startsWith("xmlns:")) continue;
      // On top of the outer one, not a copy of it: a thousand elements that each declare one must not copy a thousand.
      if (scope === parent.scope) scope = Object.create(parent.scope) as Record<string, string>;
      scope[key === "xmlns" ? "" : key.slice(6)] = (attrs[key] ?? "").trim().toLowerCase().replace(/[/#]$/, "");
    }
    const colon = raw.indexOf(":");
    const prefix = colon < 0 ? "" : raw.slice(0, colon);
    const node: XmlNode = { name: colon < 0 ? raw : raw.slice(colon + 1), ns: NAMESPACES[scope[prefix] ?? ""] ?? prefix, attrs, kids: [] };
    parent.node.kids.push(node);
    nodes++;
    // Past the depth cap an element is kept without what is inside it: that lands in the deepest one we hold open.
    if (!closed && !(page ? EMPTY_HTML : EMPTY).has(raw) && open.length <= maxDepth) open.push({ node, raw, scope });
    at = textFrom = gt + 1;
  }
  if (nodes < maxNodes) flush(src.length);
  return doc;
}

/** The elements directly inside `node`. */
export const elements = (node: XmlNode): XmlNode[] => node.kids.filter((k): k is XmlNode => typeof k !== "string");

/** All the text inside a node. */
export function textOf(node: XmlNode | undefined): string {
  if (!node) return "";
  let out = "";
  for (const k of node.kids) out += typeof k === "string" ? k : textOf(k);
  return out;
}

/** What is inside a node written as HTML: for content sent as elements instead of as escaped text. */
export function innerHtml(node: XmlNode): string {
  let out = "";
  for (const k of node.kids) {
    if (typeof k === "string") { out += escapeHtml(k); continue; }
    let tag = `<${k.name}`;
    for (const [key, value] of Object.entries(k.attrs)) if (!key.startsWith("xmlns")) tag += ` ${key}="${escapeHtml(value)}"`;
    out += EMPTY.has(k.name) ? `${tag}>` : `${tag}>${innerHtml(k)}</${k.name}>`;
  }
  return out;
}
