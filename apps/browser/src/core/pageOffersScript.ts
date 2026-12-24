// The page script behind "Use what's on this page" (Labs, `labsPageOffers`; docs/design/page-offers.md). It only reads: nothing on
// the page is changed, pressed, sent or listened to, and nothing a person types is read (`COMMON`, the live cards' own rules).
// What it finds, best first:
//   1. what the page says about itself for search engines: schema.org as JSON-LD (also in an @graph or a list) and microdata;
//   2. what it plainly shows: the times beside its main heading, its mail and phone links, and what it marks as an address.
// Tables are read by the script "Get a table from this page" already has (core/pageTablesScript.ts).
//
// The page is not trusted. Every loop and string has a limit, the look stops after `ms`, and the answer is checked again, cut and
// only ever drawn as text (core/pageOffers.ts).
import { COMMON } from "./siteCardScript";

/** Limits of one answer. `chars` keeps it under the 1 MiB an engine sends back, also when every character takes three bytes. */
export const OFFER_LOOK = {
  ms: 1500, tags: 30, tag: 1_000_000, things: 120, nodes: 12_000, depth: 7, keys: 60, list: 100, text: 400, long: 4000, chars: 240_000,
  links: 60, addresses: 20, times: 6, shown: 400_000,
} as const;

/** What a page offers, as plain data. An expression, as `evalIn` takes them. */
export const pageOffersScript = (): string => String.raw`(function(){
  try {${COMMON}
  var L = ${JSON.stringify(OFFER_LOOK)}, until = Date.now() + L.ms, late = function(){ return Date.now() > until; };
  var left = L.chars, nodes = 0;
  var say = function(v, n){ var s = cut(v, Math.min(n, left)); left -= s.length; return s; };
  var attr = function(el, n){ return cut(el.getAttribute(n), L.text); };
  var many = function(sel, max, root){ return Array.prototype.slice.call((root || document).querySelectorAll(sel), 0, max); };
  var shown = function(el){
    if (typeof el.checkVisibility === "function") return el.checkVisibility({ visibilityProperty: true });
    var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
  };
  var MENUS = "nav,dialog,[role=navigation],[role=dialog]", FOOT = "footer,[role=contentinfo]";
  var meta = function(n){ var m = document.querySelector('meta[property="' + n + '"],meta[name="' + n + '"]'); return m ? attr(m, "content") : ""; };
  var h1 = document.querySelector("main h1") || document.querySelector("h1");
  if (h1 && !shown(h1)) h1 = null;
  var out = { v: 1, url: location.href, title: cut(document.title, L.text), site: meta("og:site_name"), h1: h1 ? textOf(h1, L.text) : "", things: [], times: [], links: [], addresses: [] };

  // What people see, to tell which of the hidden data the page shows as well.
  var fold = function(v){ return String(v == null ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); };
  var body = document.body, seenText = fold(cut(body ? (typeof body.innerText === "string" ? body.innerText : body.textContent) : "", L.shown));
  var isSeen = function(name){ name = fold(cut(name, L.text)); return name.length > 1 && seenText.indexOf(name) >= 0 ? 1 : 0; };

  // 1. What the page says about itself.
  var SKIP = /^(?:image|images|logo|photo|photos|video|review|reviews|comment|thumbnailUrl|sameAs|breadcrumb|potentialAction|isPartOf|publisher|author|nutrition|aggregateRating|interactionStatistic|member|members|employee|employees|alumni|subEvent|subEvents|superEvent|event|events|hasPart|offers|department|openingHoursSpecification)$/;
  var LONG = /^(?:description|recipeInstructions|text)$/;
  var IN = ["@graph", "mainEntity", "about", "itemListElement", "item", "subEvent", "subEvents", "event", "events", "hasPart", "department"];
  var KNOWN = /(?:Event|^Festival|^Recipe|^Person)$/;
  var typesOf = function(x){
    var t = x["@type"], o = [];
    t = Array.isArray(t) ? t.slice(0, 5) : [t];
    for (var i = 0; i < t.length; i++) if (typeof t[i] === "string" && t[i].length < 100) o.push(t[i].replace(/^(?:https?:\/\/schema\.org\/|schema:)/, ""));
    return o;
  };
  /** Whether a thing is one Mini knows: an event, a recipe, a person, or anything else that can be reached or gone to. */
  var known = function(x){
    var t = typesOf(x), i;
    if (!t.length || t.indexOf("PostalAddress") >= 0 || t.indexOf("ContactPoint") >= 0) return false;
    for (i = 0; i < t.length; i++) if (KNOWN.test(t[i])) return true;
    return !!(x.address || x.telephone || x.email || x.contactPoint);
  };
  var byId = {}, idOf = function(x){ var id = x["@id"]; return typeof id === "string" && id.length < 500 ? "#" + id : ""; };
  var small = function(x, depth, long){
    if (typeof x === "string") return say(x, long ? L.long : L.text);
    if (typeof x === "number") return isFinite(x) ? x : undefined;
    if (!x || typeof x !== "object" || depth > L.depth || ++nodes > L.nodes || left <= 0 || late()) return undefined;
    var o, i, v;
    if (Array.isArray(x)) { o = []; for (i = 0; i < x.length && i < L.list; i++) { v = small(x[i], depth + 1, long); if (v !== undefined) o.push(v); } return o; }
    var ks = Object.keys(x);
    // A thing that only names another one on the page ("location": {"@id": "#hall"}) stands for that one.
    if (ks.length === 1 && idOf(x) && byId[idOf(x)] && byId[idOf(x)] !== x) return small(byId[idOf(x)], depth + 1, long);
    o = {};
    for (i = 0; i < ks.length && i < L.keys; i++) {
      if (SKIP.test(ks[i]) || !/^@?[A-Za-z]\w{0,40}$/.test(ks[i])) continue;
      v = small(x[ks[i]], depth + 1, LONG.test(ks[i])); if (v !== undefined) o[ks[i]] = v;
    }
    return o;
  };
  var visited = 0;
  var add = function(x, depth, from){
    if (!x || typeof x !== "object" || depth > 7 || ++visited > 4000 || out.things.length >= L.things || late()) return;
    var i;
    if (Array.isArray(x)) { for (i = 0; i < x.length && i < 500; i++) add(x[i], depth + 1, from); return; }
    // The place of an event is not looked for here: it belongs to the event and is no thing of its own.
    if (known(x)) {
      var s = small(x, 0, false);
      if (s) { if (from === "mainEntity") s["@main"] = 1; s["@seen"] = isSeen(typeof x.name === "string" ? x.name : ""); out.things.push(s); }
    }
    for (i = 0; i < IN.length; i++) if (x[IN[i]]) add(x[IN[i]], depth + 1, IN[i]);
  };
  var parsed = [], tags = many('script[type="application/ld+json"]', L.tags);
  for (var j = 0; j < tags.length && !late(); j++) {
    var src = tags[j].textContent || "", got = null;
    if (src.length > L.tag) continue;
    try { got = JSON.parse(src); }
    catch (e) {
      // The usual slips: a comment wrapped around it, line breaks inside a text, and a comma after the last item.
      try { got = JSON.parse(src.replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|\/\*.{0,40}?\*\/)/, "").replace(/(?:-->|\/\/\s*\]\]>)\s*$/, "").replace(/[\u0000-\u001f]+/g, " ").replace(/,\s*([}\]])/g, "$1")); } catch (e2) {}
    }
    if (got) parsed.push(got);
  }
  parsed.forEach(function(p){
    var list = Array.isArray(p) ? p : p && Array.isArray(p["@graph"]) ? p["@graph"] : [p];
    for (var i = 0; i < list.length && i < 1000; i++) if (list[i] && typeof list[i] === "object" && idOf(list[i])) byId[idOf(list[i])] = list[i];
  });
  parsed.forEach(function(p){ add(p, 0, ""); });

  // The same, written into the page's own elements (microdata).
  var micro = function(scope, depth){
    var o = {}, type = attr(scope, "itemtype").split(/\s+/)[0], els = scope.querySelectorAll("[itemprop]");
    if (type) o["@type"] = type;
    for (var i = 0; i < els.length && i < 400 && !late(); i++) {
      var el = els[i], v, up = el.parentElement && el.parentElement.closest("[itemscope]");
      if (up !== scope || typed(el)) continue;
      var names = attr(el, "itemprop").split(/\s+/), long = LONG.test(names[0]);
      if (SKIP.test(names[0])) continue;
      if (el.hasAttribute("itemscope")) { if (depth > 3) continue; v = micro(el, depth + 1); }
      else if (el.hasAttribute("content")) v = attr(el, "content");
      else if (el.localName === "time" && el.hasAttribute("datetime")) v = attr(el, "datetime");
      else if (el.localName === "link" || (el.localName === "a" && names[0] === "url")) v = attr(el, "href");
      else v = long && typeof el.innerText === "string" ? cut(el.innerText, L.long) : textOf(el, L.text);
      if (v === "" || v == null) continue;
      for (var n = 0; n < names.length && n < 3; n++) if (/^[A-Za-z]\w{0,40}$/.test(names[n])) o[names[n]] = names[n] in o ? [].concat(o[names[n]], [v]).slice(0, L.list) : v;
    }
    return o;
  };
  many("[itemscope]", 300).forEach(function(scope){
    if (late() || out.things.length >= L.things || (scope.hasAttribute("itemprop") && !/^(?:subEvent|event|item|itemListElement|mainEntity)s?$/.test(attr(scope, "itemprop")))) return;
    // Only the thing itself: what is inside it comes up in this list on its own.
    var x = micro(scope, 0);
    if (!known(x)) return;
    var s = small(x, 0, false);
    if (s) { s["@seen"] = isSeen(typeof x.name === "string" ? x.name : ""); out.things.push(s); }
  });

  // 2. What the page shows. "Beside the main heading" is the part of the page under it, up to the next heading of its kind.
  var heads = many("h1,h2", 200), next = h1 ? heads[heads.indexOf(h1) + 1] : null;
  var box = h1; for (var u = 0; box && u < 4 && box.parentElement && box.parentElement !== body; u++) box = box.parentElement;
  var beside = function(el){ return !!box && box.contains(el) && !!(h1.compareDocumentPosition(el) & 4) && (!next || !!(el.compareDocumentPosition(next) & 4)); };
  // When something was written says nothing about when it takes place.
  var WRITTEN = "[itemprop=datePublished],[itemprop=dateModified],[itemprop=dateCreated],[class*=publish],[class*=updated],[class*=posted],[class*=byline],[class*=comment],[rel=bookmark]";
  many("time[datetime]", 200).forEach(function(el){
    if (out.times.length < L.times && !el.closest(WRITTEN + "," + MENUS + "," + FOOT) && beside(el) && shown(el)) out.times.push(attr(el, "datetime"));
  });

  var LINK = 'a[href^="mailto:" i],a[href^="tel:" i]';
  var mails = function(el){ var set = {}; many('a[href^="mailto:" i]', 20, el).forEach(function(a){ set[attr(a, "href").toLowerCase().split("?")[0]] = 1; }); return Object.keys(set).length; };
  var blocks = [];
  /** The part of the page one mail or phone link belongs to: as far up as there is one heading and one mail address, and no further. */
  var blockOf = function(a){
    var last = a, head = null;
    for (var el = a.parentElement, n = 0; el && el !== body && el.localName !== "main" && n < 6; el = el.parentElement, n++) {
      if (mails(el) > 1 || el.querySelectorAll('a[href^="tel:" i]').length > 3 || el.querySelectorAll("h1,h2,h3").length > 1) break;
      last = el;
      if (el.localName === "tr") { var c = el.cells && el.cells[0]; if (c && !c.contains(a)) head = c; break; }
      head = many("h1,h2,h3,h4,h5,h6,strong,b,.fn", 6, el).filter(function(h){ return !h.contains(a) && shown(h) && !/[@:]/.test(h.textContent || "") && textOf(h, 100); })[0] || null;
      if (head) break;
    }
    var at = -1;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].el === last) at = i;
    if (at >= 0) return at;
    var role = last.localName === "tr" && last.cells[1] && !last.cells[1].querySelector("a") ? last.cells[1] : last.querySelector("[class*=role],[class*=job],[class~=position],[itemprop=jobTitle]");
    return blocks.push({ el: last, name: head ? textOf(head, 120) : "", role: role && role !== head ? textOf(role, 120) : "" }) - 1;
  };
  many(LINK, 300).forEach(function(a){
    if (late() || out.links.length >= L.links || a.closest(MENUS) || !shown(a)) return;
    var b = blockOf(a);
    out.links.push({ href: attr(a, "href"), text: textOf(a, 120), name: blocks[b].name, role: blocks[b].role, block: b, foot: a.closest(FOOT) ? 1 : 0 });
  });
  /** An element's words with its lines kept: a break or a box of its own ends one. */
  var linesOf = function(root){
    var o = "", go = function(el, depth){
      for (var k = el.firstChild; k && o.length < 600; k = k.nextSibling) {
        if (k.nodeType === 3) { o += k.nodeValue.replace(/\s+/g, " "); continue; }
        if (k.nodeType !== 1 || depth > 12 || typed(k) || k.matches(HIDDEN) || !shown(k)) continue;
        if (k.localName === "br") { o += "\n"; continue; }
        var gap = /^(?:inline|contents)/.test(getComputedStyle(k).display) ? "" : "\n";
        o += gap; go(k, depth + 1); o += gap;
      }
    };
    go(root, 0);
    return cut(o, 600);
  };
  many("address", 60).forEach(function(el){
    if (late() || out.addresses.length >= L.addresses || el.closest(MENUS) || typed(el) || !shown(el)) return;
    var b = -1, h = null;
    for (var i = 0; i < blocks.length; i++) if (blocks[i].el === el || blocks[i].el.contains(el) || el.contains(blocks[i].el)) { b = i; break; }
    for (var up = el.parentElement, n = 0; b < 0 && !h && up && up !== body && up.localName !== "main" && n < 2; up = up.parentElement, n++) h = up.querySelectorAll("address").length > 1 ? null : up.querySelector("h1,h2,h3,h4,h5,h6");
    out.addresses.push({ text: linesOf(el), block: b, name: h ? textOf(h, 120) : "", beside: beside(el) ? 1 : 0, foot: el.closest(FOOT) ? 1 : 0 });
  });
  return out;
  } catch (e) { return { v: 1, url: String(location.href), failed: true }; }
})()`;
