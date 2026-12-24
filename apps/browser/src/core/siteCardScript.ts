// The page scripts of live cards (Labs, `labs.sitecards`; core/siteCards.ts). They only read: nothing on the page is changed,
// pressed, sent or listened to. A card brings no code of its own. Its places go in as JSON, already checked (`cardOf`), and what
// comes back is checked again (`parseRead`), because a page can replace anything used here.
//
// What someone types is never read: a form field or an editor is skipped, also inside a part that holds one, and only its being
// there says a password box is on the page.
import { PATH_FN } from "../elementView";
import { MARK_ATTRS, MAX_ROWS, type CardPart } from "./siteCards";

/** Shared by the scripts here and core/siteCopyScript.ts: finding text the page draws, without anything typed. */
export const COMMON = `
  var TYPED = "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]";
  var HIDDEN = "script,style,noscript,template,iframe,object,embed";
  var cut = function(v, n){ return String(v == null ? "" : v).slice(0, n); };
  var typed = function(el){ return !!(el.closest && el.closest(TYPED)); };
  var textOf = function(el, n){
    if (typed(el) || el.matches(HIDDEN)) return "";
    if (!el.querySelector(TYPED) && typeof el.innerText === "string") return cut(el.innerText, n).replace(/\\s+/g, " ").trim();
    var c = el.cloneNode(true), out = c.querySelectorAll(TYPED + "," + HIDDEN);
    for (var i = 0; i < out.length; i++) if (out[i].parentNode) out[i].parentNode.removeChild(out[i]);
    return cut(c.textContent, n * 4).replace(/\\s+/g, " ").trim().slice(0, n);
  };
  var rowsOf = function(el){
    var tag = el.localName, kids = [];
    if (tag === "table") kids = el.querySelectorAll("tbody tr");
    else if (tag === "ul" || tag === "ol" || tag === "tbody" || el.getAttribute("role") === "list") kids = el.children;
    else {
      // A list drawn with plain boxes: three or more neighbours of one kind and nothing else.
      var all = el.children, same = all.length >= 3;
      for (var i = 1; same && i < all.length && i < 50; i++) if (all[i].localName !== all[0].localName || all[i].className !== all[0].className) same = false;
      if (same && all[0].localName !== "span") kids = all;
    }
    var out = [];
    for (var k = 0; k < kids.length && k < 60 && out.length < ${MAX_ROWS}; k++) { var t = textOf(kids[k], 200); if (t) out.push(t); }
    return out;
  };
  var withMark = function(m){
    var out = [], all = document.querySelectorAll(m.tag + "[" + m.attr + "]");
    for (var i = 0; i < all.length && out.length < 2; i++) if (all[i].getAttribute(m.attr) === m.value) out.push(all[i]);
    return out;
  };`;

/** `find(f)`: the part at a card's place, or null when it is gone. Needs `COMMON`. */
export const FIND = `var find = function(f){
    var at = null;
    try { at = document.querySelector(f.path); } catch (e) {}
    if (!f.mark) return at;
    // The site's own mark decides: a place that lost it holds something else now.
    if (at && at.localName === f.mark.tag && at.getAttribute(f.mark.attr) === f.mark.value) return at;
    var marked = withMark(f.mark);
    return marked.length === 1 ? marked[0] : null;
  };`;

/**
 * Read a page for its card: the places in `parts`, and with none, the facts ready-made cards go by. An expression, as `evalIn`
 * takes them. `parts` must have passed `cardOf`; they go in as JSON.
 */
export function readCardScript(parts: readonly Pick<CardPart, "find">[]): string {
  return `(function(parts){
  try {${COMMON}
  ${FIND}
  var shown = function(el){ var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  var out = { title: cut(document.title, 400), signIn: false, parts: [] };
  var pw = document.querySelectorAll("input[type=password]");
  for (var i = 0; i < pw.length && i < 10; i++) if (shown(pw[i])) out.signIn = true;
  for (var p = 0; p < parts.length; p++) {
    var el = find(parts[p].find);
    out.parts.push(el && !typed(el) ? { found: true, text: textOf(el, 400), rows: rowsOf(el) } : { found: false });
  }
  if (parts.length) return out;

  var meta = function(names){ for (var i = 0; i < names.length; i++) { var m = document.querySelector('meta[property="' + names[i] + '"],meta[name="' + names[i] + '"]'); if (m && m.content) return cut(m.content, 400); } return ""; };
  // The video in front: the largest one with a length.
  var vids = document.querySelectorAll("video"), best = null, size = 0;
  for (var v = 0; v < vids.length && v < 20; v++) {
    var r = vids[v].getBoundingClientRect(), area = r.width * r.height, d = vids[v].duration;
    if (typeof d === "number" && isFinite(d) && d >= 30 && vids[v].currentTime > 0 && area >= size && area > 40000) { best = vids[v]; size = area; }
  }
  if (best) out.video = { title: cut(document.title, 400), at: best.currentTime, of: best.duration, paused: best.paused === true };

  // What the site says about the page for search engines (schema.org).
  var things = [], tags = document.querySelectorAll('script[type="application/ld+json"]');
  var add = function(x, depth){
    if (!x || typeof x !== "object" || depth > 4 || things.length > 200) return;
    if (Array.isArray(x)) { for (var i = 0; i < x.length && i < 50; i++) add(x[i], depth + 1); return; }
    things.push(x); if (x["@graph"]) add(x["@graph"], depth + 1); if (x.mainEntity) add(x.mainEntity, depth + 1); if (x.hasVariant) add(x.hasVariant, depth + 1);
  };
  for (var j = 0; j < tags.length && j < 20; j++) { var src = tags[j].textContent || ""; if (src.length < 300000) try { add(JSON.parse(src), 0); } catch (e) {} }
  var isA = function(x, re){ var t = x["@type"]; t = Array.isArray(t) ? t : [t]; for (var i = 0; i < t.length; i++) if (re.test(String(t[i]))) return true; return false; };
  var first = function(re, ok){ for (var i = 0; i < things.length; i++) if (isA(things[i], re) && (!ok || ok(things[i]))) return things[i]; return null; };
  var offerOf = function(x){ var o = x.offers; if (Array.isArray(o)) o = o[0]; if (!o || typeof o !== "object") return null; var s = Array.isArray(o.priceSpecification) ? o.priceSpecification[0] : o.priceSpecification; return { price: o.price != null ? o.price : o.lowPrice != null ? o.lowPrice : s && s.price, currency: o.priceCurrency || (s && s.priceCurrency), stock: String(o.availability || "") }; };
  var prod = first(/^(?:Product|ProductGroup|IndividualProduct)$/, function(x){ var o = offerOf(x); return !!o && o.price != null; });
  var stock = function(s){ return /OutOfStock|SoldOut|Discontinued|oos/i.test(s) ? "out" : /InStock|LimitedAvailability|OnlineOnly/i.test(s) ? "in" : ""; };
  if (prod) { var o = offerOf(prod); out.product = { name: cut(prod.name, 400), price: cut(o.price, 40), currency: cut(o.currency, 3), stock: stock(o.stock) }; }
  else { var mp = meta(["product:price:amount", "og:price:amount"]); if (mp) out.product = { name: meta(["og:title"]), price: mp, currency: meta(["product:price:currency", "og:price:currency"]).slice(0, 3), stock: stock(meta(["product:availability", "og:availability"])) }; }

  var art = first(/^(?:\\w*Article|BlogPosting)$/);
  if (!out.product && (art || meta(["og:type"]) === "article")) {
    var main = document.querySelector("article") || document.querySelector("main"), root = document.scrollingElement || document.documentElement;
    var words = main ? Math.round((main.textContent || "").length / 6) : 0, room = root.scrollHeight - window.innerHeight;
    if (words >= 200) out.article = { title: meta(["og:title"]) || cut(document.title, 400), site: meta(["og:site_name"]), read: room > 200 ? Math.min(1, Math.max(0, root.scrollTop / room)) : 1, words: words };
  }

  if (location.hostname === "github.com" && /^\\/[^/]+\\/[^/]+\\/pull\\/\\d+/.test(location.pathname)) {
    var pull = { state: "", approved: 0, changes: 0, waiting: 0, checks: "" }, area2 = document.querySelector("main") || document.body;
    var small = area2.querySelectorAll("span,div"), STATE = /^(open|merged|closed|draft)$/i;
    for (var s2 = 0; s2 < small.length && s2 < 4000 && !pull.state; s2++) { if (small[s2].children.length > 2) continue; var w = (small[s2].textContent || "").trim(); if (w.length < 10 && STATE.test(w)) pull.state = w.toLowerCase(); }
    // Each reviewer's own line in the side list, said for screen readers.
    var said = document.querySelectorAll('form [aria-label$="approved these changes"],form [aria-label$="requested changes"],form [aria-label^="Awaiting requested review"]');
    for (var q = 0; q < said.length && q < 99; q++) { var a = said[q].getAttribute("aria-label"); if (/approved these changes$/.test(a)) pull.approved++; else if (/requested changes$/.test(a)) pull.changes++; else pull.waiting++; }
    var heads = area2.querySelectorAll("h2,h3,h4");
    for (var h = 0; h < heads.length && h < 400; h++) { var t = (heads[h].textContent || "").trim();
      if (/^All checks have passed/.test(t)) pull.checks = "ok"; else if (/^(?:Some checks were not successful|All checks have failed)/.test(t)) pull.checks = "failed"; else if (/^Some checks haven.t completed yet/.test(t)) pull.checks = "running"; }
    out.pull = pull;
  }
  return out;
  } catch (e) { return null; }
})(${JSON.stringify(parts.map((p) => ({ find: p.find }))).replace(/</g, "\\u003c")})`;
}

/**
 * What a part the person just picked is: its text, its rows when it is a list, a name for it from the words around it, and the
 * mark the site put on it when only this part has it. `selector` must have passed `validSelector`.
 */
export function pickedPartScript(selector: string): string {
  return `(function(sel){
  try {${COMMON}
  var el = document.querySelector(sel);
  if (!el || el.nodeType !== 1) return null;
  if (typed(el)) return { typed: true };
  var short = function(n){ if (!n || typed(n)) return ""; var t = textOf(n, 60).replace(/[:：]$/, ""); return t.length <= 40 ? t : ""; };
  var label = "", tag = el.localName, prev = el.previousElementSibling;
  if (tag === "dd") { var dt = prev; while (dt && dt.localName !== "dt") dt = dt.previousElementSibling; label = short(dt); }
  else if (tag === "td") {
    var row = el.parentElement, th = row && row.querySelector("th"), table = el.closest("table"), head = table && table.querySelector("thead tr");
    label = short(th) || short(head && head.children[el.cellIndex]);
  }
  if (!label && el.getAttribute("aria-labelledby")) label = short(document.getElementById(el.getAttribute("aria-labelledby").split(" ")[0]));
  if (!label && prev && /^(label|span|div|p|b|strong|small|h[1-6])$/.test(prev.localName)) label = short(prev);
  if (!label && el.parentElement) label = short(el.parentElement.querySelector(":scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > h5,:scope > label"));
  var text = textOf(el, 400), mark = null, ATTRS = ${JSON.stringify(MARK_ATTRS)};
  for (var i = 0; i < ATTRS.length && !mark; i++) {
    var v = el.getAttribute(ATTRS[i]);
    if (v && v.length <= 100 && withMark({ tag: tag, attr: ATTRS[i], value: v }).length === 1) mark = { tag: tag, attr: ATTRS[i], value: v };
  }
  return { text: text, rows: rowsOf(el), label: label === text ? "" : label, mark: mark, pictured: el.matches("img,canvas,video,svg") || !!el.querySelector("img,canvas,video,svg") };
  } catch (e) { return null; }
})(${JSON.stringify(selector).replace(/</g, "\\u003c")})`;
}

/**
 * Where the page shows each of these words, for a card the agent suggests: one selector per entry, or null when the words are not
 * there or are there more than once with nothing beside them that is like the label. `text` is matched whole, spaces aside.
 * With `to`, the last words of a larger part, the answer is the smallest part of the page that holds both.
 */
export function findWordsScript(words: readonly { label: string; text: string; to?: string }[]): string {
  return `(function(words){
  try {${COMMON}
  ${PATH_FN}
  var tidy = function(v){ return String(v == null ? "" : v).replace(/\\s+/g, " ").trim(); };
  var asked = words; words = [];
  for (var w = 0; w < asked.length; w++) { words.push(asked[w]); if (asked[w].to) words.push({ label: "", text: asked[w].to, end: true }); }
  var hits = words.map(function(){ return []; });
  var walk = document.createTreeWalker(document.body, 4), n, seen = 0;
  while ((n = walk.nextNode()) && seen++ < 50000) {
    var own = tidy(n.nodeValue);
    if (!own) continue;
    for (var i = 0; i < words.length; i++) {
      if (hits[i].length > 20 || words[i].text.indexOf(own) !== 0) continue;
      var el = n.parentElement;
      while (el && el !== document.body && tidy(el.textContent).length < words[i].text.length) el = el.parentElement;
      if (!el || el === document.body || typed(el) || el.closest(HIDDEN) || tidy(el.textContent) !== words[i].text || hits[i].indexOf(el) >= 0) continue;
      hits[i].push(el);
    }
  }
  var one = function(found, i){
    if (found.length === 1) return found[0];
    var label = words[i].label.toLowerCase();
    if (!found.length || !label) return null;
    // What stands right before the words settles it first, then what is around them.
    var says = function(n, max){ var t = tidy((n || {}).textContent).toLowerCase(); return t.length < max && t.indexOf(label) >= 0; };
    var near = found.filter(function(el){ return says(el.previousElementSibling, 80); });
    if (!near.length) near = found.filter(function(el){ return says(el.parentElement, 200); });
    return near.length === 1 ? near[0] : null;
  };
  var out = [];
  for (var q = 0; q < words.length; q++) {
    var start = one(hits[q], q);
    if (!words[q + 1] || !words[q + 1].end) { out.push(start && path(start)); continue; }
    // The smallest part that holds the first words and the nearest last words after them; never the whole page.
    var ends = hits[++q], best = null;
    for (var z = 0; start && z < ends.length; z++) {
      if (!(start.compareDocumentPosition(ends[z]) & 4)) continue;
      var up = start; while (up && !up.contains(ends[z])) up = up.parentElement;
      if (up && up !== document.body && up !== document.documentElement && (!best || best.contains(up))) best = up;
    }
    out.push(best && path(best));
  }
  return out;
  } catch (e) { return null; }
})(${JSON.stringify(words.map((w) => ({ label: w.label, text: w.text, ...(w.to ? { to: w.to } : {}) }))).replace(/</g, "\\u003c")})`;
}
