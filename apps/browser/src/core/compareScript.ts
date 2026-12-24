// The page scripts of "Compare pages" (Labs, `labsComparePages`; docs/design/compare-pages.md). The first reads what a page says
// about the thing it shows: its own data for search engines (schema.org as JSON-LD and microdata, Open Graph) and the tables and
// lists it shows people. The second brings one value into view and lights it. They only read: nothing on the page is changed,
// pressed, sent or listened to, and nothing a person types is read (`COMMON`, the live cards' own rules).
//
// The page is not trusted. Every loop and every string has a limit, the whole look stops after `LOOK_MS`, and what comes back is
// checked again (`readPage` in core/compareFacts.ts) and only ever drawn as text.
import { PATH_FN } from "../elementView";
import { LIGHT_FN } from "./place";
import { COMMON, FIND } from "./siteCardScript";
import type { CardPart } from "./siteCards";

/** The longest one look at a page may take before it answers with what it has. */
export const LOOK_MS = 600;
/** Limits of one answer; the Browser holds the answer to the same ones. */
export const LOOK = { things: 20, nodes: 2500, depth: 7, text: 300, pairs: 120, label: 60, value: 300, prices: 30, path: 600 } as const;

/** Money as a page writes it: a sign or a code beside a number, and no more than a short "per month" after it. */
const MONEY = String.raw`/^(?:(?:from|only|now|ab|nur|jetzt)\s+)?(?:(?:[A-Z]{2,3}\s?)?[$€£¥₹₩₺₽₪฿₫₴₦]|[A-Z]{3}|kr\.?|zł|Kč|Ft|lei|R\$)\s?\d[\d.,'’\s]*(?:[.,][-–—]+)?(?:\s?(?:(?:\/|per|a|an|pro)\s?[a-z]{2,8}|pcm|p\.?m\.?))?$|^(?:(?:from|only|now|ab|nur|jetzt)\s+)?\d[\d.,'’\s]*(?:[.,][-–—]+)?\s?(?:[$€£¥₹₩₺₽₪฿₫₴₦]|[A-Z]{3}|kr\.?|zł|Kč|Ft|lei)(?:\s?(?:(?:\/|per|a|an|pro)\s?[a-z]{2,8}|pcm|p\.?m\.?))?$/`;

/** Read what a page says about itself. An expression, as `evalIn` takes them. */
export function comparePageScript(): string {
  return String.raw`(function(){
  try {${COMMON}
  ${PATH_FN}
  var L = ${JSON.stringify(LOOK)}, T0 = Date.now(), late = function(){ return Date.now() - T0 > ${LOOK_MS}; };
  var fold = function(v){ return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); };
  var AWAY = "nav,footer,dialog,[role=navigation],[role=contentinfo],[role=dialog]";
  var away = function(el){ return !!(el.closest && el.closest(AWAY)); };
  var shown = function(el){ if (typeof el.checkVisibility === "function") return el.checkVisibility(); var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  var at = function(el){ var p = path(el); return p.length <= L.path ? p : ""; };
  var attr = function(el, n){ return cut(el.getAttribute(n), L.text); };
  var meta = function(names){ for (var i = 0; i < names.length; i++) { var m = document.querySelector('meta[property="' + names[i] + '"],meta[name="' + names[i] + '"]'); if (m && m.getAttribute("content")) return attr(m, "content"); } return ""; };
  var out = { v: 1, lang: cut(document.documentElement.lang, 20), title: cut(document.title, L.text), head: { t: "", p: "" }, signIn: false, bad: 0, meta: {}, things: [], pairs: [], prices: [], said: {} };
  var h1 = document.querySelector("main h1") || document.querySelector("h1");
  if (h1) out.head = { t: textOf(h1, L.text), p: at(h1) };
  var pw = document.querySelectorAll("input[type=password]");
  for (var i0 = 0; i0 < pw.length && i0 < 10; i0++) if (shown(pw[i0])) out.signIn = true;
  out.meta = { title: meta(["og:title"]), site: meta(["og:site_name", "application-name"]), type: meta(["og:type"]), price: meta(["product:price:amount", "og:price:amount"]), currency: meta(["product:price:currency", "og:price:currency"]), stock: meta(["product:availability", "og:availability"]), brand: meta(["product:brand", "og:brand"]), condition: meta(["product:condition"]) };

  // 1. What the page says for search engines, copied small: known kinds only, and no long texts.
  var KIND = /^(?:https?:\/\/schema\.org\/)?(?:\w*Product\w*|Vehicle|Car|Motorcycle|Offer|AggregateOffer|Hotel|Motel|Resort|Hostel|BedAndBreakfast|LodgingBusiness|VacationRental|Restaurant|FoodEstablishment|CafeOrCoffeeShop|RealEstateListing|Apartment|House|SingleFamilyResidence|Residence|Accommodation|Room|JobPosting|Recipe|\w*Event|Festival|Book|Audiobook|SoftwareApplication|MobileApplication|WebApplication|VideoGame|Course|Movie|TVSeries)$/;
  var LONG = /^(?:description|articleBody|reviewBody|review|reviews|comment|image|images|logo|video|photo|recipeInstructions|text|abstract|sameAs|breadcrumb|potentialAction|isRelatedTo|isSimilarTo|subjectOf)$/;
  var isKind = function(x){ var t = x["@type"]; t = Array.isArray(t) ? t.slice(0, 5) : [t]; for (var i = 0; i < t.length; i++) if (typeof t[i] === "string" && t[i].length < 80 && KIND.test(t[i])) return true; return false; };
  var nodes = 0;
  var small = function(x, depth){
    if (typeof x === "string") return cut(x, L.text);
    if (typeof x === "number") return isFinite(x) ? x : undefined;
    if (typeof x === "boolean") return x;
    if (!x || typeof x !== "object" || depth > L.depth || ++nodes > L.nodes) return undefined;
    var o, i;
    if (Array.isArray(x)) { o = []; for (i = 0; i < x.length && i < 40; i++) { var v = small(x[i], depth + 1); if (v !== undefined) o.push(v); } return o; }
    o = {}; var ks = Object.keys(x);
    for (i = 0; i < ks.length && i < 80; i++) { if (LONG.test(ks[i]) || !/^@?[A-Za-z]\w{0,40}$/.test(ks[i])) continue; var w = small(x[ks[i]], depth + 1); if (w !== undefined) o[ks[i]] = w; }
    return o;
  };
  var seen = 0;
  var add = function(x, depth){
    if (!x || typeof x !== "object" || depth > 5 || ++seen > 1000 || out.things.length >= L.things) return;
    if (Array.isArray(x)) { for (var i = 0; i < x.length && i < 100; i++) add(x[i], depth + 1); return; }
    if (isKind(x)) { var s = small(x, 0); if (s) out.things.push(s); return; }
    add(x["@graph"], depth + 1); add(x.mainEntity, depth + 1); add(x.about, depth + 1);
  };
  var tags = document.querySelectorAll('script[type="application/ld+json"]');
  for (var j = 0; j < tags.length && j < 20 && !late(); j++) {
    var src = tags[j].textContent || "";
    if (src.length > 400000) { out.bad++; continue; }
    try { add(JSON.parse(src), 0); }
    catch (e) {
      // The usual slips: a comment wrapped around it, and line breaks inside a text.
      try { add(JSON.parse(src.replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|\/\*.{0,40}?\*\/)/, "").replace(/(?:-->|\/\/\s*\]\]>)\s*$/, "").replace(/[\u0000-\u001f]+/g, " ")), 0); } catch (e2) { out.bad++; }
    }
  }
  // The same, written into the page's own elements (microdata): these have a place of their own on the page.
  var micro = function(scope, depth){
    var o = {}, places = {}, type = attr(scope, "itemtype").split(/\s+/)[0].replace(/^https?:\/\/schema\.org\//, "");
    if (type) o["@type"] = type;
    var els = scope.querySelectorAll("[itemprop]");
    for (var i = 0; i < els.length && i < 200; i++) {
      var el = els[i], up = el.parentElement && el.parentElement.closest("[itemscope]");
      if (up !== scope) continue;
      var names = attr(el, "itemprop").split(/\s+/), v, visible = false;
      if (el.hasAttribute("itemscope")) { if (depth > 3) continue; v = micro(el, depth + 1); }
      else if (el.localName === "meta") v = attr(el, "content");
      else if (el.localName === "link" || el.localName === "a") v = attr(el, "href");
      else if (el.localName === "time" && el.hasAttribute("datetime")) v = attr(el, "datetime");
      else { v = textOf(el, L.text); visible = !!v && shown(el); if (el.hasAttribute("content")) v = attr(el, "content"); }
      if (v === "" || v == null || ++nodes > L.nodes) continue;
      for (var n = 0; n < names.length && n < 3; n++) {
        if (!/^[A-Za-z]\w{0,40}$/.test(names[n]) || LONG.test(names[n])) continue;
        o[names[n]] = names[n] in o ? [].concat(o[names[n]], v).slice(0, 40) : v;
        if (visible && !places[names[n]]) { var pl = at(el); if (pl) places[names[n]] = { p: pl, t: textOf(el, 120) }; }
      }
    }
    o["@at"] = places;
    return o;
  };
  var scopes = document.querySelectorAll("[itemscope]");
  for (var s0 = 0; s0 < scopes.length && s0 < 60 && out.things.length < L.things && !late(); s0++) {
    if (scopes[s0].hasAttribute("itemprop") || !isKind({ "@type": attr(scopes[s0], "itemtype").split(/\s+/)[0] })) continue;
    out.things.push(micro(scopes[s0], 0));
  }

  // 2. What the page shows: rows with a name and a value.
  var last = null;
  var pair = function(lab, val, group){
    if (out.pairs.length >= L.pairs || !lab || !val || typed(val) || typed(lab)) return;
    var l = typeof lab === "string" ? lab : textOf(lab, 200), v = textOf(val, L.value);
    if (typeof lab !== "string" && last && last.lab === lab) { if (v && last.row.v.length + v.length < L.value) last.row.v += ", " + v; return; }
    l = fold(l).replace(/\s*[:：]$/, "");
    if (!l || !v || l.length > L.label || !/[^\d\W_]|[^\x00-\x7f]/.test(l) || l === v) return;
    var row = { l: l, v: v, p: at(val) };
    if (group) row.g = fold(group).slice(0, L.label);
    if (!shown(val)) row.h = 1;
    out.pairs.push(row); last = { lab: lab, row: row };
  };
  var many = function(sel, max){ return Array.prototype.slice.call(document.querySelectorAll(sel), 0, max); };

  many("table", 60).forEach(function(table){
    if (late() || away(table) || table.querySelector("table") || table.getAttribute("role") === "presentation") return;
    var trs = [], all = table.querySelectorAll("tr"), carry = [], rows = [], wide = 0, sect = "";
    for (var i = 0; i < all.length && i < 200; i++) trs.push(all[i]);
    trs.forEach(function(tr, r){
      var line = [], col = 0, cells = tr.children;
      var held = function(){ while (carry[col] && carry[col].n > 0) { carry[col].n--; line[col] = carry[col].el; col++; } };
      for (var c = 0; c < cells.length && c < 20; c++) {
        var cell = cells[c]; if (!/^t[dh]$/.test(cell.localName)) continue;
        held();
        var cs = Math.min(20, Math.max(1, parseInt(cell.getAttribute("colspan"), 10) || 1)), rs = Math.min(200, Math.max(1, parseInt(cell.getAttribute("rowspan"), 10) || 1));
        for (var k = 0; k < cs; k++) { line[col] = cell; if (rs > 1) carry[col] = { el: cell, n: rs - 1 }; col++; }
      }
      held();
      var u = line.filter(function(x, i){ return x && line.indexOf(x) === i; });
      if (!u.length) return;
      var heads = u.every(function(x){ return x.localName === "th"; }), inHead = tr.parentElement && tr.parentElement.localName === "thead";
      if (u.length === 1) { sect = textOf(u[0], L.label); return; }
      if (heads && u.length > 1 && (r === 0 || inHead) || inHead) return;
      if (u.length === 2) rows.push([u[0], u[1], sect]);
      else if (u.length === 3 && (parseInt(u[0].getAttribute("rowspan"), 10) || 1) > 1) rows.push([u[1], u[2], textOf(u[0], L.label)]);
      else if (u.length === 4 && u[0].localName === "th" && u[2].localName === "th" && u[1].localName === "td") { rows.push([u[0], u[1], sect]); rows.push([u[2], u[3], sect]); }
      else wide++;
    });
    // A table of several columns is a chart of many things, not a list of facts about this one.
    if (wide > rows.length) return;
    rows.forEach(function(x){ pair(x[0], x[1], x[2]); });
  });

  many("dl", 60).forEach(function(dl){
    if (late() || away(dl)) return;
    var dt = null, kids = [], i, k;
    for (i = 0; i < dl.children.length && i < 200; i++) { var ch = dl.children[i]; if (ch.localName === "div") { for (k = 0; k < ch.children.length && k < 20; k++) kids.push(ch.children[k]); } else kids.push(ch); }
    kids.forEach(function(x){ if (x.localName === "dt") dt = x; else if (x.localName === "dd" && dt) pair(dt, x); });
  });

  // "Label: value", as a list item, or a line that starts with a bold label.
  many("li,p", 3000).forEach(function(el){
    if (late() || out.pairs.length >= L.pairs || away(el) || el.querySelector("li,p,table,dl")) return;
    var t = textOf(el, 260);
    if (t.length < 4 || t.length > 200) return;
    var lead = el.firstElementChild, lt = lead && /^(?:b|strong|span|em)$/.test(lead.localName) ? textOf(lead, L.label + 2) : "";
    var bold = lt && t.indexOf(lt) === 0 && /[:：]$/.test(lt), m = /^([^:：]{2,40})[:：]\s+(\S.*)$/.exec(t);
    if (!bold && (el.localName !== "li" || !m || /https?$/i.test(m[1]))) return;
    var l = bold ? lt : m[1], v = bold ? fold(t.slice(lt.length)) : m[2];
    if (!v || v.length > 160) return;
    var before = out.pairs.length; pair(l, el);
    if (out.pairs.length > before) out.pairs[before].v = v;
  });

  // Rows drawn with plain boxes: three or more neighbours of one kind, each with a name and a value and nothing to press.
  many("ul,ol,section,div", 6000).forEach(function(box){
    var kids = box.children, n = kids.length;
    if (n < 3 || n > 60 || late() || out.pairs.length >= L.pairs) return;
    var rows = [], names = {};
    for (var i = 0; i < n; i++) {
      var k = kids[i];
      if (k.localName !== kids[0].localName || k.children.length !== 2 || k.querySelector("a,button,img,input,select,h1,h2,h3,table,li")) return;
      var a = textOf(k.children[0], L.label + 1), b = textOf(k.children[1], 90);
      if (!a || !b || a.length > 40 || b.length > 80 || names["_" + a]) return;
      names["_" + a] = 1; rows.push([k.children[0], k.children[1]]);
    }
    if (away(box)) return;
    rows.forEach(function(r){ pair(r[0], r[1]); });
  });

  // 3. Prices as the page draws them, outside its menus: only where the site itself calls the element a price.
  var MONEY = ${MONEY}, HINT = /price|preis|prix|precio|prezzo|prijs|amount|salary|rent/i;
  // The part of the page under its own heading, up to the next one: what is priced there is the thing itself, not what is sold beside it.
  var heads = many("h1,h2", 200), next = h1 ? heads[heads.indexOf(h1) + 1] : null;
  var mine = function(el){ return !!h1 && !!(h1.compareDocumentPosition(el) & 4) && (!next || !!(el.compareDocumentPosition(next) & 4)); };
  many("[class],[id],[data-testid],[itemprop]", 12000).forEach(function(el){
    if (late() || out.prices.length >= L.prices) return;
    var cls = typeof el.className === "string" ? el.className : "";
    if (!HINT.test(cut(cls, 300) + " " + cut(el.id, 80) + " " + attr(el, "data-testid") + " " + attr(el, "itemprop"))) return;
    if (typed(el) || el.closest("del,s,strike") || el.querySelector("del,s,strike") || away(el) || (el.textContent || "").length > 80) return;
    var t = textOf(el, 60).replace(/(\d)\s+([.,]\d)/g, "$1$2").replace(/([.,])\s+(\d)/g, "$1$2");
    if (!MONEY.test(t) || !shown(el)) return;
    var css = {}; try { css = getComputedStyle(el); } catch (e) {}
    if (/line-through/.test(css.textDecorationLine || css.textDecoration || "")) return;
    var big = parseFloat(css.fontSize) || 0, prev = out.prices[out.prices.length - 1];
    // A box and the one inside it that say the same are one price: the inner one is its place.
    if (prev && prev.el.contains(el) && prev.t === t) { prev.el = el; prev.p = at(el); prev.s = Math.max(prev.s, big); return; }
    out.prices.push({ t: t, s: big, p: at(el), m: mine(el) ? 1 : 0, el: el });
  });
  for (var q = 0; q < out.prices.length; q++) delete out.prices[q].el;

  // 4. Where the page shows, word for word, what its data says.
  var want = {}, wanted = 0;
  var note = function(x, depth){
    if (x == null || depth > 6 || wanted > 300) return;
    if (typeof x === "object") { for (var k in x) if (k.charAt(0) !== "@") note(x[k], depth + 1); return; }
    var t = fold(x).toLowerCase();
    if (t.length < 2 || t.length > 80 || /^\d{1,2}$/.test(t) || /^https?:/.test(t) || want["_" + t]) return;
    want["_" + t] = { n: 0, p: "" }; wanted++;
  };
  out.things.forEach(function(x){ note(x, 0); });
  if (wanted) {
    var walk = document.createTreeWalker(document.body, 4), tn, count = 0;
    while ((tn = walk.nextNode()) && count++ < 20000 && !late()) {
      var e1 = tn.parentElement;
      if (!e1 || (tn.nodeValue || "").length > 200) continue;
      var w1 = want["_" + fold(e1.textContent).toLowerCase()];
      if (!w1 || w1.el === e1 || typed(e1) || e1.closest(HIDDEN) || away(e1) || !shown(e1)) continue;
      w1.n++; w1.el = e1; if (w1.n === 1) w1.p = at(e1);
    }
    for (var key in want) if (want[key].n === 1 && want[key].p) out.said[key.slice(1)] = want[key].p;
  }
  return out;
  } catch (e) { return null; }
})()`;
}

/** What bringing a value into view came to. "other": something else is at that place now. "closed": it is in a part the page keeps closed. */
export type ShowOutcome = "shown" | "gone" | "other" | "closed";

/** Bring the element at a place into view and light it, only while it still says `text`. The place must have passed the Browser's own check. */
export function showValueScript(find: CardPart["find"], text: string): string {
  return `(function(f, want){
  try {${COMMON}
  ${FIND}
  ${LIGHT_FN}
  var el = find(f);
  if (!el || typed(el)) return "gone";
  var plain = function(v){ return String(v).toLowerCase().replace(/\\s+/g, ""); };
  if (want && plain(textOf(el, 600)).indexOf(plain(want)) < 0) return "other";
  if (typeof el.checkVisibility === "function" ? !el.checkVisibility() : !el.getClientRects().length) return "closed";
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  light(el);
  return "shown";
  } catch (e) { return "gone"; }
})(${JSON.stringify(find).replace(/</g, "\\u003c")}, ${JSON.stringify(text).replace(/</g, "\\u003c")})`;
}
