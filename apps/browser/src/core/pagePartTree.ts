// A web page as a flat list of its elements, for finding one part of it again (core/pagePart.ts, docs/design/page-parts.md). It comes
// from two places and is the same list from both: a page fetched as text (`treeOfHtml`), and a page that is open, read by a script
// (`outlineScript`, checked by `treeOfAnswer`), with what stands inside its components (open shadow roots) and its own frames.
//
// The page is a stranger's text and may be made to be slow or to lie. So it is read once, up to a size, only a short list of attributes
// is kept, and nothing in it is ever run or followed. What people type is never read. Pure, but for the script.
import { isInline, withoutSilent } from "../../../articles/src/core/pageTree";
import { parseXml, type XmlNode } from "../../../articles/src/core/xml";
import { MARK_ATTRS } from "./siteCards";

/** Elements and characters read of one page. The answer of a script must stay under the host's 1 MiB. */
export const OUTLINE_ELS = 20_000, OUTLINE_CHARS = 600_000;
/** What the script's answer may come to, in bytes. */
const ANSWER_BYTES = 850_000;
const DEPTH = 120, ATTR_CHARS = 200;

/** One element of the page. Its place in `PageTree.els` is `i`; those inside it follow it, up to `last`. */
export interface TreeEl {
  i: number; last: number;
  tag: string;
  /** The place of the element around it; -1 for the outermost. */
  up: number;
  depth: number;
  /** The kept attributes: id, role, class, the site's own marks, the address of a link. */
  at: Readonly<Record<string, string>>;
  /** The places of the elements directly inside it. */
  kids: number[];
  /** Its words are `texts` from `from` up to `to`. */
  from: number; to: number;
  /** It stands inside a component or a frame, which only an open page shows. */
  deep: "shadow" | "frame" | null;
}
export interface PageTree {
  els: TreeEl[];
  /** The page's words in order, with `BREAK` between blocks. */
  texts: string[];
  /** The element the person pointed at, when the script was asked about one. */
  picked: number | null;
  /** The page was longer than what is read. */
  cut: boolean;
}

/** Stands between two blocks of the page. No page can write it: control characters are taken out of its words. */
export const BREAK = "\u0001";
const KEPT = new Set<string>(["id", "role", "class", "href", ...MARK_ATTRS]);
/** Left out with all that is in them: nothing to read, or typed by a person. `head` holds no part of the page. */
const LEFT_OUT = new Set(["head", "script", "style", "noscript", "template", "svg", "object", "embed", "canvas", "video", "audio", "textarea", "select", "input", "link", "meta", "option", "datalist"]);
/** The browser puts a <tbody> in by itself, a page's text often has none: both read the same without it. */
const SEEN_THROUGH = new Set(["tbody", "font"]);
const hiddenBy = (a: Record<string, string>): boolean => "hidden" in a || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? "");
const typedIn = (a: Record<string, string>): boolean => ("contenteditable" in a && a.contenteditable !== "false") || a.role === "textbox";

function builder() {
  const els: TreeEl[] = [], texts: string[] = [];
  const out: PageTree = { els, texts, picked: null, cut: false };
  let chars = 0;
  return {
    out,
    full: () => els.length >= OUTLINE_ELS || chars >= OUTLINE_CHARS,
    text(s: string) {
      const t = s.replace(/[\s\p{Cc}\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ");
      if (!t || chars >= OUTLINE_CHARS) { if (t.trim()) out.cut = true; return; }
      const kept = t.slice(0, OUTLINE_CHARS - chars);
      chars += kept.length;
      texts.push(kept);
    },
    gap() { if (texts.length && texts[texts.length - 1] !== BREAK) texts.push(BREAK); },
    open(tag: string, up: TreeEl | null, at: Record<string, string>, deep: TreeEl["deep"]): TreeEl {
      const el: TreeEl = { i: els.length, last: els.length, tag, up: up ? up.i : -1, depth: up ? up.depth + 1 : 0, at, kids: [], from: texts.length, to: texts.length, deep: deep ?? up?.deep ?? null };
      els.push(el);
      up?.kids.push(el.i);
      return el;
    },
    close(el: TreeEl) { el.last = els.length - 1; el.to = texts.length; },
  };
}
const keep = (a: Record<string, unknown>): Record<string, string> => {
  const at: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) if (KEPT.has(k) && typeof v === "string" && v && v.length <= (k === "class" ? 600 : ATTR_CHARS)) at[k] = v;
  return at;
};
const isBlock = (tag: string): boolean => !isInline(tag) && tag !== "td" && tag !== "th" && tag !== "img";

/** A page fetched as text. */
export function treeOfHtml(html: string): PageTree {
  const b = builder();
  const walk = (node: XmlNode, up: TreeEl | null, depth: number) => {
    for (const kid of node.kids) {
      if (typeof kid === "string") { b.text(kid); continue; }
      if (LEFT_OUT.has(kid.name) || kid.name === "iframe" || hiddenBy(kid.attrs) || typedIn(kid.attrs)) continue;
      if (kid.name === "br" || kid.name === "hr") { b.gap(); continue; }
      if (SEEN_THROUGH.has(kid.name)) { walk(kid, up, depth); continue; }
      if (b.full() || depth > DEPTH) { b.out.cut = true; return; }
      const block = isBlock(kid.name);
      if (block) b.gap(); else if (!isInline(kid.name)) b.text(" ");
      const el = b.open(kid.name, up, keep(kid.attrs), null);
      walk(kid, el, depth + 1);
      b.close(el);
      if (block) b.gap(); else if (!isInline(kid.name)) b.text(" ");
    }
  };
  walk(parseXml(withoutSilent(html), { html: true, nodes: 60_000 }), null, 0);
  return b.out;
}

/**
 * The page as `treeOfAnswer` takes it. An expression that only reads. `at`, an expression that gives the element the person pointed
 * at, marks it in the answer. Each element is `[tag, attributes, ...what is in it]`; the first letter of a tag says where it stands:
 * "+" begins what is inside a component, "=" what is inside a frame of the same site, "*" is the element pointed at.
 */
export const outlineScript = (at = "null"): string => `(function(at){
  try {
    var KEPT = ${JSON.stringify([...KEPT])}, OUT = ${JSON.stringify(Object.fromEntries([...LEFT_OUT].map((t) => [t, 1])))};
    var left = ${OUTLINE_ELS}, bytes = ${ANSWER_BYTES}, cut = false, found = false;
    var spend = function(s){ bytes -= (/[^\\x20-\\x7e]/.test(s) ? 3 : /["\\\\]/.test(s) ? 2 : 1) * s.length + 4; return s; };
    var frameOf = function(n){ try { return n.contentDocument && n.contentDocument.body; } catch (e) { return null; } };
    var into = function(list, from, d){ for (var c = from.firstChild; c; c = c.nextSibling) node(list, c, d, ""); };
    var node = function(list, n, d, mark){
      if (n.nodeType === 3) {
        var t = String(n.nodeValue || "").replace(/\\s+/g, " ");
        if (!t || (t === " " && typeof list[list.length - 1] === "string")) return;
        if (bytes <= 0) { cut = true; return; }
        list.push(spend(t.slice(0, 20000))); return;
      }
      if (n.nodeType !== 1) return;
      var tag = n.localName, frame = tag === "iframe" || tag === "frame";
      if (OUT[tag] || (frame && !frameOf(n))) return;
      if (n.hasAttribute("contenteditable") && n.getAttribute("contenteditable") !== "false") return;
      if (n.getAttribute("role") === "textbox") return;
      // What the page does not show now is not there now: a tab that is closed, a menu.
      if (n.checkVisibility && tag !== "slot" && !n.checkVisibility() && getComputedStyle(n).display !== "contents") return;
      if (left-- <= 0 || bytes <= 0 || d > ${DEPTH}) { cut = true; return; }
      var at2 = {}, any = 0;
      for (var i = 0; i < KEPT.length; i++) { var v = n.getAttribute(KEPT[i]); if (v) { at2[KEPT[i]] = spend(v.slice(0, 600)); any = 1; bytes -= 8; } }
      if (n === at) { mark += "*"; found = true; }
      bytes -= tag.length + 10;
      var me = [mark + tag, any ? at2 : 0];
      list.push(me);
      if (frame) { var body = frameOf(n); node(me, body, d + 1, "="); return; }
      if (tag === "slot" && n.assignedNodes) { var a = n.assignedNodes({ flatten: true }); if (a.length) { for (var s = 0; s < a.length; s++) node(me, a[s], d + 1, ""); return; } }
      if (n.shadowRoot) { var box = ["+shadow", 0]; me.push(box); into(box, n.shadowRoot, d + 1); } else into(me, n, d + 1);
    };
    var top = [];
    node(top, document.body, 0, "");
    return { v: 1, page: top[0] || null, cut: cut, found: found };
  } catch (e) { return null; }
})(${at})`;

/** What `outlineScript` answered, read as the untrusted input it is. Null when it is no page. */
export function treeOfAnswer(raw: unknown): PageTree | null {
  const r = raw as { v?: unknown; page?: unknown; cut?: unknown } | null;
  if (!r || typeof r !== "object" || r.v !== 1 || !Array.isArray(r.page)) return null;
  const b = builder();
  const walk = (n: unknown[], up: TreeEl | null, deep: TreeEl["deep"], depth: number): void => {
    const name = typeof n[0] === "string" ? /^([+=*]{0,3})([a-z][a-z0-9-]{0,40})$/.exec(n[0]) : null;
    if (!name) return;
    const marks = name[1] ?? "", tag = name[2] ?? "";
    if (b.full() || depth > DEPTH + 40) { b.out.cut = true; return; }
    const inner = (el: TreeEl | null, within: TreeEl["deep"]) => {
      for (const kid of n.slice(2)) if (typeof kid === "string") b.text(kid); else if (Array.isArray(kid)) walk(kid, el, within, depth + 1);
    };
    if (marks.includes("+")) { inner(up, "shadow"); return; } // the component itself is the element around it
    const through = SEEN_THROUGH.has(tag) || tag === "slot";
    if (through) { inner(up, deep); if (marks.includes("*")) b.out.picked = up?.i ?? null; return; }
    if (LEFT_OUT.has(tag)) return;
    if (tag === "br" || tag === "hr") { b.gap(); return; }
    const block = isBlock(tag);
    if (block) b.gap(); else if (!isInline(tag)) b.text(" ");
    const el = b.open(tag, up, n[1] && typeof n[1] === "object" ? keep(n[1] as Record<string, unknown>) : {}, marks.includes("=") ? "frame" : deep);
    if (marks.includes("*")) b.out.picked = el.i;
    inner(el, el.deep);
    b.close(el);
    if (block) b.gap(); else if (!isInline(tag)) b.text(" ");
  };
  walk(r.page, null, null, 0);
  if (!b.out.els.length) return null;
  if (r.cut === true) b.out.cut = true;
  return b.out;
}

/** The lines of an element as a person reads them: one for each block, and one for a whole row of a table. */
export function linesOf(tree: PageTree, el: TreeEl, max = 2000): string[] {
  const out: string[] = [];
  for (const line of tree.texts.slice(el.from, el.to).join("").split(BREAK)) {
    const l = line.replace(/\s+/g, " ").trim();
    if (l && out.length < max) out.push(l.slice(0, 1200));
  }
  return out;
}
/** Its words as one line, up to `max` characters. */
export function wordsOf(tree: PageTree, el: TreeEl, max = 4000): string {
  let out = "";
  for (let k = el.from; k < el.to && out.length < max * 2; k++) out += tree.texts[k] === BREAK ? " " : tree.texts[k];
  return out.replace(/\s+/g, " ").trim().slice(0, max);
}

/** The same page as if an element, and all that is in it, were not on it. */
export function withoutPart(tree: PageTree, gone: TreeEl): PageTree {
  const n = gone.last - gone.i + 1, move = (i: number): number => (i > gone.last ? i - n : i);
  const els = tree.els.filter((e) => e.i < gone.i || e.i > gone.last).map((e): TreeEl => {
    // What is around it loses its words as well; they stay in `texts`, which is only ever read by range.
    return { ...e, i: move(e.i), last: e.last >= gone.i ? (e.last > gone.last ? e.last - n : gone.i - 1) : e.last, up: e.up < 0 ? -1 : move(e.up), kids: e.kids.filter((k) => k !== gone.i).map(move) };
  });
  const texts = tree.texts.map((t, k) => (k >= gone.from && k < gone.to && t !== BREAK ? "" : t));
  return { els, texts, picked: null, cut: tree.cut };
}
