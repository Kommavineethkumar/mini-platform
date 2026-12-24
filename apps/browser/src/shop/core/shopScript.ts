// The page script behind a price in an open tab: the words the page shows, line by line, which amounts are struck through, the sizes it
// draws, and what the shop states in its own data. It only reads: nothing is pressed, chosen, sent or changed, and nothing a person
// typed is read (`COMMON`, the live cards' own rules). What it answers is checked again by `shopPage` below.
import { PATH_FN, validSelector } from "../../core/elementPath";
import { COMMON } from "../../core/siteCardScript";
import type { ShopPage } from "./read";

/** The longest one look may take, and the limits of its answer. */
export const LOOK_MS = 600;
export const LOOK = { lines: 3000, line: 1200, chars: 300_000, struck: 60, sizes: 60, blocks: 20, data: 400_000, things: 60, path: 600, places: 80 } as const;

/** An expression, as `evalIn` takes them. */
export function shopScript(): string {
  return String.raw`(function(){
  try {${COMMON}
  ${PATH_FN}
  var L = ${JSON.stringify(LOOK)}, T0 = Date.now(), late = function(){ return Date.now() - T0 > ${LOOK_MS}; };
  var attr = function(el, n){ return cut(el.getAttribute(n), 300); };
  var meta = function(names){ for (var i = 0; i < names.length; i++) { var m = document.querySelector('meta[property="' + names[i] + '"],meta[name="' + names[i] + '"]'); if (m && m.getAttribute("content")) return attr(m, "content"); } return ""; };
  var out = { v: 1, url: String(location.href), lang: cut(document.documentElement.lang, 20), title: cut(document.title, 400), heading: "", lines: [], struck: [], sizes: [], data: [], things: [], places: [],
    meta: { price: meta(["product:price:amount", "og:price:amount"]), currency: meta(["product:price:currency", "og:price:currency"]), stock: meta(["product:availability", "og:availability"]) } };
  var h1 = document.querySelector("main h1") || document.querySelector("h1");
  if (h1) out.heading = textOf(h1, 300);

  var css = function(el){ try { return getComputedStyle(el); } catch (e) { return {}; } };
  var fold = function(v){ return String(v).replace(/\s+/g, " ").trim(); };
  var AWAY = "nav,footer,dialog,[role=navigation],[role=contentinfo],[role=dialog],[aria-hidden=true]";
  var MONEY = /\d/, buf = "", left = L.chars, boxOfLine = null;
  var end = function(){
    var t = fold(buf); buf = "";
    if (t && out.lines.length < L.lines) {
      t = cut(t, L.line); left -= t.length;
      if (boxOfLine && t.length <= 200 && MONEY.test(t) && out.places.length < L.places) { var p = path(boxOfLine); if (p.length <= L.path) out.places.push({ i: out.lines.length, p: p }); }
      out.lines.push(t);
    }
    boxOfLine = null;
  };
  var walk = function(el, struck){
    if (left <= 0 || late() || typed(el) || el.matches(HIDDEN) || el.matches(AWAY)) return;
    var s = css(el), d = s.display || "";
    if (d === "none" || s.visibility === "hidden") return;
    var block = el.localName === "button" || (d ? !/^(?:inline|contents|ruby)/.test(d) : /^(?:div|p|section|article|main|ul|ol|li|h[1-6]|table|tr|form|header|aside|dl|dt|dd|fieldset)$/.test(el.localName));
    // "$24" and its small "99": a cell and an inline box stay on the line, apart from what is before them.
    if (block) end(); else if (/^inline-|^table-cell/.test(d)) buf += " ";
    var line = struck || el.matches("del,s,strike") || /line-through/.test(s.textDecorationLine || s.textDecoration || "");
    if (line && !struck && out.struck.length < L.struck) { var t = textOf(el, 200); if (/\d/.test(t)) out.struck.push(t); }
    for (var k = el.firstChild, n = 0; k && n < 5000; k = k.nextSibling, n++) {
      if (k.nodeType === 3) { var v = k.nodeValue || ""; if (v.trim()) { if (!boxOfLine) boxOfLine = el; } buf += v; }
      else if (k.nodeType === 1) { if (k.localName === "br") end(); else walk(k, line); }
    }
    if (block) end(); else if (/^inline-|^table-cell/.test(d)) buf += " ";
  };
  walk(document.body, false); end();

  // Sizes: lists of choices, and buttons or radios that carry a short name.
  var off = function(el){ return el.disabled === true || el.getAttribute("aria-disabled") === "true" || /(?:^|[\s_-])(?:disabled|sold-?out|unavailable|out-?of-?stock|oos)(?:$|[\s_-])/i.test(cut(el.className && el.className.baseVal === undefined ? el.className : "", 300)); };
  var opts = document.querySelectorAll("select option");
  for (var o = 0; o < opts.length && o < 300 && out.sizes.length < L.sizes; o++) { var ot = fold(opts[o].textContent); if (ot && ot.length <= 60) out.sizes.push({ name: ot, off: off(opts[o]) }); }
  var btns = document.querySelectorAll("button,[role=radio],[role=option],input[type=radio]");
  for (var b = 0; b < btns.length && b < 600 && out.sizes.length < L.sizes; b++) {
    var x = btns[b], lab = x.localName === "input" ? (x.labels && x.labels[0]) : x, bt = lab ? fold(lab.textContent) : "";
    if (bt && bt.length <= 24 && !x.closest(AWAY)) out.sizes.push({ name: bt, off: off(x) || (lab !== x && off(lab)) });
  }

  // What the shop states: JSON-LD as written, and the same written into its elements.
  var tags = document.querySelectorAll('script[type="application/ld+json"]'), room = L.data;
  for (var j = 0; j < tags.length && out.data.length < L.blocks; j++) { var src = tags[j].textContent || ""; if (src.length && src.length <= room) { out.data.push(src); room -= src.length; } }
  var nodes = 0;
  var micro = function(scope, depth){
    var r = {}, type = attr(scope, "itemtype").split(/\s+/)[0]; if (type) r["@type"] = type;
    var els = scope.querySelectorAll("[itemprop]");
    for (var i = 0; i < els.length && i < 300 && ++nodes < 3000; i++) {
      var el = els[i], up = el.parentElement && el.parentElement.closest("[itemscope]"), v;
      if (up !== scope || typed(el)) continue;
      if (el.hasAttribute("itemscope")) { if (depth > 3) continue; v = micro(el, depth + 1); }
      else v = el.hasAttribute("content") ? attr(el, "content") : el.localName === "link" || el.localName === "a" ? attr(el, "href") : textOf(el, 200);
      if (v === "") continue;
      var names = attr(el, "itemprop").split(/\s+/);
      for (var n = 0; n < names.length && n < 3; n++) if (/^(?:name|offers|price|priceCurrency|lowPrice|highPrice|availability|sku|url|color|size|priceSpecification|priceType|itemCondition|hasVariant)$/.test(names[n])) r[names[n]] = names[n] in r ? [].concat(r[names[n]], v).slice(0, 60) : v;
    }
    return r;
  };
  var scopes = document.querySelectorAll('[itemscope][itemtype*="Product"]');
  for (var q = 0; q < scopes.length && q < 40 && out.things.length < L.things && !late(); q++) if (!scopes[q].hasAttribute("itemprop")) out.things.push(micro(scopes[q], 0));
  return out;
  } catch (e) { return null; }
})()`;
}

const line = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max).replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim() : "");
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

/** A page as an open tab shows it. `places` says where a line stands, for lighting it; only while this document is open. */
export interface OpenShopPage extends ShopPage { places: ReadonlyMap<number, string> }
/** The script's answer, as untrusted input. `url` is the tab's own address: the page has no say in it. Null when it is not an answer. */
export function shopPage(raw: unknown, url: string): OpenShopPage | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || r.v !== 1 || !Array.isArray(r.lines)) return null;
  const meta = (r.meta && typeof r.meta === "object" ? r.meta : {}) as Record<string, unknown>, places = new Map<number, string>();
  for (const p of arr(r.places, LOOK.places) as { i?: unknown; p?: unknown }[]) if (Number.isInteger(p?.i) && validSelector(p.p) && (p.p as string).length <= LOOK.path) places.set(p.i as number, p.p as string);
  return {
    url, title: line(r.title, 400), heading: line(r.heading, 300), lang: line(r.lang, 20), places,
    // Kept in step with the places: an empty line stays a line.
    lines: r.lines.slice(0, LOOK.lines).map((l) => line(l, LOOK.line)), struck: arr(r.struck, LOOK.struck).map((s) => line(s, 200)).filter(Boolean),
    sizes: (arr(r.sizes, LOOK.sizes) as { name?: unknown; off?: unknown }[]).map((s) => ({ name: line(s?.name, 60), off: s?.off === true })).filter((s) => s.name),
    data: [...arr(r.data, LOOK.blocks).filter((d) => typeof d === "string" && d.length <= LOOK.data), ...arr(r.things, LOOK.things).filter((t) => !!t && typeof t === "object")],
    meta: { price: line(meta.price, 40), currency: line(meta.currency, 8).toUpperCase(), stock: line(meta.stock, 60) },
  };
}
